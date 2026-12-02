// STEP (ISO 10303-21, AP214) export of closed triangle meshes as B-rep solids.
//
// Coplanar, edge-connected triangles are merged into single planar faces
// (with inner loops for holes), so die faces, engraving floors and straight
// walls arrive in CAD as real faces. Curved areas (fillets, glyph curves) stay
// faceted: each facet becomes a small planar face. The result is a closed
// MANIFOLD_SOLID_BREP per die that CAD tools import as a solid body.

const COS_TOL = Math.cos((0.5 * Math.PI) / 180); // normals within 0.5°
const DIST_TOL = 2e-4;                           // mm, vertex-to-plane
const PLANE_CHECK = 1e-3;                        // mm, max deviation of a merged face

/** STEP real: always has a decimal point. */
export function real(x) {
  if (!Number.isFinite(x) || Math.abs(x) < 1e-15) return '0.';
  if (Math.abs(x) < 1e-4 || Math.abs(x) >= 1e15) {
    // Exponent form: mantissa must keep a decimal point ("2.8E-07", "1.E-08").
    let [m, e] = x.toExponential(12).split('e');
    m = m.replace(/0+$/, '');
    if (!m.includes('.')) m += '.';
    return `${m}E${e}`;
  }
  // Plain form with enough digits for directions and sub-micron coordinates.
  let s = x.toFixed(10).replace(/0+$/, '');
  if (s.endsWith('.')) return s;
  return s.includes('.') ? s : `${s}.`;
}
const str = (t) => `'${String(t).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, '_')}'`;

class Writer {
  constructor() { this.lines = []; this.n = 0; }
  add(body) { this.n += 1; this.lines.push(`#${this.n}=${body};`); return `#${this.n}`; }
}

/** Faces of one closed mesh: [{ normal, loops: [[vertexIndex...] (outer first)] }]. */
export function planarFaces(positions, indices) {
  const P = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const nTri = indices.length / 3;
  const tri = (t) => [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
  const normals = new Float64Array(nTri * 3);
  const areas = new Float64Array(nTri);
  for (let t = 0; t < nTri; t++) {
    const [a, b, c] = tri(t).map(P);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    areas[t] = l / 2;
    if (l > 0) { normals[t * 3] = n[0] / l; normals[t * 3 + 1] = n[1] / l; normals[t * 3 + 2] = n[2] / l; }
  }
  // Half-edge map: "a,b" -> triangle.
  const half = new Map();
  for (let t = 0; t < nTri; t++) {
    const v = tri(t);
    for (let k = 0; k < 3; k++) half.set(`${v[k]},${v[(k + 1) % 3]}`, t);
  }
  // Union-find over coplanar neighbours.
  const parent = new Int32Array(nTri).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const planeDist = (t, p) => {
    const a = P(indices[t * 3]);
    return Math.abs(normals[t * 3] * (p[0] - a[0]) + normals[t * 3 + 1] * (p[1] - a[1]) + normals[t * 3 + 2] * (p[2] - a[2]));
  };
  for (let t = 0; t < nTri; t++) {
    const v = tri(t);
    for (let k = 0; k < 3; k++) {
      const u = half.get(`${v[(k + 1) % 3]},${v[k]}`);
      if (u === undefined || u < t) continue;
      const d = normals[t * 3] * normals[u * 3] + normals[t * 3 + 1] * normals[u * 3 + 1] + normals[t * 3 + 2] * normals[u * 3 + 2];
      if (d < COS_TOL) continue;
      if (tri(u).some((i) => planeDist(t, P(i)) > DIST_TOL) || v.some((i) => planeDist(u, P(i)) > DIST_TOL)) continue;
      parent[find(u)] = find(t);
    }
  }
  const regions = new Map();
  for (let t = 0; t < nTri; t++) {
    const r = find(t);
    if (!regions.has(r)) regions.set(r, []);
    regions.get(r).push(t);
  }

  const faces = [];
  const single = (t) => ({ normal: [normals[t * 3], normals[t * 3 + 1], normals[t * 3 + 2]], loops: [tri(t)] });
  for (const tris of regions.values()) {
    if (tris.length === 1) { faces.push(single(tris[0])); continue; }
    // Area-weighted plane; if the merged region isn't flat enough, keep facets.
    const n = [0, 0, 0];
    for (const t of tris) for (let k = 0; k < 3; k++) n[k] += normals[t * 3 + k] * areas[t];
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    const N = n.map((x) => x / nl);
    const o = P(indices[tris[0] * 3]);
    const vs = new Set(tris.flatMap(tri));
    let flat = true;
    for (const i of vs) {
      const p = P(i);
      if (Math.abs(N[0] * (p[0] - o[0]) + N[1] * (p[1] - o[1]) + N[2] * (p[2] - o[2])) > PLANE_CHECK) { flat = false; break; }
    }
    const loops = flat ? traceLoops(tris, tri, half, find, P, N) : null;
    if (!loops) { for (const t of tris) faces.push(single(t)); continue; }
    faces.push({ normal: N, loops });
  }
  return faces;
}

/**
 * Boundary loops of a planar region, from its triangles' boundary half-edges
 * (region on the left). At pinch vertices with several outgoing boundary
 * edges, take the first one clockwise from the way we came in, which keeps
 * the region on the left. Outer loop first.
 */
function traceLoops(tris, tri, half, find, P, N) {
  const region = find(tris[0]);
  const out = new Map(); // vertex -> [next vertices]
  let count = 0;
  for (const t of tris) {
    const v = tri(t);
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      const u = half.get(`${b},${a}`);
      if (u !== undefined && find(u) === region) continue;
      if (!out.has(a)) out.set(a, []);
      out.get(a).push(b);
      count++;
    }
  }
  // 2D frame in the plane for angle decisions and loop areas.
  const ref = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(cross(ref, N)), e2 = cross(N, e1);
  const q = (i) => { const p = P(i); return [dot(p, e1), dot(p, e2)]; };
  const loops = [];
  let used = 0;
  while (used < count) {
    const start = [...out.keys()].find((k) => out.get(k).length);
    if (start === undefined) return null;
    const loop = [start];
    let prev = start;
    let cur = out.get(start).shift();
    used++;
    let guard = 0;
    while (cur !== start) {
      if (++guard > count + 5) return null;
      loop.push(cur);
      const cands = out.get(cur);
      if (!cands?.length) return null;
      let pickIdx = 0;
      if (cands.length > 1) {
        const c = q(cur), back = q(prev);
        const aBack = Math.atan2(back[1] - c[1], back[0] - c[0]);
        let best = Infinity;
        cands.forEach((w, i) => {
          const pw = q(w);
          let cw = aBack - Math.atan2(pw[1] - c[1], pw[0] - c[0]);
          while (cw <= 1e-12) cw += 2 * Math.PI;
          if (cw < best) { best = cw; pickIdx = i; }
        });
      }
      prev = cur;
      cur = cands.splice(pickIdx, 1)[0];
      used++;
    }
    if (loop.length < 3) return null;
    loops.push(loop);
  }
  const area = (loop) => {
    let a = 0;
    const pts = loop.map(q);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], r = pts[(i + 1) % pts.length];
      a += p[0] * r[1] - r[0] * p[1];
    }
    return a / 2;
  };
  const withArea = loops.map((l) => ({ l, a: area(l) }));
  const outer = withArea.filter((x) => x.a > 0).sort((x, y) => y.a - x.a);
  if (outer.length !== 1) return null; // several outer boundaries: let caller keep facets
  return [outer[0].l, ...withArea.filter((x) => x !== outer[0]).map((x) => x.l)];
}

