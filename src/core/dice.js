// Die definitions and face extraction (pure JS, no WASM).
//
// Every die here is face-transitive, so all faces are tangent to an inscribed
// sphere of radius `inradius`. That lets edge rounding be done exactly (hull
// of spheres at shrunken vertices) while face flats stay on the same planes.

const PHI = (1 + Math.sqrt(5)) / 2;

const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; },
};
export { v3 };

function d10Verts(h) {
  // Pentagonal trapezohedron: poles at ±h, alternating ring at ±c.
  // c is chosen so each kite is planar.
  const c36 = Math.cos(Math.PI / 5);
  const c = (h * (1 - c36)) / (1 + c36);
  const v = [[0, 0, h], [0, 0, -h]];
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5;
    v.push([Math.cos(a), Math.sin(a), i % 2 === 0 ? c : -c]);
  }
  return v;
}

function icosaVerts() {
  const v = [];
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    v.push([0, s, t * PHI]);
    v.push([s, t * PHI, 0]);
    v.push([t * PHI, 0, s]);
  }
  return v;
}

/**
 * Evenly spread unit normals (Fibonacci sphere), first one near the top.
 * Used as tangent planes of a sphere: every face touches the same inscribed
 * sphere, so edge rounding and layout work exactly as on the other dice.
 */
function fibonacciNormals(n) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out = [];
  for (let k = 0; k < n; k++) {
    const z = 1 - (2 * k + 1) / n;
    const r = Math.sqrt(1 - z * z);
    out.push([r * Math.cos(k * golden), r * Math.sin(k * golden), z]);
  }
  return out;
}

// name: shown in the type menu; short: chips, 3D labels, headings, files.
export const DICE = {
  d4: {
    name: 'D4', short: 'D4', sides: 4, sizeMeaning: 'edge length',
    defaultSize: 20, upMode: 'vertex',
    verts: () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
  },
  d6: {
    name: 'D6', short: 'D6', sides: 6, sizeMeaning: 'edge length',
    defaultSize: 16, upMode: 'edge',
    verts: () => {
      const v = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]);
      return v;
    },
  },
  d8: {
    name: 'D8', short: 'D8', sides: 8, sizeMeaning: 'distance across faces',
    defaultSize: 16, upMode: 'vertex',
    verts: () => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
  },
  d10: {
    name: 'D10', short: 'D10', sides: 10, sizeMeaning: 'distance across faces',
    defaultSize: 16, upMode: 'vertex',
    verts: (o) => d10Verts(o.d10Height ?? 1.809),
  },
  d00: {
    name: 'D% (Percentile 00–90)', short: 'D%', sides: 10, sizeMeaning: 'distance across faces',
    defaultSize: 16, upMode: 'vertex',
    verts: (o) => d10Verts(o.d10Height ?? 1.809),
  },
  d12: {
    name: 'D12', short: 'D12', sides: 12, sizeMeaning: 'distance across faces',
    defaultSize: 18, upMode: 'vertex',
    verts: () => {
      const v = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]);
      const a = 1 / PHI, b = PHI;
      for (const s of [-1, 1]) for (const t of [-1, 1]) {
        v.push([0, s * a, t * b]);
        v.push([s * a, t * b, 0]);
        v.push([s * b, 0, t * a]);
      }
      return v;
    },
  },
  d20: {
    name: 'D20', short: 'D20', sides: 20, sizeMeaning: 'distance across faces',
    defaultSize: 20, upMode: 'vertex',
    verts: icosaVerts,
  },
  d20spin: {
    // Life-counter style: consecutive numbers sit on neighbouring faces.
    name: 'D20 Spindown', short: 'D20 Spindown', sides: 20, sizeMeaning: 'distance across faces',
    defaultSize: 20, upMode: 'vertex', numbering: 'spindown',
    verts: icosaVerts,
  },
  d100: {
    // A ball of 100 flat faces, all tangent to one sphere (no perfectly fair
    // 100-faced polyhedron exists; this is the usual printable design).
    name: 'D100', short: 'D100', sides: 100, sizeMeaning: 'distance across faces',
    defaultSize: 45, upMode: 'vertex',
    planes: () => fibonacciNormals(100),
  },
};

/**
 * Polyhedron from tangent planes n·x = d (unit normals): each face is its
 * plane clipped by every other plane. Vertices are shared between faces, so
 * faces carry indices into one vertex list.
 */
