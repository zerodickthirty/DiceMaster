// Drafted (tapered) extrusions for engraving and embossing.
//
// A drafted wall is the Minkowski sum of the narrow end of the shape with a
// cone. manifold's generic minkowskiSum is exact but takes seconds per glyph,
// so we build the same solid directly from the identity
//
//     offset(P, r) = P  ∪  ⋃ edge rectangles  ∪  ⋃ convex-corner disk sectors
//
// Swept along z with r growing linearly, each term becomes a convex piece:
// a prism for P, and one hull per edge (edge wedge + the corner sector at its
// end). Convex hulls and a single batch union are fast in manifold and the
// result is exact up to the arc tolerance.

/**
 * @param wasm      manifold module
 * @param cs        CrossSection: the outline at the *wide* end (what shows on
 *                  the face surface)
 * @param opts.z0   z of the narrow end (engrave: floor, emboss: top)
 * @param opts.zs   z of the face surface (outline == cs here)
 * @param opts.z1   z of the far wide end (beyond the surface, buried or in air)
 * @param opts.angle draft angle in radians (0 = vertical walls)
 * @param opts.tol  arc tolerance in mm
 * @returns { solid, lostArea } — lostArea is the fraction of the outline area
 *          that vanished at the narrow end (thin strokes that drafted away).
 */
export function draftedSolid(wasm, cs, { z0, zs, z1, angle, tol }) {
  const { Manifold } = wasm;
  const lo = Math.min(z0, z1), hi = Math.max(z0, z1);
  if (!(angle > 1e-4)) {
    return { solid: Manifold.extrude(cs, hi - lo).translate([0, 0, lo]), lostArea: 0 };
  }
  const t = Math.tan(angle);
  const inset = Math.abs(zs - z0) * t;          // narrow end = surface outline shrunk
  const grow = Math.abs(z1 - z0) * t;           // total growth from narrow to far end
  // Miter joins keep sharp corners sharp at the face surface (round joins
  // would soften every corner of "1", "4", "7" by the inset radius).
  const narrow = cs.offset(-inset, 'Miter', MITER_LIMIT);
  const area0 = cs.area();
  const lostArea = area0 > 0 ? Math.max(0, 1 - (narrow.area() + perimeterArea(narrow, inset)) / area0) : 0;
  if (narrow.isEmpty()) {
    narrow.delete();
    return { solid: null, lostArea: 1 };
  }

  const polys = narrow.toPolygons(); // manifold orientation: material on the left
  const pieces = [];
  pieces.push(Manifold.extrude(narrow, hi - lo).translate([0, 0, lo]));
  const zn = z0, zw = z1;
  const segAngle = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tol / Math.max(grow, 1e-9))));

  for (const ring of polys) {
    const n = ring.length;
    if (n < 3) continue;
    // Outward edge normals (material on the left → outward is to the right).
    const normals = [];
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      normals.push([dy / l, -dx / l]);
    }
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      const na = normals[i], nb = normals[(i + 1) % n];
      const pts = [
        [a[0], a[1], zn], [b[0], b[1], zn],
        [a[0], a[1], zw], [b[0], b[1], zw],
        [a[0] + na[0] * grow, a[1] + na[1] * grow, zw],
        [b[0] + na[0] * grow, b[1] + na[1] * grow, zw],
      ];
      // Convex corner at b. Normally a miter point (sharp corner at every
      // height); for very acute corners, a cone sector (rounded) like
      // Clipper's miter limit. Edge wedge + its corner piece is still
      // convex, so one hull covers both.
      const cross = na[0] * nb[1] - na[1] * nb[0];
      const dotp = na[0] * nb[0] + na[1] * nb[1];
      const miterLen = Math.sqrt(2 / (1 + dotp));
      if (cross > 1e-12 && miterLen <= MITER_LIMIT) {
        const k = grow / (1 + dotp);
        pts.push([b[0] + (na[0] + nb[0]) * k, b[1] + (na[1] + nb[1]) * k, zw]);
        pts.push([b[0] + nb[0] * grow, b[1] + nb[1] * grow, zw]); // close the corner kite
      } else if (cross > 1e-12) {
        const a0 = Math.atan2(na[1], na[0]);
        const sweep = Math.atan2(cross, dotp);
        const steps = Math.max(1, Math.ceil(sweep / segAngle));
        for (let k = 1; k <= steps; k++) {
          const th = a0 + (sweep * k) / steps;
          pts.push([b[0] + Math.cos(th) * grow, b[1] + Math.sin(th) * grow, zw]);
        }
      }
      pieces.push(Manifold.hull(pts));
    }
  }
  const solid = Manifold.union(pieces);
  for (const p of pieces) p.delete();
  narrow.delete();
  return { solid, lostArea };
}

const MITER_LIMIT = 4;

function arcSegments(r, tol) {
  if (r <= tol) return 8;
  return Math.max(8, Math.ceil(Math.PI / Math.acos(1 - tol / r)));
}

/** Area an outward offset by r adds back (approx: perimeter * r). */
function perimeterArea(cs, r) {
  let per = 0;
  for (const ring of cs.toPolygons()) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      per += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  return per * r;
}