/**
 * Split a closed mesh into its connected surfaces with signed volumes. A
 * hollow die has two: the outside (positive volume) and the cavity wall
 * (negative volume: its normals point into the cavity).
 */
export function meshComponents(positions, indices) {
  const nV = positions.length / 3;
  const parent = new Int32Array(nV).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(indices[t]);
    parent[find(indices[t + 1])] = a;
    parent[find(indices[t + 2])] = a;
  }
  const groups = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const r = find(indices[t]);
    if (!groups.has(r)) groups.set(r, []);
    const g = groups.get(r);
    g.push(indices[t], indices[t + 1], indices[t + 2]);
  }
  return [...groups.values()].map((idx) => {
    let vol = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const P = positions;
      vol += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
    }
    return { indices: Uint32Array.from(idx), volume: vol };
  });
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * STEP text for one or more closed meshes, all in one part (one solid body
 * per object). objects: [{ name, positions, indices, offset?: [x,y,z] }]
 */
export function toSTEPText(objects, { name = 'DiceMaster', author = '' } = {}) {
  const w = new Writer();
  // Units and context
  const mm = w.add('( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )');
  const rad = w.add('( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )');
  const sr = w.add('( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() )');
  const unc = w.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),${mm},'distance_accuracy_value','confusion accuracy')`);
  const ctx = w.add(`( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY') )`);
  // Product structure
  const ac = w.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
  w.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${ac})`);
  const pc = w.add(`PRODUCT_CONTEXT('',${ac},'mechanical')`);
  const prod = w.add(`PRODUCT(${str(name)},${str(name)},'',(${pc}))`);
  w.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${prod}))`);
  const pdf = w.add(`PRODUCT_DEFINITION_FORMATION('','',${prod})`);
  const pdc = w.add(`PRODUCT_DEFINITION_CONTEXT('part definition',${ac},'design')`);
  const pd = w.add(`PRODUCT_DEFINITION('design','',${pdf},${pdc})`);
  const pds = w.add(`PRODUCT_DEFINITION_SHAPE('','',${pd})`);

  const origin = w.add('CARTESIAN_POINT(\'\',(0.,0.,0.))');
  const dz = w.add('DIRECTION(\'\',(0.,0.,1.))');
  const dx = w.add('DIRECTION(\'\',(1.,0.,0.))');
  const placement = w.add(`AXIS2_PLACEMENT_3D('',${origin},${dz},${dx})`);

  const solids = [];
  let faceCount = 0;
  for (const obj of objects) {
    const off = obj.offset || [0, 0, 0];
    const p = obj.positions;
    const pt = (i) => [p[i * 3] + off[0], p[i * 3 + 1] + off[1], p[i * 3 + 2] + off[2]];
    const vref = new Map();
    const vertex = (i) => {
      if (!vref.has(i)) {
        const [x, y, z] = pt(i);
        const cp = w.add(`CARTESIAN_POINT('',(${real(x)},${real(y)},${real(z)}))`);
        vref.set(i, { cp, vp: w.add(`VERTEX_POINT('',${cp})`) });
      }
      return vref.get(i);
    };
    const edges = new Map(); // "min,max" -> { ref, a }
    const edge = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      let e = edges.get(k);
      if (!e) {
        const [ea, eb] = a < b ? [a, b] : [b, a];
        const pa = pt(ea), pb = pt(eb);
        const d = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        const len = Math.hypot(d[0], d[1], d[2]) || 1e-9;
        const dir = w.add(`DIRECTION('',(${real(d[0] / len)},${real(d[1] / len)},${real(d[2] / len)}))`);
        const vec = w.add(`VECTOR('',${dir},${real(len)})`);
        const line = w.add(`LINE('',${vertex(ea).cp},${vec})`);
        e = { ref: w.add(`EDGE_CURVE('',${vertex(ea).vp},${vertex(eb).vp},${line},.T.)`), a: ea };
        edges.set(k, e);
      }
      return w.add(`ORIENTED_EDGE('',*,*,${e.ref},${e.a === a ? '.T.' : '.F.'})`);
    };
    const writeFaces = (faces) => {
    const faceRefs = [];
    for (const f of faces) {
      const bounds = f.loops.map((loop, li) => {
        const oes = loop.map((a, i) => edge(a, loop[(i + 1) % loop.length]));
        const el = w.add(`EDGE_LOOP('',(${oes.join(',')}))`);
        return w.add(`${li === 0 ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',${el},.T.)`);
      });
      const n = f.normal;
      const refAxis = norm(cross(Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], n));
      const loc = vertex(f.loops[0][0]).cp;
      const ax = w.add(`DIRECTION('',(${real(n[0])},${real(n[1])},${real(n[2])}))`);
      const rf = w.add(`DIRECTION('',(${real(refAxis[0])},${real(refAxis[1])},${real(refAxis[2])}))`);
      const plane = w.add(`PLANE('',${w.add(`AXIS2_PLACEMENT_3D('',${loc},${ax},${rf})`)})`);
      faceRefs.push(w.add(`ADVANCED_FACE('',(${bounds.join(',')}),${plane},.T.)`));
    }
    faceCount += faceRefs.length;
    return w.add(`CLOSED_SHELL('',(${faceRefs.join(',')}))`);
    };
    // Outside surface, plus any cavities (hollow dice with a core inside).
    const comps = meshComponents(p, obj.indices).sort((a, b) => b.volume - a.volume);
    const outer = comps.filter((c) => c.volume > 0);
    const voids = comps.filter((c) => c.volume < 0);
    for (const [k, comp] of outer.entries()) {
      const shell = writeFaces(planarFaces(p, comp.indices));
      const myVoids = k === 0 ? voids : [];
      if (!myVoids.length) {
        solids.push(w.add(`MANIFOLD_SOLID_BREP(${str(obj.name)},${shell})`));
        continue;
      }
      // A void's shell is written facing out of the cavity, then flipped
      // (.F.) so it faces into it, as ISO 10303-42 expects.
      const voidRefs = myVoids.map((v) => {
        const faces = planarFaces(p, v.indices).map((f) => ({
          normal: f.normal.map((x) => -x),
          loops: f.loops.map((l) => l.slice().reverse()),
        }));
        return w.add(`ORIENTED_CLOSED_SHELL('',*,${writeFaces(faces)},.F.)`);
      });
      solids.push(w.add(`BREP_WITH_VOIDS(${str(obj.name)},${shell},(${voidRefs.join(',')}))`));
    }
  }
  const absr = w.add(`ADVANCED_BREP_SHAPE_REPRESENTATION(${str(name)},(${[...solids, placement].join(',')}),${ctx})`);
  w.add(`SHAPE_DEFINITION_REPRESENTATION(${pds},${absr})`);

  const stamp = new Date().toISOString().slice(0, 19);
  const header = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('DiceMaster dice, faceted B-rep'),'2;1');",
    `FILE_NAME(${str(`${name}.step`)},'${stamp}',(${str(author)}),(''),'DiceMaster','DiceMaster','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
  ];
  return { text: `${header.join('\n')}\n${w.lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`, faceCount, entities: w.n };
}

export function toSTEP(objects, opts) {
  return new Blob([toSTEPText(objects, opts).text], { type: 'model/step' });
}