function facesFromPlanes(normals, d) {
  const verts = [];
  const tol = 1e-7 * d;
  const index = (p) => {
    for (let i = 0; i < verts.length; i++) if (v3.len(v3.sub(verts[i], p)) < tol * 10) return i;
    verts.push(p);
    return verts.length - 1;
  };
  const faces = normals.map((nrm) => {
    const t = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = v3.norm(v3.cross(t, nrm));
    const w = v3.cross(nrm, u);
    const p0 = v3.mul(nrm, d);
    const B = 4 * d;
    let poly = [[-B, -B], [B, -B], [B, B], [-B, B]];
    for (const m of normals) {
      if (m === nrm) continue;
      const a = v3.dot(m, u), b = v3.dot(m, w), c = d - v3.dot(m, p0);
      // keep a*x + b*y <= c
      const out = [];
      for (let i = 0; i < poly.length; i++) {
        const P = poly[i], Q = poly[(i + 1) % poly.length];
        const fp = a * P[0] + b * P[1] - c, fq = a * Q[0] + b * Q[1] - c;
        if (fp <= 0) out.push(P);
        if ((fp <= 0) !== (fq <= 0)) {
          const k = fp / (fp - fq);
          out.push([P[0] + (Q[0] - P[0]) * k, P[1] + (Q[1] - P[1]) * k]);
        }
      }
      poly = out;
    }
    // CCW in (u, w) = counter-clockwise seen from outside; drop repeats.
    const ids = [];
    for (const [x, y] of poly) {
      const id = index(v3.add(p0, v3.add(v3.mul(u, x), v3.mul(w, y))));
      if (ids[ids.length - 1] !== id && ids[0] !== id) ids.push(id);
    }
    return { normal: nrm, dist: d, ids };
  });
  return {
    verts,
    faces: faces.map((f) => ({ normal: f.normal, dist: f.dist, verts3: f.ids.map((i) => verts[i]) })),
  };
}

/** Supporting planes of a convex point set → faces with ordered vertices. */
function extractFaces(verts) {
  const n = verts.length;
  const planes = [];
  const tol = 1e-6;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    let nrm = v3.cross(v3.sub(verts[j], verts[i]), v3.sub(verts[k], verts[i]));
    const l = v3.len(nrm);
    if (l < tol) continue;
    nrm = v3.mul(nrm, 1 / l);
    let d = v3.dot(nrm, verts[i]);
    if (d < 0) { nrm = v3.mul(nrm, -1); d = -d; }
    if (verts.every((p) => v3.dot(nrm, p) <= d + tol)) {
      if (!planes.some((p) => v3.dot(p.n, nrm) > 1 - 1e-9)) planes.push({ n: nrm, d });
    }
  }
  return planes.map(({ n: nrm, d }) => {
    const on = verts.filter((p) => Math.abs(v3.dot(nrm, p) - d) < 1e-6);
    const c = v3.mul(on.reduce(v3.add, [0, 0, 0]), 1 / on.length);
    // Temporary basis to sort CCW (seen from outside).
    const t = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = v3.norm(v3.cross(t, nrm));
    const w = v3.cross(nrm, u);
    on.sort((a, b) => {
      const pa = v3.sub(a, c), pb = v3.sub(b, c);
      return Math.atan2(v3.dot(pa, w), v3.dot(pa, u)) - Math.atan2(v3.dot(pb, w), v3.dot(pb, u));
    });
    return { normal: nrm, dist: d, verts3: on };
  });
}

/** Reference "up" for a face: toward the pole on the same side, tie-broken. */
function upReference(n) {
  const sz = n[2] >= 0 ? 1 : -1;
  if (Math.abs(n[2]) > 0.999) return v3.norm([0.013, 1, 0]); // top/bottom faces of a d6
  return v3.norm([0.013, 0.0071, sz]);
}

/**
 * Build die geometry description.
 * opts: { size, rounding (mm), d10Height }
 * Returns { def, verts, inradius, faces:[{ normal, origin, u, v, poly, flat, ... }] }
 * poly/flat are 2D in the face frame (origin = sphere tangent point).
 */
export function buildDie(type, opts = {}) {
  const def = DICE[type];
  if (!def) throw new Error(`unknown die ${type}`);
  let verts, faces;
  if (def.planes) {
    // Built straight from tangent planes at the requested size.
    ({ verts, faces } = facesFromPlanes(def.planes(opts), opts.size / 2));
  } else {
    verts = def.verts(opts);
    faces = extractFaces(verts);
    // Normalize so size matches its meaning.
    const ri = faces[0].dist;
    let scale;
    if (def.sizeMeaning === 'edge length') {
      const f = faces[0].verts3;
      scale = opts.size / v3.len(v3.sub(f[0], f[1]));
    } else {
      scale = opts.size / (2 * ri);
    }
    verts = verts.map((p) => v3.mul(p, scale));
    faces = extractFaces(verts);
  }
  const inradius = faces[0].dist;
  const maxRound = maxRounding(faces, inradius);
  const requested = Math.max(opts.rounding ?? 0, 0);
  const rounding = Math.min(requested, maxRound * 0.9);
  const k = (inradius - rounding) / inradius;

  const out = faces.map((f, idx) => {
    const n = f.normal;
    const origin = v3.mul(n, f.dist);
    const ref = upReference(n);
    const rel = f.verts3.map((p) => v3.sub(p, origin));
    let upDir;
    if (def.upMode === 'vertex') {
      upDir = rel.reduce((best, p) => (v3.dot(v3.norm(p), ref) > v3.dot(v3.norm(best), ref) ? p : best));
    } else {
      const mids = rel.map((p, i) => v3.mul(v3.add(p, rel[(i + 1) % rel.length]), 0.5));
      upDir = mids.reduce((best, p) => (v3.dot(v3.norm(p), ref) > v3.dot(v3.norm(best), ref) ? p : best));
    }
    // Project onto plane and build right-handed frame (u right, v up, n out).
    const vAxis = v3.norm(v3.sub(upDir, v3.mul(n, v3.dot(upDir, n))));
    const uAxis = v3.cross(vAxis, n);
    const poly = rel.map((p) => [v3.dot(p, uAxis), v3.dot(p, vAxis)]);
    // Ensure CCW.
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const order = area < 0 ? [...poly.keys()].reverse() : [...poly.keys()];
    const p2 = order.map((i) => poly[i]);
    const v3s = order.map((i) => f.verts3[i]);
    return {
      index: idx,
      normal: n,
      origin,
      u: uAxis,
      v: vAxis,
      poly: p2,
      // Flat region left after edge rounding, same frame.
      flat: p2.map(([x, y]) => [x * k, y * k]),
      verts3: v3s,
      vertIdx: v3s.map((p) => { const exact = verts.indexOf(p); return exact >= 0 ? exact : verts.findIndex((q) => v3.len(v3.sub(p, q)) < 1e-6); }),
    };
  });

  // Opposite faces (all dice here except d4 are centrally symmetric).
  for (const f of out) {
    f.opposite = out.findIndex((g) => v3.dot(g.normal, f.normal) < -1 + 1e-6);
  }
  return { def, type, verts, inradius, rounding, roundingMax: maxRound, roundingClamped: requested > rounding + 1e-9, faces: out };
}

