import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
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

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(container);
    this.resize();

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
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  get active() { return this.items.get(this.activeId); }

  // ---------------------------------------------------------------- colors --
  setColor(hex) { this.bodyColor.set(hex); for (const it of this.items.values()) this.applyColors(it); }
  setCoreColor(hex) { this.coreMaterial.color.set(hex); }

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

  applyColors(it) {
    const g = it.mesh.geometry;
    const n = g.attributes.position.count;
    let col = g.attributes.color;
    if (!col || col.count !== n) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); g.setAttribute('color', col); }
    const a = col.array, tl = it.triLabel;
    for (let t = 0; t < n / 3; t++) {
      const c = tl && tl[t] ? this.inkColor : this.bodyColor;
      for (let k = 0; k < 3; k++) { const o = (t * 3 + k) * 3; a[o] = c.r; a[o + 1] = c.g; a[o + 2] = c.b; }
    }
    col.needsUpdate = true;
  }

  // ----------------------------------------------------------------- dice --
  /** Add or replace one die's mesh. */
  setDie(dieId, { positions, indices, triLabel, faces, overlays, core }, name) {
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
      const perRow = ids.length <= 7 ? ids.length : Math.ceil(ids.length / 2);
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
    }
    this.updateRing();
    this.updateOverlays();
    this.updateHighlight();
  }

  /** Frame everything that's visible. */
  fit() {
    const box = new THREE.Box3();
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
    if (this.highlight) { this.highlight.parent?.remove(this.highlight); this.highlight = null; }
    const it = this.active;
    const f = it?.faces?.[this.selected];
    if (!f || !it.group.visible) return;
    const n = new THREE.Vector3(...f.normal);
    const o = new THREE.Vector3(...f.origin).addScaledVector(n, 0.6);
    this.highlight = new THREE.ArrowHelper(n, o, 4, 0xffb000, 1.2, 0.8);
    it.group.add(this.highlight);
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

  /** World-space layout of every die, for exporting a set as one plate. */
  placements() {
    return this.order.filter((id) => this.items.has(id)).map((id) => ({ id, position: this.items.get(id).group.position.toArray() }));
  }
}
