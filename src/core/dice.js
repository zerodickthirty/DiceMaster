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

function d10Verts(h, n = 5) {
  // n-gonal trapezohedron (2n kite faces; n = 5 is the D10): poles at ±h,
  // alternating ring at ±c. c is chosen so each kite is planar.
  const c36 = Math.cos(Math.PI / n);
  const c = (h * (1 - c36)) / (1 + c36);
  const v = [[0, 0, h], [0, 0, -h]];
  for (let i = 0; i < 2 * n; i++) {
    const a = (i * Math.PI) / n;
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

/**
 * Crystal D4: a square "pencil" (four long faces) with pyramid tips, at unit
 * width (distance across the long faces = 2). `length` is overall length and
 * `tip` the height of each pointed end, both as multiples of the width.
 * Tips are limited so the long faces keep at least a little length.
 */
export function crystalPlanes(length = 2.6, tip = 0.5, sides = 4) {
  const w = 1, zt = length;
  const h = Math.min(Math.max(tip, 0.05) * 2 * w, zt - 0.1); // tip height in units (width = 2w)
  const zb = zt - h;
  const planes = [];
  const around = Array.from({ length: sides }, (_, k) => [Math.cos((2 * Math.PI * k) / sides), Math.sin((2 * Math.PI * k) / sides)]);
  for (const [x, y] of around) planes.push({ n: [x, y, 0], d: w });
  for (const sz of [1, -1]) {
    for (const [x, y] of around) {
      // Plane through the tip (0,0,±zt) and the base edge at distance w, z = ±zb.
      const n = v3.norm([x * (zt - zb), y * (zt - zb), sz * w]);
      planes.push({ n, d: v3.dot(n, [x * w, y * w, sz * zb]) });
    }
  }
  return planes;
}

/** Prism: `sides` faces around plus two ends at ±halfHeight (unit radius). */
function prismPlanes(sides, halfHeight) {
  const planes = [];
  for (let k = 0; k < sides; k++) {
    const a = (2 * Math.PI * k) / sides + Math.PI / 2;
    planes.push({ n: [Math.cos(a), Math.sin(a), 0], d: 1 });
  }
  planes.push({ n: [0, 0, 1], d: halfHeight }, { n: [0, 0, -1], d: halfHeight });
  return planes;
}

/** All distinct signed permutations of a coordinate triple, as unit normals. */
function signedPerms(t, evenOnly = false) {
  const perms = evenOnly ? [[0, 1, 2], [1, 2, 0], [2, 0, 1]]
    : [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const out = [];
  for (const p of perms) for (let m = 0; m < 8; m++) {
    const v = p.map((i, j) => t[i] * ((m >> j) & 1 ? -1 : 1));
    const n = v3.norm(v);
    if (!out.some((q) => v3.dot(q, n) > 1 - 1e-9)) out.push(n);
  }
  return out;
}

const sideFaces = (f) => Math.abs(f.normal[2]) < 1e-6;

// name: shown in the type menu; short: chips, 3D labels, headings, files.
export const DICE = {
  d2: {
    // A coin: numbers on the two faces; the rim is a many-sided prism.
    name: 'D2 (Coin)', short: 'D2', sides: 2, sizeMeaning: 'diameter',
    defaultSize: 25, upMode: 'edge', general: true, labelFaces: (f) => Math.abs(f.normal[2]) > 0.999,
    planes: (o) => prismPlanes(48, Math.max(0.04, o.coinThickness ?? 0.16)),
  },
  d3: {
    // Rolling triangular barrel with pointed ends: lands on one of 3 sides.
    name: 'D3 (Barrel)', short: 'D3', sides: 3, sizeMeaning: 'twice the axis-to-face distance',
    defaultSize: 14, upMode: 'edge', general: true, labelFaces: sideFaces,
    planes: (o) => crystalPlanes(o.crystalLength ?? 2.6, o.crystalTip ?? 0.5, 3),
  },
  dbarrel: {
    // Long die with any number of sides (rolls along its length).
    name: 'Barrel (Any Number of Sides)', short: 'Barrel', sides: 6, sizeMeaning: 'twice the axis-to-face distance',
    defaultSize: 14, upMode: 'edge', general: true, labelFaces: sideFaces, readAlong: true,
    planes: (o) => crystalPlanes(o.crystalLength ?? 2.6, o.crystalTip ?? 0.5, Math.round(Math.min(20, Math.max(3, o.barrelSides ?? 6)))),
  },
  d4: {
    name: 'D4', short: 'D4', sides: 4, sizeMeaning: 'edge length',
    defaultSize: 20, upMode: 'vertex',
    verts: () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
  },
  d4crystal: {
    // Rolls along its length; numbers on the four long faces only.
    name: 'D4 Crystal', short: 'D4 Crystal', sides: 4, sizeMeaning: 'width across faces',
    defaultSize: 14, upMode: 'edge', general: true, labelFaces: (f) => Math.abs(f.normal[2]) < 1e-6,
    planes: (o) => crystalPlanes(o.crystalLength ?? 2.6, o.crystalTip ?? 0.5),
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
  d7: {
    // Pentagonal prism: five sides and two ends (not perfectly fair, the
    // common design).
    name: 'D7 (Pentagonal Prism)', short: 'D7', sides: 7, sizeMeaning: 'twice the axis-to-face distance',
    defaultSize: 18, upMode: 'edge', general: true,
    planes: (o) => prismPlanes(5, Math.max(0.2, o.prismHeight ?? 0.62)),
  },
  d8: {
    name: 'D8', short: 'D8', sides: 8, sizeMeaning: 'distance across faces',
    defaultSize: 16, upMode: 'vertex',
    // Square bipyramid: poles at ±h (1 = the regular octahedron). Every face
    // stays the same triangle at any height, so it stays fair.
    verts: (o) => { const h = Math.min(3, Math.max(0.5, o.d8Height ?? 1)); return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, h], [0, 0, -h]]; },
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
  d14: {
    name: 'D14', short: 'D14', sides: 14, sizeMeaning: 'distance across faces',
    defaultSize: 18, upMode: 'vertex',
    verts: (o) => d10Verts(o.d10Height ?? 1.809, 7),
  },
  d16: {
    name: 'D16', short: 'D16', sides: 16, sizeMeaning: 'distance across faces',
    defaultSize: 18, upMode: 'vertex',
    verts: (o) => d10Verts(o.d10Height ?? 1.809, 8),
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
  d24: {
    // Tetrakis hexahedron: 24 identical triangles.
    name: 'D24', short: 'D24', sides: 24, sizeMeaning: 'distance across faces',
    defaultSize: 22, upMode: 'vertex',
    planes: () => signedPerms([0, 1, 2]).map((n) => ({ n, d: 1 })),
  },
  d30: {
    // Rhombic triacontahedron: 30 identical rhombi.
    name: 'D30', short: 'D30', sides: 30, sizeMeaning: 'distance across faces',
    defaultSize: 24, upMode: 'vertex',
    planes: () => [...signedPerms([0, 0, PHI], true), ...signedPerms([0.5, PHI / 2, (PHI * PHI) / 2], true)].map((n) => ({ n, d: 1 })),
  },
  d100: {
    // A ball of 100 flat faces, all tangent to one sphere (no perfectly fair
    // 100-faced polyhedron exists; this is the usual printable design).
    name: 'D100', short: 'D100', sides: 100, sizeMeaning: 'distance across faces',
    defaultSize: 45, upMode: 'vertex',
    planes: () => fibonacciNormals(100).map((n) => ({ n, d: 1 })),
  },
};

/**
 * Polyhedron from tangent planes n·x = d (unit normals): each face is its
 * plane clipped by every other plane. Vertices are shared between faces, so
 * faces carry indices into one vertex list.
 */
export function facesFromPlanes(planes) {
  const verts = [];
  const d = Math.max(...planes.map((p) => p.d));
  const tol = 1e-7 * d;
  const index = (p) => {
    for (let i = 0; i < verts.length; i++) if (v3.len(v3.sub(verts[i], p)) < tol * 10) return i;
    verts.push(p);
    return verts.length - 1;
  };
  const faces = planes.map(({ n: nrm, d: dist }, pi) => {
    const t = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = v3.norm(v3.cross(t, nrm));
    const w = v3.cross(nrm, u);
    const p0 = v3.mul(nrm, dist);
    const B = 8 * d;
    let poly = [[-B, -B], [B, -B], [B, B], [-B, B]];
    for (const { n: m, d: dm } of planes) {
      if (m === nrm) continue;
      const a = v3.dot(m, u), b = v3.dot(m, w), c = dm - v3.dot(m, p0);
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
    return { normal: nrm, dist, ids, plane: pi };
  });
  // Planes that don't touch the solid (or shrank to nothing) give no face.
  const kept = faces.filter((f) => f.ids.length >= 3);
  return {
    verts,
    faces: kept.map((f) => ({ normal: f.normal, dist: f.dist, plane: f.plane, ids: f.ids, verts3: f.ids.map((i) => verts[i]) })),
  };
}

/** Vertices with the outward normals of the faces meeting at each. */
export function vertexNormals(verts, faces) {
  return verts.map((p, i) => ({ center: p, normals: faces.filter((f) => f.ids.includes(i)).map((f) => f.normal) }))
    .filter((v) => v.normals.length >= 3);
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
  let planes = null;
  if (def.planes) {
    // Built straight from face planes at the requested size (unit planes
    // have width 2, so distances scale by size / 2).
    planes = def.planes(opts).map(({ n, d }) => ({ n, d: (d * opts.size) / 2 }));
    ({ verts, faces } = facesFromPlanes(planes));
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
  const inradius = Math.min(...faces.map((f) => f.dist));
  const maxRound = def.general ? inradius * 0.5 : maxRounding(faces, inradius);
  const requested = Math.max(opts.rounding ?? 0, 0);
  const rounding = Math.min(requested, maxRound * 0.9);
  const k = (inradius - rounding) / inradius;

  // Rounded edges = the solid shrunk by r, wrapped in spheres of radius r.
  // When every face touches one inscribed sphere (all dice except the
  // crystal), the shrunk solid is just a scaled copy. Otherwise shrink each
  // face plane by r and rebuild; flat faces are the shrunk faces moved back
  // out by r.
  let roundCenters, insetFlat = null;
  if (def.general && rounding > 1e-6) {
    const inset = facesFromPlanes(faces.map((f) => ({ n: f.normal, d: f.dist - rounding })));
    roundCenters = vertexNormals(inset.verts, inset.faces);
    insetFlat = faces.map((f, i) => {
      const g = inset.faces.find((x) => x.plane === i);
      return g ? g.verts3.map((p) => v3.add(p, v3.mul(f.normal, rounding))) : [];
    });
  } else {
    if (!faces[0].ids) faces.forEach((f) => { f.ids = f.verts3.map((p) => verts.findIndex((q) => v3.len(v3.sub(p, q)) < 1e-6)); });
    roundCenters = vertexNormals(verts, faces).map((v) => ({ ...v, center: v3.mul(v.center, k) }));
  }

  const out = faces.map((f, idx) => {
    const n = f.normal;
    const origin = v3.mul(n, f.dist);
    const ref = upReference(n);
    const rel = f.verts3.map((p) => v3.sub(p, origin));
    let upDir;
    if (def.readAlong && Math.abs(n[2]) < 1e-6) {
      // Long narrow faces: numbers read along the length (up = around).
      upDir = v3.cross([0, 0, 1], n);
    } else if (def.upMode === 'vertex') {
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
      flat: insetFlat
        ? orderCCW(insetFlat[idx].map((p) => { const r = v3.sub(p, origin); return [v3.dot(r, uAxis), v3.dot(r, vAxis)]; }))
        : p2.map(([x, y]) => [x * k, y * k]),
      verts3: v3s,
      vertIdx: v3s.map((p) => { const exact = verts.indexOf(p); return exact >= 0 ? exact : verts.findIndex((q) => v3.len(v3.sub(p, q)) < 1e-6); }),
    };
  });

  // Opposite faces (all dice here except d4 are centrally symmetric).
  for (const f of out) {
    f.opposite = out.findIndex((g) => v3.dot(g.normal, f.normal) < -1 + 1e-6);
  }
  const die = { def, type, verts, inradius, rounding, roundingMax: maxRound, roundingClamped: requested > rounding + 1e-9, faces: out, roundCenters };
  if (!(rounding > 1e-6) && opts.chamfer > 1e-6) applyChamfer(die, opts.chamfer);
  return die;
}

/**
 * Chamfered (bevelled) edges: each edge is cut by a plane passing c mm in
 * from the edge on both of its faces. The die becomes the intersection of
 * all face and edge planes; each face's flat area is its trimmed polygon.
 */
function applyChamfer(die, c) {
  const { faces } = die;
  const planes = faces.map((f) => ({ n: f.normal, d: v3.dot(f.normal, f.origin) }));
  const nF = planes.length;
  // Largest sensible chamfer: well inside the smallest face.
  const maxC = Math.min(...faces.map((f) => {
    let r = Infinity;
    const p = f.poly;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const e = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(e[0], e[1]);
      r = Math.min(r, Math.abs(a[0] * e[1] - a[1] * e[0]) / l); // distance from face centre to edge line
    }
    return r;
  })) * 0.6;
  c = Math.min(c, maxC);
  for (let i = 0; i < nF; i++) for (let j = i + 1; j < nF; j++) {
    const shared = faces[i].vertIdx.filter((v) => faces[j].vertIdx.includes(v));
    if (shared.length < 2) continue;
    const P = die.verts[shared[0]], Q = die.verts[shared[1]];
    const ed = v3.norm(v3.sub(Q, P));
    const inward = (f) => {
      let w = v3.norm(v3.cross(ed, f.normal));
      const toC = v3.sub(f.verts3.reduce(v3.add, [0, 0, 0]).map((x) => x / f.verts3.length), P);
      if (v3.dot(w, toC) < 0) w = v3.mul(w, -1);
      return w;
    };
    const n = v3.norm(v3.add(faces[i].normal, faces[j].normal));
    planes.push({ n, d: v3.dot(n, v3.add(P, v3.mul(inward(faces[i]), c))) });
  }
  const cut = facesFromPlanes(planes);
  die.chamfer = c;
  die.bodyVerts = cut.verts;
  die.bodyPlanes = planes;
  for (const g of cut.faces) {
    if (g.plane >= nF) continue;
    const f = faces[g.plane];
    const flat = g.verts3.map((p) => { const r = v3.sub(p, f.origin); return [v3.dot(r, f.u), v3.dot(r, f.v)]; });
    f.flat = orderCCW(flat);
  }
}


function orderCCW(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a < 0 ? poly.slice().reverse() : poly;
}

/** Rounding radius at which the flat faces would vanish (k → 0). */
function maxRounding(faces, ri) {
  return ri;
}

/** Default face labels, with opposite faces summing to n+1 (or n-1 for d10). */
export function defaultLabels(die) {
  const { type, faces } = die;
  const n = faces.length;
  if (die.def.labelFaces) {
    // Only some faces carry numbers (crystal D4: the long faces); opposite
    // numbered faces sum to n+1.
    const idx = [...faces.keys()].filter((i) => die.def.labelFaces(faces[i]));
    const m = idx.length;
    const labels = new Array(n).fill(null);
    const order = idx.sort((a, b) => Math.atan2(faces[a].normal[1], faces[a].normal[0]) - Math.atan2(faces[b].normal[1], faces[b].normal[0]));
    let lo = 1, hi = m;
    for (const i of order) {
      if (labels[i] !== null) continue;
      labels[i] = String(lo++);
      const o = faces[i].opposite;
      if (o >= 0 && labels[o] === null && idx.includes(o)) labels[o] = String(hi--);
    }
    return labels;
  }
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
  // Pair each face with the one facing most nearly the other way (exactly
  // opposite on symmetric dice; the D16 has no exact opposites).
  const opp = faces.map((f) => f.opposite);
  if (opp.some((j) => j < 0)) {
    // Each face may pair with any face that is (one of) its most opposite;
    // find a perfect matching (Kuhn's algorithm; n is small).
    const dot = (i, j) => v3.dot(faces[i].normal, faces[j].normal);
    const cand = faces.map((_, i) => {
      const m = Math.min(...faces.map((__, j) => (j === i ? 2 : dot(i, j))));
      return faces.map((__, j) => j).filter((j) => j !== i && dot(i, j) <= m + 1e-6);
    });
    opp.fill(-1);
    const tryAug = (i, seen) => {
      for (const j of cand[i]) {
        if (seen.has(j)) continue;
        seen.add(j);
        if (opp[j] < 0 || tryAug(opp[j], seen)) { opp[j] = i; return true; }
      }
      return false;
    };
    // Match "upper" faces (by a stable order) to the rest.
    const upper = [...faces.keys()].filter((i) => faces[i].normal[2] > 1e-9 || (Math.abs(faces[i].normal[2]) <= 1e-9 && i < cand[i][0]));
    for (const i of upper) tryAug(i, new Set());
    for (let j = 0; j < n; j++) if (opp[j] >= 0) opp[opp[j]] = j;
  }
  const mutual = opp.every((j, i) => j >= 0 && opp[j] === i && v3.dot(faces[i].normal, faces[j].normal) < -0.85);
  if (mutual && n % 2 === 0) {
    // Walk faces in a stable order; pair each with its opposite.
    const order = [...faces.keys()].sort((a, b) => {
      const fa = faces[a].normal, fb = faces[b].normal;
      return fb[2] - fa[2] || Math.atan2(fa[1], fa[0]) - Math.atan2(fb[1], fb[0]);
    });
    let lo = 0, hi = n - 1;
    for (const i of order) {
      if (labels[i] !== null) continue;
      labels[i] = values[lo++];
      labels[opp[i]] = values[hi--];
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

/**
 * The die shrunk inward by t (every face plane moved in by t), with edges
 * rounded by radius r. This is the exact inward offset of a die whose own
 * edge radius is r + t, so a core made this way keeps the same distance t
 * from the outside everywhere, edges included.
 * Returns { verts } (sharp) or { roundCenters } (rounded), plus r.
 */
export function shrunkSolid(die, t, r = 0) {
  // Chamfered dice include their edge planes, so a core never pokes through a bevel.
  const src = die.bodyPlanes || die.faces.map((f) => ({ n: f.normal, d: v3.dot(f.normal, f.origin) }));
  const planes = src.map((p) => ({ n: p.n, d: p.d - t }));
  if (r > 1e-6) {
    const inner = facesFromPlanes(planes.map((p) => ({ n: p.n, d: p.d - r })));
    return { roundCenters: vertexNormals(inner.verts, inner.faces), r };
  }
  return { verts: facesFromPlanes(planes).verts, r: 0 };
}
