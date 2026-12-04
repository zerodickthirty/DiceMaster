/**
 * Unfold a die into a flat net. Faces are joined along shared edges (a
 * spanning tree of the face graph) and laid out without overlaps when
 * possible, preferring a layout that fills the given aspect ratio.
 *
 * faces: [{ origin, u, v, normal, poly }] — poly is 2D in the face frame
 * (u, v, normal right-handed, normal outward), so unfolding needs only
 * rotations and translations: nothing is mirrored.
 *
 * Returns { T: [affine per face: face 2D -> net 2D], bbox, edges } where an
 * affine is { a, b, c, d, e, f } mapping [x, y] -> [a x + c y + e, b x + d y + f].
 * edges lists the fold lines as [faceA, faceB, [x0, y0], [x1, y1]] in net space.
 */
const key3 = (p) => p.map((x) => Math.round(x * 1e3)).join(',');
const to3 = (f, [x, y]) => [0, 1, 2].map((i) => f.origin[i] + x * f.u[i] + y * f.v[i]);
const ap = (M, [x, y]) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f];

/** Rigid map sending p0 -> q0 and the direction p0->p1 onto q0->q1. */
function rigid(p0, p1, q0, q1) {
  const a1 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  const a2 = Math.atan2(q1[1] - q0[1], q1[0] - q0[0]);
  const r = a2 - a1, c = Math.cos(r), s = Math.sin(r);
  return { a: c, b: s, c: -s, d: c, e: q0[0] - (c * p0[0] - s * p0[1]), f: q0[1] - (s * p0[0] + c * p0[1]) };
}

/** Pairs of faces sharing an edge: { i, j, ei (edge index in i's poly), ej }. */
export function faceAdjacency(faces) {
  const byEdge = new Map();
  const adj = faces.map(() => []);
  faces.forEach((f, i) => {
    if (!f.poly || f.poly.length < 3) return;
    const P = f.poly.map((p) => key3(to3(f, p)));
    for (let k = 0; k < P.length; k++) {
      const a = P[k], b = P[(k + 1) % P.length];
      const id = a < b ? `${a}|${b}` : `${b}|${a}`;
      const other = byEdge.get(id);
      if (other && other.i !== i) {
        adj[i].push({ j: other.i, ei: k, ej: other.k });
        adj[other.i].push({ j: i, ei: other.k, ej: k });
      } else byEdge.set(id, { i, k });
    }
  });
  return adj;
}

/** Separating-axis test for two convex polygons, shrunk by eps so touching edges don't count. */
function overlaps(A, B, eps) {
  for (const P of [A, B]) {
    for (let k = 0; k < P.length; k++) {
      const p = P[k], q = P[(k + 1) % P.length];
      const n = [q[1] - p[1], p[0] - q[0]];
      const l = Math.hypot(n[0], n[1]) || 1;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const x of A) { const t = (x[0] * n[0] + x[1] * n[1]) / l; a0 = Math.min(a0, t); a1 = Math.max(a1, t); }
      for (const x of B) { const t = (x[0] * n[0] + x[1] * n[1]) / l; b0 = Math.min(b0, t); b1 = Math.max(b1, t); }
      if (a1 - eps <= b0 || b1 - eps <= a0) return false;
    }
  }
  return true;
}

function layoutFrom(faces, adj, root, order) {
  const T = faces.map(() => null);
  const edges = [];
  T[root] = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const queue = [root];
  while (queue.length) {
    const i = order === 'dfs' ? queue.pop() : queue.shift();
    const Pi = faces[i].poly;
    for (const { j, ei, ej } of adj[i]) {
      if (T[j]) continue;
      // Shared edge runs a->b on face i and b->a on face j.
      const a = ap(T[i], Pi[ei]), b = ap(T[i], Pi[(ei + 1) % Pi.length]);
      const Pj = faces[j].poly;
      T[j] = rigid(Pj[(ej + 1) % Pj.length], Pj[ej], a, b);
      edges.push([i, j, a, b]);
      queue.push(j);
    }
  }
  return { T, edges };
}

export function unfold(faces, { aspect = 1.6 } = {}) {
  const adj = faceAdjacency(faces);
  const ok = faces.map((f) => f.poly?.length >= 3);
  const n = faces.length;
  const scale = Math.max(...faces.flatMap((f) => (f.poly || []).map((p) => Math.hypot(p[0], p[1]))), 1);
  // Try a spread of roots (all of them for ordinary dice) and both orders.
  const step = Math.max(1, Math.floor(n / 24));
  let best = null;
  for (let root = 0; root < n; root += step) {
    if (!ok[root]) continue;
    for (const order of ['bfs', 'dfs']) {
      const { T, edges } = layoutFrom(faces, adj, root, order);
      const polys = faces.map((f, i) => (T[i] ? f.poly.map((p) => ap(T[i], p)) : null));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const P of polys) if (P) for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      let clash = 0;
      {
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          if (polys[i] && polys[j] && overlaps(polys[i], polys[j], scale * 1e-3)) clash++;
        }
      }
      const w = x1 - x0, h = y1 - y0;
      // How big the net can be drawn in a box of this aspect ratio.
      const fit = Math.min(aspect / w, 1 / h);
      const placed = T.filter(Boolean).length;
      const score = [placed, -clash, fit];
      if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && (score[1] > best.score[1] || (score[1] === best.score[1] && score[2] > best.score[2] * 1.0001)))) {
        best = { score, T, edges, bbox: { x0, y0, x1, y1 }, clash };
      }
    }
  }
  if (!best) return { T: faces.map(() => null), edges: [], bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, clash: 0 };
  // Faces the tree couldn't reach (no shared edges) are left out (T = null).
  return { T: best.T, edges: best.edges, bbox: best.bbox, clash: best.clash };
}

/**
 * Hinge map between neighbouring faces: takes points in face g's 2D frame to
 * face f's frame, as if g were folded flat about their shared edge.
 * adj from faceAdjacency. Returns null when f and g don't share an edge.
 */
export function hinge(faces, adj, f, g) {
  const e = adj[f]?.find((x) => x.j === g);
  if (!e) return null;
  const Pf = faces[f].poly, Pg = faces[g].poly;
  return rigid(Pg[(e.ej + 1) % Pg.length], Pg[e.ej], Pf[e.ei], Pf[(e.ei + 1) % Pf.length]);
}
