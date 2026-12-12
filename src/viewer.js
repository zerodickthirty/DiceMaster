import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { bananaGeometry, BANANA_LENGTH_MM } from './banana.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Preview of one die or a whole set. Each die lives in its own group so the
 * set view can lay dice out side by side; overlays, the face highlight and
 * face picking always refer to the active die.
 */
export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 4000);
    this.camera.position.set(28, -40, 30);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.6));
    // Key light rides with the camera (upper-left of view) so engravings
    // always read as recessed, whichever way the die is turned.
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(-0.6, 0.8, 1);
    this.camera.add(key);
    this.scene.add(this.camera);
    const rim = new THREE.DirectionalLight(0xaaccff, 0.8);
    rim.position.set(-40, 30, -10);
    this.scene.add(rim);

    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.0, vertexColors: true });
    this.coreMaterial = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.5, metalness: 0.0 });
    this.showCore = false;
    // Print supports: a pale, slightly see-through resin look.
    this.supportMaterial = new THREE.MeshStandardMaterial({ color: 0x9fb4c8, roughness: 0.6, metalness: 0.0, transparent: true, opacity: 0.7, depthWrite: false });
    this.showSupports = true;
    this.bodyColor = new THREE.Color(0xe8e4dc);
    this.inkColor = new THREE.Color(0x1f2a44);
    this.items = new Map(); // dieId -> { group, mesh, geo, wire, faces, triLabel, overlays, radius, label }
    this.order = [];
    this.mode = 'single';
    this.activeId = null;
    this.selected = null;
    this.showOverlays = true;
    this.showWire = false;
    this.highlight = null;
    this.ring = null;
    this.onPick = null; // (dieId, faceIdx|null)
    this.showBanana = false;
    this.banana = null; // built on first use

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(container);
    this.resize();

    // Dragging a number of the selected face (capture phase, so the orbit
    // controls don't also start rotating).
    this.onLabelDrag = null;
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => this.startLabelDrag(e), { capture: true });
    el.addEventListener('pointermove', (e) => this.moveLabelDrag(e));
    el.addEventListener('pointerup', (e) => this.endLabelDrag(e));
    el.addEventListener('pointercancel', (e) => this.endLabelDrag(e));

    let down = null;
    this.renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4) this.pick(e);
      down = null;
    });
    const loop = () => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return; // hidden (e.g. on the Draw page): keep the last good size
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  get active() { return this.items.get(this.activeId); }

  // ---------------------------------------------------------------- colors --
  setColor(hex) { this.bodyColor.set(hex); for (const it of this.items.values()) this.applyColors(it); }
  setCoreColor(hex) { this.coreMaterial.color.set(hex); }

  /** Print supports in the preview (they're always in the Print Master export). */
  setShowSupports(on) {
    this.showSupports = on;
    for (const it of this.items.values()) if (it.supportMesh) it.supportMesh.visible = on;
    this.requestRender?.();
  }

  /** X-ray: die see-through, cores visible inside. */
  setShowCore(on) {
    this.showCore = on;
    this.material.transparent = on;
    this.material.opacity = on ? 0.28 : 1;
    this.material.depthWrite = !on;
    this.material.needsUpdate = true;
    for (const it of this.items.values()) if (it.coreMesh) it.coreMesh.visible = on;
  }
  setInk(hex) { this.inkColor.set(hex); for (const it of this.items.values()) this.applyColors(it); }
  /** 'painted': ink in the cuts (pictures shaded by depth); 'plain': unpainted resin, everything in the die color. */
  setFinish(f) { this.finish = f; for (const it of this.items.values()) this.applyColors(it); }

  applyColors(it) {
    const g = it.mesh.geometry;
    const n = g.attributes.position.count;
    let col = g.attributes.color;
    if (!col || col.count !== n) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); g.setAttribute('color', col); }
    const a = col.array, tl = this.finish === 'plain' ? null : it.triLabel;
    const pos = g.attributes.position.array;
    // Picture reliefs (label 2): shade from body color at the surface to ink
    // at the deepest cut, so the picture reads in the preview.
    let depth = null, maxD = 0;
    if (tl && it.faces?.length && tl.some((x) => x === 2)) {
      const planes = it.faces.filter((f) => f.normal && f.origin).map((f) => [...f.normal, f.normal[0] * f.origin[0] + f.normal[1] * f.origin[1] + f.normal[2] * f.origin[2]]);
      depth = new Float32Array(n);
      for (let t = 0; t < n / 3; t++) {
        if (tl[t] !== 2) continue;
        for (let k = 0; k < 3; k++) {
          const v = t * 3 + k, x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
          let d = Infinity;
          for (const [nx, ny, nz, w] of planes) d = Math.min(d, w - (nx * x + ny * y + nz * z));
          depth[v] = Math.max(0, d); maxD = Math.max(maxD, depth[v]);
        }
      }
    }
    const tmp = new THREE.Color();
    for (let t = 0; t < n / 3; t++) {
      const lab = tl ? tl[t] : 0;
      for (let k = 0; k < 3; k++) {
        let c = lab ? this.inkColor : this.bodyColor;
        if (lab === 2 && depth) c = tmp.copy(this.bodyColor).lerp(this.inkColor, Math.min(1, depth[t * 3 + k] / Math.max(1e-3, maxD)));
        const o = (t * 3 + k) * 3; a[o] = c.r; a[o + 1] = c.g; a[o + 2] = c.b;
      }
    }
    col.needsUpdate = true;
  }

  // ----------------------------------------------------------------- dice --
  /** Add or replace one die's mesh. */
  setDie(dieId, { positions, indices, triLabel, faces, overlays, core, supports, labels }, name) {
    let it = this.items.get(dieId);
    if (!it) {
      it = { group: new THREE.Group() };
      this.scene.add(it.group);
      this.items.set(dieId, it);
    }
    if (it.mesh) { it.group.remove(it.mesh); it.mesh.geometry.dispose(); }
    it.geo?.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();
    // Smooth across rounded edges, crisp at engraving walls and sharp edges.
    const flat = toCreasedNormals(geo, Math.PI / 7);
    it.mesh = new THREE.Mesh(flat, this.material);
    it.mesh.userData.dieId = dieId;
    it.group.add(it.mesh);
    it.geo = geo;
    it.radius = geo.boundingSphere.radius;
    it.faces = faces;
    it.labels = labels || [];
    it.triLabel = triLabel;
    it.overlays = overlays;
    this.applyColors(it);
    // Blank core, drawn inside the die when X-ray view is on.
    if (it.coreMesh) { it.group.remove(it.coreMesh); it.coreMesh.geometry.dispose(); it.coreMesh = null; }
    if (core?.positions?.length) {
      const cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.BufferAttribute(core.positions, 3));
      cg.setIndex(new THREE.BufferAttribute(core.indices, 1));
      it.coreMesh = new THREE.Mesh(toCreasedNormals(cg, Math.PI / 7), this.coreMaterial);
      cg.dispose();
      it.coreMesh.visible = this.showCore;
      it.group.add(it.coreMesh);
    }
    // Print supports (fins and raft), drawn where they'd hold the die.
    if (it.supportMesh) { it.group.remove(it.supportMesh); it.supportMesh.geometry.dispose(); it.supportMesh = null; }
    if (supports?.positions?.length) {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(supports.positions, 3));
      sg.setIndex(new THREE.BufferAttribute(supports.indices, 1));
      it.supportMesh = new THREE.Mesh(toCreasedNormals(sg, Math.PI / 7), this.supportMaterial);
      sg.dispose();
      // Leave room for the supports when dice sit side by side.
      const p = supports.positions;
      for (let i = 0; i < p.length; i += 3) it.radius = Math.max(it.radius, Math.hypot(p[i], p[i + 1], p[i + 2]));
      it.supportMesh.visible = this.showSupports;
      it.group.add(it.supportMesh);
    }
    this.updateWire(it);
    this.setName(it, name);
    this.layout();
    if (dieId === this.activeId) { this.updateOverlays(); this.updateHighlight(); }
  }

  setName(it, name) {
    if (it.nameText === name && it.label) return;
    if (it.label) { it.group.remove(it.label); it.label.material.map.dispose(); it.label.material.dispose(); }
    it.nameText = name;
    const c = document.createElement('canvas');
    c.width = 512; c.height = 96;
    const ctx = c.getContext('2d');
    // Shrink long names (e.g. "D20 Spindown #2") to fit the label.
    let px = 56;
    do { ctx.font = `600 ${px}px system-ui, sans-serif`; px -= 2; } while (ctx.measureText(name || '').width > 496 && px > 20);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#5b606b';
    ctx.fillText(name || '', 256, 48);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    it.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
    it.label.userData.nameSprite = true;
    it.group.add(it.label);
  }

  /** Keep only these dice, in this order. */
  setOrder(ids) {
    for (const [id, it] of this.items) {
      if (!ids.includes(id)) {
        this.scene.remove(it.group);
        it.mesh?.geometry.dispose(); it.geo?.dispose();
        this.items.delete(id);
      }
    }
    this.order = ids.slice();
    this.layout();
  }

  setMode(mode) {
    const changed = mode !== this.mode;
    if (changed) this.resetOrbitUp();
    this.mode = mode;
    this.layout();
    if (changed) {
      // Set view: look at the row from the front so dice read left to right.
      // Single view: the usual three-quarter angle.
      const dir = mode === 'set' ? new THREE.Vector3(0, -1, 0.62) : new THREE.Vector3(0.55, -0.8, 0.6);
      const d = this.camera.position.distanceTo(this.controls.target);
      this.camera.position.copy(this.controls.target).addScaledVector(dir.normalize(), d);
    }
    this.fit();
  }

  setActive(dieId) {
    this.activeId = dieId;
    this.selected = null;
    this.layout();
    this.updateOverlays();
    this.updateHighlight();
  }

  /** Place dice: active one alone at the origin, or the whole set in rows. */
  layout() {
    const ids = this.order.filter((id) => this.items.has(id));
    if (this.mode !== 'set') {
      for (const [id, it] of this.items) {
        it.group.visible = id === this.activeId;
        it.group.position.set(0, 0, 0);
        if (it.label) it.label.visible = false;
      }
    } else {
      const perRow = this.perRowOverride || (ids.length <= 7 ? ids.length : Math.ceil(ids.length / 2));
      const gap = 6;
      const labelSpace = 11;
      const rows = [];
      for (let i = 0; i < ids.length; i += perRow) rows.push(ids.slice(i, i + perRow));
      // Rows stack downward (not behind each other), each as tall as its
      // largest die plus room for the name labels, so nothing overlaps.
      let z = 0;
      rows.forEach((row, r) => {
        const rMax = Math.max(...row.map((id) => this.items.get(id).radius));
        if (r > 0) z -= rMax;
        const width = row.reduce((sum, id) => sum + this.items.get(id).radius * 2, 0) + gap * (row.length - 1);
        let x = -width / 2;
        for (const id of row) {
          const it = this.items.get(id);
          x += it.radius;
          it.group.visible = true;
          it.group.position.set(x, 0, z);
          if (it.label) {
            it.label.visible = true;
            it.label.position.set(0, 0, -it.radius - 4.5);
            it.label.scale.set(24, 4.5, 1);
          }
          x += it.radius + gap;
        }
        z -= rMax + labelSpace + gap;
      });
      for (const [id, it] of this.items) if (!ids.includes(id)) it.group.visible = false;
      // Banana for scale: under the bottom row, centered.
      if (this.showBanana && ids.length) {
        const b = this.ensureBanana();
        const box = b.mesh.geometry.boundingBox;
        b.group.position.set(-(box.min.x + box.max.x) / 2, 0, z - box.max.z);
        b.label.position.set((box.min.x + box.max.x) / 2, 0, box.min.z - 9);
      }
    }
    if (this.banana) this.banana.group.visible = this.mode === 'set' && this.showBanana && ids.length > 0;
    this.updateRing();
    this.updateOverlays();
    this.updateHighlight();
  }

  /**
   * Render the current view to a PNG blob at `width` × `height` pixels,
   * without the editing aids (selection ring, face highlight, margin
   * overlays). background: CSS color, or null for transparent.
   */
  async snapshot({ width, height, background = null, names = true, fitView = false, grid = false }) {
    const r = this.renderer;
    if (grid && this.mode === 'set') { this.perRowOverride = Math.ceil(Math.sqrt(this.order.length)); this.layout(); fitView = true; }
    const hidden = [this.ring, this.highlight, ...[...this.items.values()].flatMap((it) => [it.overlayGroup, it.wire, names ? null : it.label]), names ? null : this.banana?.label]
      .filter((o) => o && o.visible);
    hidden.forEach((o) => { o.visible = false; });
    const prev = { ratio: r.getPixelRatio(), size: r.getSize(new THREE.Vector2()), aspect: this.camera.aspect,
      pos: this.camera.position.clone(), target: this.controls.target.clone(), clear: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha() };
    try {
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      if (fitView) this.fit();
      this.camera.lookAt(this.controls.target);
      if (background) r.setClearColor(new THREE.Color(background), 1); else r.setClearColor(0x000000, 0);
      r.render(this.scene, this.camera);
      return await new Promise((res) => r.domElement.toBlob(res, 'image/png'));
    } finally {
      hidden.forEach((o) => { o.visible = true; });
      r.setClearColor(prev.clear, prev.alpha);
      r.setPixelRatio(prev.ratio);
      r.setSize(prev.size.x, prev.size.y, false);
      this.camera.aspect = prev.aspect;
      if (this.perRowOverride) { this.perRowOverride = 0; this.layout(); }
      this.camera.position.copy(prev.pos);
      this.controls.target.copy(prev.target);
      this.camera.lookAt(prev.target);
      this.camera.updateProjectionMatrix();
    }
  }

  /** Show or hide the banana for scale (set view only). */
  setBanana(on) {
    this.showBanana = !!on;
    this.layout();
    if (this.mode === 'set') this.fit();
  }

  ensureBanana() {
    if (this.banana) return this.banana;
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(bananaGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 }));
    group.add(mesh);
    const it = { group, mesh };
    this.setName(it, `Banana for scale (${BANANA_LENGTH_MM / 10} cm)`);
    it.label.scale.set(24 * 1.6, 4.5 * 1.6, 1);
    this.scene.add(group);
    this.banana = it;
    return it;
  }

  /** Frame everything that's visible. */
  fit() {
    const box = new THREE.Box3();
    if (this.banana?.group.visible) {
      box.expandByObject(this.banana.mesh);
      box.expandByPoint(this.banana.label.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0, -4)));
    }
    for (const it of this.items.values()) {
      if (!it.group.visible || !it.mesh) continue;
      box.expandByObject(it.mesh);
      if (it.label?.visible) box.expandByPoint(it.label.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0, -3)));
    }
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const size = box.getSize(new THREE.Vector3());
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    // Fit width and height separately: a long row of dice shouldn't be
    // framed by its bounding sphere, which wastes most of the view height.
    const half = Math.max(size.y, size.z) / 2;
    const depthPad = Math.min(size.x, size.y, size.z) / 2;
    const dist = Math.max(half / tanV, size.x / 2 / tanH, sphere.radius * 1.2) * 1.12 + depthPad;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(dir, dist);
  }

  // ------------------------------------------------------------- overlays --
  updateRing() {
    if (this.ring) { this.scene.remove(this.ring); this.ring.geometry.dispose(); this.ring = null; }
    const it = this.active;
    if (this.mode !== 'set' || !it || this.items.size < 2) return;
    const g = new THREE.RingGeometry(it.radius * 1.12, it.radius * 1.2, 64);
    this.ring = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2b6cff, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    this.ring.position.copy(it.group.position).add(new THREE.Vector3(0, 0, -it.radius * 1.02));
    this.scene.add(this.ring);
  }

  updateWire(it) {
    if (it.wire) { it.group.remove(it.wire); it.wire.geometry.dispose(); it.wire = null; }
    if (!this.showWire || !it.geo) return;
    it.wire = new THREE.LineSegments(new THREE.WireframeGeometry(it.geo),
      new THREE.LineBasicMaterial({ color: 0x222831, transparent: true, opacity: 0.35 }));
    it.group.add(it.wire);
  }

  setWireframe(on) { this.showWire = on; for (const it of this.items.values()) this.updateWire(it); }

  setOverlays(visible) { this.showOverlays = visible; this.updateOverlays(); }

  updateOverlays() {
    for (const it of this.items.values()) {
      if (it.overlayGroup) { it.group.remove(it.overlayGroup); it.overlayGroup = null; }
    }
    const it = this.active;
    if (!this.showOverlays || !it?.overlays) return;
    it.overlayGroup = new THREE.Group();
    const add = (arr, color) => {
      if (!arr?.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      it.overlayGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color })));
    };
    add(it.overlays.regions, 0x2b8cff);
    add(it.overlays.boxes, 0xff5a36);
    it.group.add(it.overlayGroup);
  }

  setSelected(idx) { this.selected = idx; this.updateHighlight(); }

  updateHighlight() {
    if (this.highlight) {
      this.highlight.parent?.remove(this.highlight);
      this.highlight.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      this.highlight = null;
    }
    const it = this.active;
    const f = it?.faces?.[this.selected];
    if (!f || !it.group.visible) return;
    // Outline + light tint over the selected face's flat area (visible from
    // any angle, including straight on).
    const n = new THREE.Vector3(...f.normal), u = new THREE.Vector3(...f.u);
    const v = f.v ? new THREE.Vector3(...f.v) : new THREE.Vector3().crossVectors(n, u);
    const o = new THREE.Vector3(...f.origin).addScaledVector(n, 0.04);
    const poly = f.flat?.length >= 3 ? f.flat : null;
    const g = new THREE.Group();
    if (poly) {
      const pts = poly.map(([x, y]) => o.clone().addScaledVector(u, x).addScaledVector(v, y));
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xffa000, depthTest: false, transparent: true, opacity: 0.95 }));
      line.renderOrder = 5;
      const tri = [];
      for (let i = 1; i < pts.length - 1; i++) tri.push(pts[0], pts[i], pts[i + 1]);
      const fill = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(tri),
        new THREE.MeshBasicMaterial({ color: 0xffb000, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide }));
      g.add(fill, line);
    }
    this.highlight = g;
    it.group.add(g);
  }

  // -------------------------------------------------------------- picking --
  pick(e) {
    if (!this.onPick) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const meshes = [...this.items.values()].filter((it) => it.group.visible && it.mesh).map((it) => it.mesh);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) { this.onPick(this.activeId, null); return; }
    const dieId = hit.object.userData.dieId;
    const it = this.items.get(dieId);
    // Hit point in the die's own frame; the face whose plane it is most "on".
    const p = it.group.worldToLocal(hit.point.clone());
    let best = -Infinity, idx = null;
    it.faces.forEach((f, i) => {
      const s = p.x * f.normal[0] + p.y * f.normal[1] + p.z * f.normal[2];
      if (s > best) { best = s; idx = i; }
    });
    this.onPick(dieId, idx);
  }

  /**
   * Turn the camera to look straight at a face of the active die, with its
   * numbers upright (the face's "up" axis becomes screen-up). Animated; the
   * orbit controls then rotate around that new up direction.
   */
  lookAtFace(idx, ms = 550) {
    const it = this.active;
    const f = it?.faces?.[idx];
    if (!f || !it.group.visible) return;
    const n = new THREE.Vector3(...f.normal);
    const u = new THREE.Vector3(...f.u);
    const up = new THREE.Vector3().crossVectors(n, u).normalize(); // face v axis
    this.lookAlong(f.normal, up.toArray(), f.origin, ms);
  }

  /** Look at the active die from direction dir (die -> camera), with up as screen-up. */
  lookAlong(dir, upArr, at = [0, 0, 0], ms = 550) {
    const it = this.active;
    if (!it || !it.group.visible) return;
    const n = new THREE.Vector3(...dir).normalize();
    const up = new THREE.Vector3(...upArr).normalize();
    const center = it.group.position.clone();
    const target = new THREE.Vector3(...at).add(center);
    const fov = (this.camera.fov * Math.PI) / 180;
    const fitR = it.radius / Math.sin(fov / 2) / Math.min(1, this.camera.aspect);
    const dist = fitR * 1.05;
    const from = {
      pos: this.camera.position.clone(), target: this.controls.target.clone(), up: this.camera.up.clone(),
    };
    const toPos = target.clone().addScaledVector(n, dist);
    const qFrom = new THREE.Quaternion(), qTo = new THREE.Quaternion();
    const basis = (eye, tgt, upv) => new THREE.Matrix4().lookAt(eye, tgt, upv);
    qFrom.setFromRotationMatrix(basis(from.pos, from.target, from.up));
    qTo.setFromRotationMatrix(basis(toPos, target, up));
    const d0 = from.pos.distanceTo(from.target);
    const start = performance.now();
    cancelAnimationFrame(this._lookAnim);
    const step = (now) => {
      const t = Math.min(1, (now - start) / ms);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease in-out
      const q = qFrom.clone().slerp(qTo, e);
      const tgt = from.target.clone().lerp(target, e);
      const d = d0 + (dist - d0) * e;
      // Camera looks along -Z of its rotation; place it behind the target.
      const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      this.camera.position.copy(tgt).addScaledVector(back, d);
      this.camera.up.copy(new THREE.Vector3(0, 1, 0).applyQuaternion(q));
      this.controls.target.copy(tgt);
      this.camera.lookAt(tgt);
      if (t < 1) this._lookAnim = requestAnimationFrame(step);
      else this.setOrbitUp(up);
    };
    this._lookAnim = requestAnimationFrame(step);
  }

  /** Make the orbit controls rotate around `up` (keeps dragging smooth). */
  setOrbitUp(up) {
    this.camera.up.copy(up);
    this.controls._quat.setFromUnitVectors(this.camera.up, new THREE.Vector3(0, 1, 0));
    this.controls._quatInverse.copy(this.controls._quat).invert();
    this.controls.update();
  }

  /** Back to the normal world "up" (Z), e.g. before framing the whole set. */
  resetOrbitUp() {
    if (this.camera.up.distanceTo(new THREE.Vector3(0, 0, 1)) > 1e-6) this.setOrbitUp(new THREE.Vector3(0, 0, 1));
  }

  // ------------------------------------------------------- label dragging --
  /** Where a pointer ray meets the selected face's plane, in face coords. */
  facePoint(e, f, it) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const n = new THREE.Vector3(...f.normal);
    const o = new THREE.Vector3(...f.origin).add(it.group.position);
    const hit = ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, o), new THREE.Vector3());
    if (!hit) return null;
    if (ray.ray.direction.dot(n) > -0.05) return null; // face seen edge-on or from behind
    const d = hit.sub(o);
    const u = new THREE.Vector3(...f.u), v = f.v ? new THREE.Vector3(...f.v) : new THREE.Vector3().crossVectors(n, u);
    return [d.dot(u), d.dot(v)];
  }

  /** The label of the selected face under the pointer (inside, or within 0.8 mm). */
  labelAt(e) {
    const it = this.active;
    const f = it?.faces?.[this.selected];
    if (!f || !this.onLabelDrag || !it.group.visible) return null;
    const p = this.facePoint(e, f, it);
    if (!p) return null;
    let best = null, bestD = 0.8;
    for (const l of it.labels) {
      if (l.face !== this.selected || l.hull.length < 3) continue;
      const d = distToConvex(p, l.hull);
      if (d < bestD || (d === 0 && bestD === 0)) { best = l; bestD = d; }
    }
    return best ? { label: best, point: p, face: f, it } : null;
  }

  startLabelDrag(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const hit = this.labelAt(e);
    if (!hit) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.drag = { pointerId: e.pointerId, face: this.selected, k: hit.label.k, start: hit.point, base: hit.label.offset || [0, 0], f: hit.face, it: hit.it };
    this.renderer.domElement.style.cursor = 'grabbing';
    this.onLabelDrag({ phase: 'start', face: this.drag.face, k: this.drag.k, offset: this.drag.base });
  }

  moveLabelDrag(e) {
    if (!this.drag) {
      // Hover feedback: a grab cursor over draggable numbers.
      if (e.buttons === 0 && e.pointerType === 'mouse') this.renderer.domElement.style.cursor = this.labelAt(e) ? 'grab' : '';
      return;
    }
    if (e.pointerId !== this.drag.pointerId) return;
    const p = this.facePoint(e, this.drag.f, this.drag.it);
    if (!p) return;
    const off = [this.drag.base[0] + p[0] - this.drag.start[0], this.drag.base[1] + p[1] - this.drag.start[1]];
    this.onLabelDrag({ phase: 'move', face: this.drag.face, k: this.drag.k, offset: off });
  }

  endLabelDrag(e) {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    const { face, k } = this.drag;
    this.drag = null;
    this.renderer.domElement.style.cursor = '';
    this.onLabelDrag({ phase: 'end', face, k });
  }

  /** World-space layout of every die, for exporting a set as one plate. */
  placements() {
    return this.order.filter((id) => this.items.has(id)).map((id) => ({ id, position: this.items.get(id).group.position.toArray() }));
  }
}

/** Distance from p to a convex polygon (0 if inside). */
function distToConvex(p, poly) {
  let inside = true, best = Infinity;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cr = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (cr !== 0) { if (!sign) sign = Math.sign(cr); else if (Math.sign(cr) !== sign) inside = false; }
    const ab = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / ((ab[0] ** 2 + ab[1] ** 2) || 1)));
    best = Math.min(best, Math.hypot(a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1]));
  }
  return inside ? 0 : best;
}
