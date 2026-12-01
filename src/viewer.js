import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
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
    this.bodyColor = new THREE.Color(0xe8e4dc);
    this.inkColor = new THREE.Color(0x1f2a44);
    this.mesh = null;
    this.wire = null;
    this.overlayGroup = new THREE.Group();
    this.scene.add(this.overlayGroup);
    this.highlight = null;
    this.faces = [];
    this.onFaceClick = null;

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

  setColor(hex) { this.bodyColor.set(hex); this.applyColors(); }
  setInk(hex) { this.inkColor.set(hex); this.applyColors(); }

  applyColors() {
    if (!this.mesh) return;
    const g = this.mesh.geometry;
    const n = g.attributes.position.count;
    let col = g.attributes.color;
    if (!col || col.count !== n) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); g.setAttribute('color', col); }
    const a = col.array, tl = this.triLabel;
    for (let t = 0; t < n / 3; t++) {
      const c = tl && tl[t] ? this.inkColor : this.bodyColor;
      for (let k = 0; k < 3; k++) { const o = (t * 3 + k) * 3; a[o] = c.r; a[o + 1] = c.g; a[o + 2] = c.b; }
    }
    col.needsUpdate = true;
  }

  setMesh(positions, indices, faces, fitView, triLabel) {
    this.triLabel = triLabel;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    // Smooth across rounded edges, crisp at engraving walls and sharp edges.
    const flat = toCreasedNormals(geo, Math.PI / 7);
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    this.mesh = new THREE.Mesh(flat, this.material);
    this.scene.add(this.mesh);
    this.applyColors();
    this.indexedGeo?.dispose();
    this.indexedGeo = geo;
    if (this.wire) { this.scene.remove(this.wire); this.wire.geometry.dispose(); this.wire = null; }
    if (this.showWire) this.addWire();
    this.faces = faces;
    if (fitView) {
      geo.computeBoundingSphere();
      const r = geo.boundingSphere.radius;
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.controls.target.set(0, 0, 0);
      this.camera.position.copy(dir.multiplyScalar(r * 4.2));
    }
    this.updateHighlight();
  }

  addWire() {
    const w = new THREE.WireframeGeometry(this.indexedGeo);
    this.wire = new THREE.LineSegments(w, new THREE.LineBasicMaterial({ color: 0x222831, transparent: true, opacity: 0.35 }));
    this.scene.add(this.wire);
  }

  setWireframe(on) {
    this.showWire = on;
    if (this.wire) { this.scene.remove(this.wire); this.wire.geometry.dispose(); this.wire = null; }
    if (on && this.indexedGeo) this.addWire();
  }

  setOverlays(ov, visible) {
    this.overlayGroup.clear();
    if (!visible || !ov) return;
    const add = (arr, color) => {
      if (!arr.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      this.overlayGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: true })));
    };
    add(ov.regions, 0x2b8cff);
    add(ov.boxes, 0xff5a36);
  }

  setSelected(idx) { this.selected = idx; this.updateHighlight(); }

  updateHighlight() {
    if (this.highlight) { this.scene.remove(this.highlight); this.highlight = null; }
    const f = this.faces[this.selected];
    if (f == null) return;
    const n = new THREE.Vector3(...f.normal);
    const o = new THREE.Vector3(...f.origin).addScaledVector(n, 0.6);
    const arrow = new THREE.ArrowHelper(n, o, 4, 0xffb000, 1.2, 0.8);
    this.highlight = arrow;
    this.scene.add(arrow);
  }

  pick(e) {
    if (!this.mesh || !this.onFaceClick) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObject(this.mesh)[0];
    if (!hit) { this.onFaceClick(null); return; }
    // The die face whose plane the hit point is closest to "facing".
    const p = hit.point;
    let best = -Infinity, idx = null;
    this.faces.forEach((f, i) => {
      const s = p.x * f.normal[0] + p.y * f.normal[1] + p.z * f.normal[2];
      if (s > best) { best = s; idx = i; }
    });
    this.onFaceClick(idx);
  }

  snapshot() { return this.renderer.domElement.toDataURL('image/png'); }
}
