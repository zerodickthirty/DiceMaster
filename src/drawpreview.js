/**
 * Small 3D view for the Graphics page: the last built die, with the drawing
 * being edited laid over each face as a texture, so it can be seen on the
 * die before it is applied (which needs a full rebuild).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export function createMiniPreview(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  container.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 2000);
  camera.up.set(0, 0, 1);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  camera.add(sun); sun.position.set(0.4, 0.8, 0.2);
  scene.add(camera);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = false;
  const group = new THREE.Group();
  scene.add(group);
  let mesh = null, radius = 10, decals = [], current = null;
  const body = new THREE.Color(), ink = new THREE.Color();

  let queued = false;
  const render = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; renderer.render(scene, camera); });
  };
  controls.addEventListener('change', render);
  const resize = () => {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    render();
  };
  new ResizeObserver(resize).observe(container);

  function setDie(result, colors) {
    if (!result?.positions) return;
    body.set(colors.color || '#e8e4dc'); ink.set(colors.ink || '#1f2a44');
    if (result !== current) {
      current = result;
      if (mesh) { group.remove(mesh); mesh.geometry.dispose(); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(result.positions, 3));
      g.setIndex(new THREE.BufferAttribute(result.indices, 1));
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      flat.computeBoundingSphere();
      radius = flat.boundingSphere.radius || 10;
      mesh = new THREE.Mesh(flat, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 }));
      group.add(mesh);
      g.dispose();
    }
    // Colours (die, and the cuts already on it).
    const n = mesh.geometry.attributes.position.count;
    let col = mesh.geometry.attributes.color;
    if (!col) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); mesh.geometry.setAttribute('color', col); }
    const tl = result.triLabel;
    for (let t = 0; t < n / 3; t++) {
      const c = tl && tl[t] ? ink : body;
      for (let k = 0; k < 3; k++) col.setXYZ(t * 3 + k, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    render();
  }

  /**
   * Face overlays: [{ face: {origin,u,v,normal,flat}, canvas, uv: (x, y) -> [u, v] }].
   * Reuses meshes when the faces are unchanged; just refreshes textures.
   */
  function setDecals(list) {
    if (decals.length !== list.length || decals.some((d, i) => d.face !== list[i].face)) {
      for (const d of decals) { group.remove(d.mesh); d.mesh.geometry.dispose(); d.tex.dispose(); d.mesh.material.dispose(); }
      decals = list.map(({ face, canvas, uv }) => {
        const pts = face.flat;
        const lift = 0.02;
        const pos = [], uvs = [];
        const at = ([x, y]) => [0, 1, 2].map((i) => face.origin[i] + x * face.u[i] + y * face.v[i] + face.normal[i] * lift);
        for (let i = 1; i < pts.length - 1; i++) for (const q of [pts[0], pts[i], pts[i + 1]]) { pos.push(...at(q)); uvs.push(...uv(q[0], q[1])); }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
        group.add(m);
        return { face, mesh: m, tex };
      });
    } else {
      list.forEach((d, i) => { if (decals[i].tex.image !== d.canvas) decals[i].tex.image = d.canvas; decals[i].tex.needsUpdate = true; });
    }
    render();
  }

  /** Turn to look at a face (normal n, face "up" v), a little from above. */
  function lookAt(n, v) {
    const dir = new THREE.Vector3(...n).multiplyScalar(1).add(new THREE.Vector3(...v).multiplyScalar(0.25)).normalize();
    const dist = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.08;
    controls.target.set(0, 0, 0);
    camera.up.set(...v);
    // Orbit about this "up" (as the main view does), so dragging feels natural.
    controls._quat?.setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0));
    controls._quatInverse?.copy(controls._quat).invert();
    camera.position.copy(dir.multiplyScalar(dist));
    camera.lookAt(0, 0, 0);
    controls.update();
    render();
  }

  return { setDie, setDecals, lookAt, render, resize, get hasDie() { return !!mesh; } };
}