/** Rounding radius at which the flat faces would vanish (k → 0). */
function maxRounding(faces, ri) {
  return ri;
}

/** Default face labels, with opposite faces summing to n+1 (or n-1 for d10). */
export function defaultLabels(die) {
  const { type, faces } = die;
  const n = faces.length;
  const values = type === 'd10'
    ? [...Array(10).keys()].map(String)
    : type === 'd00'
      ? [...Array(10).keys()].map((i) => (i === 0 ? '00' : `${i}0`))
      : [...Array(n).keys()].map((i) => String(i + 1));
  const labels = new Array(n).fill(null);
  if (die.def.numbering === 'spindown') {
    // 20 on top, counting down along a path of neighbouring faces.
    spindownOrder(faces).forEach((fi, k) => { labels[fi] = values[n - 1 - k]; });
    return labels;
  }
  if (faces.every((f) => f.opposite >= 0)) {
    // Walk faces in a stable order; pair each with its opposite.
    const order = [...faces.keys()].sort((a, b) => {
      const fa = faces[a].normal, fb = faces[b].normal;
      return fb[2] - fa[2] || Math.atan2(fa[1], fa[0]) - Math.atan2(fb[1], fb[0]);
    });
    let lo = 0, hi = n - 1;
    for (const i of order) {
      if (labels[i] !== null) continue;
      labels[i] = values[lo++];
      labels[faces[i].opposite] = values[hi--];
    }
  } else {
    faces.forEach((f, i) => { labels[i] = values[i]; });
  }
  return labels;
}

/**
 * Faces in spindown order: a route through edge-sharing neighbours that
 * visits every face once, starting at the top face. A closed route (last
 * face next to the first, so 1 sits beside 20) is preferred. Neighbours are
 * tried top-down and then around, which gives an orderly spiral.
 */
export function spindownOrder(faces) {
  const n = faces.length;
  const adj = faces.map((f, i) => faces
    .map((g, j) => j)
    .filter((j) => j !== i && faces[j].vertIdx.filter((v) => f.vertIdx.includes(v)).length >= 2));
  const az = (f) => Math.atan2(f.normal[1], f.normal[0]);
  const start = [...faces.keys()].reduce((a, b) => (faces[b].normal[2] > faces[a].normal[2] ? b : a));
  const path = [start];
  const used = new Set([start]);
  let bestOpen = null;
  const order = (i) => adj[i].slice().sort((a, b) => {
    const dz = faces[b].normal[2] - faces[a].normal[2];
    if (Math.abs(dz) > 1e-6) return dz;
    const da = (az(faces[a]) - az(faces[i]) + 4 * Math.PI) % (2 * Math.PI);
    const db = (az(faces[b]) - az(faces[i]) + 4 * Math.PI) % (2 * Math.PI);
    return da - db;
  });
  const dfs = () => {
    if (path.length === n) {
      if (adj[path[n - 1]].includes(start)) return true;
      bestOpen ||= path.slice();
      return false;
    }
    for (const j of order(path[path.length - 1])) {
      if (used.has(j)) continue;
      used.add(j); path.push(j);
      if (dfs()) return true;
      used.delete(j); path.pop();
    }
    return false;
  };
  return dfs() ? path : bestOpen;
}

/**
 * d4 "vertex" numbering: each die vertex gets a number; each face shows the
 * numbers of its three corners. Returns per-face arrays aligned to face.poly.
 */
export function d4VertexLabels(die) {
  return die.faces.map((f) => f.vertIdx.map((vi) => String(vi + 1)));
}
