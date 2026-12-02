// Build a printable die mesh: body + engraved/embossed labels.
// All solid modelling goes through manifold-3d, whose booleans are
// guaranteed to produce watertight, manifold output.

import { buildDie, defaultLabels, d4VertexLabels, shrunkSolid, v3 } from './dice.js';
import { buildLabel, buildGraphicLabel, rotateLabel, needsOrientationMark } from './text.js';
import { draftedSolid } from './draft.js';
import {
  analyzeLabel, placeLabel, directionVector, nearestCorner, polygonCentroid, sub,
} from './layout.js';

export const DEFAULT_LAYOUT = {
  mode: 'box',           // 'center' | 'box' | 'justify'
  margin: 0.8,           // mm from flat-face edge
  sizeMode: 'fit',       // 'fixed' | 'fit'
  size: 6,               // character (cap) height in mm when fixed
  fill: 1,               // fraction of max size when fitting
  uniform: true,         // same size on every face
  direction: 'top',      // justify direction (compass name or degrees)
  snapCorner: false,     // justify toward the nearest face corner
  orient: 'upright',     // 'upright' | 'toward' (rotate to face justify dir)
  rotation: 0,           // extra rotation, degrees
  offsetX: 0, offsetY: 0, // mm nudge (center mode)
  centerOn: 'ink',       // 'ink' | 'cap'
};

export const DEFAULT_SETTINGS = {
  type: 'd20',
  size: 20,
  edges: 'rounded',      // 'rounded' | 'sharp'
  rounding: 0.8,         // mm edge fillet radius (when rounded)
  d10Height: 1.809,
  style: 'engrave',      // 'engrave' | 'emboss'
  depth: 0.6,            // mm
  draftAngle: 0,         // degrees; tapers engraving/emboss walls
  strokeAdjust: 0,       // mm outline offset (+ bolder, - thinner)
  tracking: 0.04,        // extra glyph spacing in cap heights
  kerning: true,
  orientationMark: 'underline', // 'none' | 'underline' | 'dot'
  d4Style: 'vertex',     // 'vertex' (corners, read top) | 'edge' (edges, read bottom) | 'face'
  crystalLength: 2.6,    // D4 Crystal overall length, × width
  curveTolerance: 0.005, // mm chord error for glyph curves
  sphereDetail: 8,       // edge-rounding subdivisions per face-pair arc
  labels: null,          // per-face text overrides (array) or null for default
  layout: { ...DEFAULT_LAYOUT },
  faceOverrides: {},     // { [faceIndex]: partial layout + {text, mark, graphic, scale} }
  glyphs: {},            // set-wide, per value: { [value]: { text, graphic, mark, scale } }
  setScale: 0,           // when > 0, caps the uniform base height (match a whole set)
  graphics: {},          // { [id]: { name, contours (normalized), aspect } }
  core: {                // blank inner core for two-part / multi-material dice
    enabled: false,
    offset: 0.6,         // mm from the backs of the numbers to the core
    clearance: 0,        // mm gap between core and cavity (0 = print together)
  },
};

/**
 * Key for a value in the set-wide glyph table. Percentile values ("20" on a
 * d00 means 20%) get their own keys so they don't collide with plain numbers.
 */
export function glyphKey(type, value) {
  return type === 'd00' ? `d00:${value}` : String(value);
}

/** Values a die shows, in face order (d4 corner style: its corner numbers). */
export function dieValues(die, settings) {
  if (settings.type === 'd4' && settings.d4Style !== 'face') return ['1', '2', '3', '4'];
  const labels = settings.labels && settings.labels.length === die.faces.length ? settings.labels : defaultLabels(die);
  return labels.filter((v) => v != null);
}

/** Edge radius actually used. */
export function effectiveRounding(settings) {
  return settings.edges === 'sharp' ? 0 : Math.max(0, settings.rounding || 0);
}

/** Mat4 (column-major) taking face-frame coordinates to die coordinates. */
function faceMatrix(f) {
  const { u, v, normal: n, origin: o } = f;
  return [u[0], u[1], u[2], 0, v[0], v[1], v[2], 0, n[0], n[1], n[2], 0, o[0], o[1], o[2], 1];
}

/**
 * Rounded body: hull of spheres (radius r) at the shrunken vertices. Sphere
 * sample directions are built from the face normals around each vertex, so
 * face flats land exactly on the original planes and edge arcs are true
 * cylinders, instead of the lumpy facets of a generic UV sphere.
 */
function roundedBodyPoints(die, r, detail) {
  const pts = [];
  // die.roundCenters: corners of the solid shrunk by r, each with the
  // normals of the faces meeting there (see buildDie).
  for (const { center, normals } of die.roundCenters) {
    // Order adjacent face normals around the corner's outward direction.
    const axis = v3.norm(normals.reduce(v3.add, [0, 0, 0]));
    const t = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = v3.norm(v3.cross(t, axis)), e2 = v3.cross(axis, e1);
    const ns = normals.slice()
      .sort((a, b) => Math.atan2(v3.dot(a, e2), v3.dot(a, e1)) - Math.atan2(v3.dot(b, e2), v3.dot(b, e1)));
    const c = axis;
    const N = detail;
    for (let i = 0; i < ns.length; i++) {
      const a = ns[i], b = ns[(i + 1) % ns.length];
      // Barycentric grid on spherical triangle (c, a, b).
      for (let p = 0; p <= N; p++) for (let q = 0; q <= N - p; q++) {
        const w = N - p - q;
        const d = v3.norm(v3.add(v3.add(v3.mul(a, p), v3.mul(b, q)), v3.mul(c, w)));
        pts.push(v3.add(center, v3.mul(d, r)));
      }
    }
  }
  return pts;
}

/**
 * Coplanar faces between hull pieces can leave zero-volume flaps after a
 * boolean. They're valid manifolds but useless (and they'd confuse slicers),
 * so drop any component without real volume.
 */
function dropSlivers(Manifold, m, keep) {
  const parts = m.decompose();
  if (parts.length <= 1) { parts.forEach((p) => p.delete()); return m; }
  const good = parts.filter((p) => Math.abs(p.volume()) > 1e-4);
  parts.filter((p) => !good.includes(p)).forEach((p) => p.delete());
  good.forEach(keep);
  return good.length === 1 ? good[0] : keep(Manifold.compose(good));
}

/**
 * Map per-triangle label flags from one mesh to a simplified version of it.
 * Simplification only removes vertices (survivors keep exact positions), so
 * identical triangles match by position; for the few reshaped ones, use the
 * flags of their vertices.
 */
function transferLabels(src, srcFlags, dst) {
  const key = (m, i) => `${m.vertProperties[i * 3]},${m.vertProperties[i * 3 + 1]},${m.vertProperties[i * 3 + 2]}`;
  const triKey = (m, t) => [key(m, m.triVerts[t]), key(m, m.triVerts[t + 1]), key(m, m.triVerts[t + 2])].sort().join('|');
  const byTri = new Map();
  const vert = new Map(); // position -> bit 1: touches label tri, bit 2: touches body tri
  for (let t = 0; t < src.triVerts.length; t += 3) {
    const f = srcFlags[t / 3];
    byTri.set(triKey(src, t), f);
    for (let k = 0; k < 3; k++) {
      const pk = key(src, src.triVerts[t + k]);
      vert.set(pk, (vert.get(pk) || 0) | (f ? 1 : 2));
    }
  }
  const out = new Uint8Array(dst.triVerts.length / 3);
  for (let t = 0; t < dst.triVerts.length; t += 3) {
    const hit = byTri.get(triKey(dst, t));
    if (hit !== undefined) { out[t / 3] = hit; continue; }
    let pureLabel = 0, pureBody = 0;
    for (let k = 0; k < 3; k++) {
      const v = vert.get(key(dst, dst.triVerts[t + k])) || 0;
      if (v === 1) pureLabel++;
      if (v === 2) pureBody++;
    }
    out[t / 3] = pureLabel > pureBody ? 1 : 0;
  }
  return out;
}

/**
 * Core geometry for a die: how far in it sits (t), its edge radius, and the
 * cavity it needs (the core grown by the clearance).
 */
export function corePlan(die, settings) {
  const c = { ...DEFAULT_SETTINGS.core, ...(settings.core || {}) };
  if (!c.enabled) return null;
  const engrave = settings.style !== 'emboss';
  // "Backs of the numbers": engraving floors, or the surface under embossing.
  const t = (engrave ? Math.max(0.05, settings.depth) : 0) + Math.max(0, c.offset);
  const clearance = Math.max(0, c.clearance);
  const rCore = Math.max(0, die.rounding - t);
  const tooDeep = t >= die.inradius * 0.85;
  return { t, rCore, clearance, tCavity: t - clearance, rCavity: rCore + clearance, tooDeep };
}

function solidFrom(Manifold, spec, detail) {
  if (spec.roundCenters) return Manifold.hull(roundedBodyPoints({ roundCenters: spec.roundCenters }, spec.r, detail));
  return Manifold.hull(spec.verts);
}

/** Resolve the effective layout for a face. */
function layoutFor(settings, faceIdx) {
  return { ...DEFAULT_LAYOUT, ...settings.layout, ...(settings.faceOverrides[faceIdx] || {}) };
}

/**
 * Build all label placements (pure JS: no WASM needed). Exposed separately so
 * the UI can preview layout boxes instantly.
 */
export function planLabels(settings, font) {
  const die = buildDie(settings.type, { ...settings, rounding: effectiveRounding(settings) });
  const graphics = settings.graphics || {};
  const glyphs = settings.glyphs || {};
  const faceOv = (fi) => settings.faceOverrides?.[fi] || {};
  const gfxById = (id) => (id && graphics[id]?.contours?.length ? graphics[id] : null);
  const texts = settings.labels && settings.labels.length === die.faces.length
    ? settings.labels
    : defaultLabels(die);
  const warnings = [];
  if (die.roundingClamped) {
    warnings.push(`Edge radius limited to ${die.rounding.toFixed(2)} mm: larger radii would leave almost no flat face.`);
  }
  const items = []; // one per label instance

  /**
   * What to draw for a value. Precedence: this face's own edits, then the
   * set-wide glyph table entry for the value, then the value itself.
   */
  const resolve = (value, ov = {}) => {
    const g = glyphs[glyphKey(settings.type, value)] || {};
    const graphic = ov.graphic ? gfxById(ov.graphic)
      : ov.text != null ? null
        : gfxById(g.graphic);
    const text = ov.text ?? (typeof g.text === 'string' && g.text !== '' ? g.text : value);
    return { value, text, graphic, mark: ov.mark ?? g.mark, scale: ov.scale ?? g.scale ?? 1 };
  };

  const vertexStyle = settings.type === 'd4' && settings.d4Style === 'vertex';
  const edgeStyle = settings.type === 'd4' && settings.d4Style === 'edge';
  const multi = vertexStyle || edgeStyle; // several numbers per face
  const d4v = vertexStyle ? d4VertexLabels(die) : null;
  const resolved = die.faces.map((_, i) => resolve(texts[i], faceOv(i)));
  // A face's name is the number it shows by default. On a corner-numbered
  // d4 that's the number which reads on top when the face is down: the one
  // corner number not printed on it.
  const defaults = defaultLabels(die);
  let blank = 0;
  const faceNames = die.faces.map((f, i) => (vertexStyle
    ? String([1, 2, 3, 4].find((n) => !f.vertIdx.includes(n - 1)))
    : defaults[i] != null ? String(defaults[i]) : `T${++blank}`)); // T = unnumbered tip faces
  const allTexts = resolved.map((r) => r.text);

  die.faces.forEach((face, fi) => {
    const L = layoutFor(settings, fi);
    const flat = face.flat;
    const centroid = polygonCentroid(flat);
    const justifyDir = () => {
      let direction = directionVector(L.direction);
      if (L.mode === 'justify' && L.snapCorner) {
        const ci = nearestCorner(flat, direction);
        const d = sub(flat[ci], centroid);
        const l = Math.hypot(d[0], d[1]);
        direction = [d[0] / l, d[1] / l];
      }
      return direction;
    };
    const instances = [];
    const r = resolved[fi];
    if (edgeStyle && !faceOv(fi).graphic) {
      // Read-the-bottom D4: along each edge, the number of the face on the
      // other side of it. With the die resting on face B, all three visible
      // faces show B's number along their bottom edges.
      const poly = flat;
      poly.forEach((p, k) => {
        const q = poly[(k + 1) % poly.length];
        const a = face.vertIdx[k], b = face.vertIdx[(k + 1) % poly.length];
        const nb = die.faces.findIndex((g, j) => j !== fi && g.vertIdx.includes(a) && g.vertIdx.includes(b));
        if (nb < 0) return;
        const rc = resolve(String(defaults[nb]), { text: faceOv(fi).edgeTexts?.[k] });
        const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const dir = sub(mid, centroid);
        const l = Math.hypot(dir[0], dir[1]);
        instances.push({
          ...rc, text: rc.graphic ? (rc.graphic.name || 'image') : rc.text,
          cornerIdx: null, cell: [p, q, centroid], direction: [dir[0] / l, dir[1] / l],
          // Upright when this edge is at the bottom: "up" points away from it.
          angle: Math.atan2(-dir[1], -dir[0]) - Math.PI / 2,
          L: { ...L, mode: 'justify' },
        });
      });
    } else if (vertexStyle && !faceOv(fi).graphic) {
      d4v[fi].forEach((value, ci) => {
        const rc = resolve(value, { text: faceOv(fi).cornerTexts?.[ci] });
        const dir = sub(flat[ci], centroid);
        const l = Math.hypot(dir[0], dir[1]);
        instances.push({
          ...rc, text: rc.graphic ? (rc.graphic.name || 'image') : rc.text,
          cornerIdx: ci, direction: [dir[0] / l, dir[1] / l],
          // Vertex-style d4 numbers always point at their corner.
          L: { ...L, mode: 'justify', orient: 'toward' },
        });
      });
    } else if (r.graphic) {
      instances.push({ ...r, text: r.graphic.name || 'image', cornerIdx: null, direction: justifyDir(), L });
    } else {
      if (r.text == null || r.text === '') return;
      // A lone label may use the whole face; only shared faces get cells.
      instances.push({ ...r, cornerIdx: null, direction: justifyDir(), L });
    }

    for (const inst of instances) {
      const { L: Li } = inst;
      const mark = inst.graphic ? 'none' : (inst.mark
        ?? (needsOrientationMark(inst.text, multi ? [] : allTexts) ? settings.orientationMark : 'none'));
      const opts = { tracking: settings.tracking, kerning: settings.kerning, mark, tol: 0.003 };
      const base = inst.graphic ? buildGraphicLabel(inst.graphic) : buildLabel(font, inst.text, opts);
      if (!base) { warnings.push(`Face ${faceNames[fi]}: "${inst.text}" has no drawable glyphs in this font`); continue; }
      let ang = (Li.rotation * Math.PI) / 180;
      if (inst.angle != null) ang += inst.angle;
      else if (Li.mode === 'justify' && Li.orient === 'toward') {
        ang += Math.atan2(inst.direction[1], inst.direction[0]) - Math.PI / 2;
      }
      const label = rotateLabel(base, ang);
      const lopts = {
        mode: Li.mode, margin: Li.margin, offset: [Li.offsetX, Li.offsetY],
        direction: inst.direction, cornerIdx: inst.cornerIdx, cell: inst.cell, centerOn: Li.centerOn,
      };
      const analysis = analyzeLabel(flat, label, lopts);
      if (analysis.fit <= 0) {
        warnings.push(`Face ${faceNames[fi]}: no room for "${inst.text}" (${analysis.reason || 'margin too large'})`);
      }
      const g = Math.max(0.05, +inst.scale || 1);
      items.push({ face, fi, inst, Li, opts, ang, label, lopts, analysis, g });
    }
  });

  // Decide scales. Each label has a relative size g (from the glyph table or
  // a face edit). Sizes are worked out as a "base" height that g multiplies:
  //  - fixed: base = requested height
  //  - fit:   base = largest that fits (g > 1 can't exceed the space)
  // Uniform labels share one base: the largest every one of them can take.
  // settings.setScale caps that base so a whole set can match.
  const baseWant = (it) => (it.Li.sizeMode === 'fit'
    ? (it.analysis.fit * it.Li.fill) / Math.max(it.g, 1)
    : it.Li.size);
  const uniformItems = items.filter((it) => it.Li.uniform);
  let uniformBase = uniformItems.length
    ? Math.min(...uniformItems.map((it) => Math.min(baseWant(it), it.analysis.fit / it.g)))
    : 0;
  const ownUniformBase = uniformBase;
  if (settings.setScale > 0 && uniformBase > settings.setScale) uniformBase = settings.setScale;
  for (const it of items) {
    const want = baseWant(it) * it.g;
    const s = it.Li.uniform ? uniformBase * it.g : Math.min(want, it.analysis.fit);
    if (it.Li.sizeMode === 'fixed' && s < want - 1e-6 && !(settings.setScale > 0 && it.Li.uniform && ownUniformBase * it.g >= want - 1e-6)) {
      it.shrunk = true;
    }
    it.scale = s;
    let p = placeLabel(it.analysis, it.label, s, it.lopts);
    if (!p && (it.lopts.cornerIdx != null || it.lopts.cell)) {
      // Too big for its corner/edge cell: fall back to the whole face.
      it.analysis = analyzeLabel(it.face.flat, it.label, { ...it.lopts, cornerIdx: null, cell: null });
      p = placeLabel(it.analysis, it.label, s, it.lopts);
    }
    it.pos = p;
  }
  const shrunk = items.filter((it) => it.shrunk && it.scale > 0);
  if (shrunk.length) {
    const min = Math.min(...shrunk.map((it) => it.scale));
    warnings.push(
      `Requested ${items[0].Li.size} mm characters don't fit inside the margin on ${new Set(shrunk.map((x) => x.fi)).size} face(s); ` +
      `reduced to ${min.toFixed(2)} mm${items[0].Li.uniform ? ' on all faces (uniform)' : ''}.`,
    );
  }
  const contents = resolved.map((r, i) => (multi && !faceOv(i).graphic
    ? { text: plan_texts_for(i) }
    : r.graphic ? { graphic: r.graphic.name } : { text: r.text }));
  return { die, items, warnings, texts: allTexts, values: texts, contents, faceNames, uniformBase: ownUniformBase };

  function plan_texts_for(i) { return items.filter((it) => it.fi === i).map((it) => it.inst.text).join(' '); }
}

/**
 * Final label outlines (mm, face frame) for one planned item, re-flattened at
 * the real scale so curve error matches settings.curveTolerance in mm.
 */
export function labelOutlines(item, font, settings) {
  if (!item.pos || item.scale <= 0) return [];
  const tol = settings.curveTolerance / item.scale;
  // Graphics are already vectors; text is re-flattened at the final scale.
  const fine = item.inst.graphic
    ? item.label
    : rotateLabel(buildLabel(font, item.inst.text, { ...item.opts, tol }), item.ang);
  const { pos, scale } = item;
  return fine.parts.map((rings) => rings.map((ring) => ring.map(([x, y]) => [pos[0] + x * scale, pos[1] + y * scale])));
}

/** Build the final manifold. `wasm` is the initialized manifold-3d module. */
export function buildDieMesh(wasm, settings, font) {
  const { Manifold, CrossSection } = wasm;
  const plan = planLabels(settings, font);
  const { die } = plan;
  const trash = [];
  const keep = (m) => { trash.push(m); return m; };

  try {
    let body;
    if (die.rounding > 1e-4) {
      body = keep(Manifold.hull(roundedBodyPoints(die, die.rounding, Math.max(2, settings.sphereDetail | 0))));
    } else {
      body = keep(Manifold.hull(die.verts));
    }
    // Tag the body so triangles can be traced back after booleans.
    body = keep(body.asOriginal());
    const bodyId = body.originalID();

    const solids = [];
    const draftLoss = [];
    const engrave = settings.style !== 'emboss';
    const depth = Math.max(0.05, settings.depth);
    for (const item of plan.items) {
      const parts = labelOutlines(item, font, settings);
      if (!parts.length) continue;
      let cs = null;
      const fill = item.label.fill || 'NonZero';
      for (const rings of parts) {
        const piece = keep(new CrossSection(rings, fill));
        cs = cs ? keep(cs.add(piece)) : piece;
      }
      if (Math.abs(settings.strokeAdjust) > 1e-6) {
        cs = keep(cs.offset(settings.strokeAdjust, 'Round', 2, 24));
      }
      // Remove points closer than a fraction of the curve tolerance.
      cs = keep(cs.simplify(settings.curveTolerance * 0.25));
      if (cs.isEmpty()) continue;
      // Engrave: cutter from the floor (-depth) up through the surface into
      // air (+over). Emboss: from the top (+depth) down into the body
      // (-over). With draft, the narrow end is the floor/top and the outline
      // exactly matches the layout where it meets the face surface.
      const over = 0.5;
      const { solid, lostArea } = draftedSolid(wasm, cs, {
        z0: engrave ? -depth : depth,
        zs: 0,
        z1: engrave ? over : -over,
        angle: (Math.max(0, Math.min(60, settings.draftAngle || 0)) * Math.PI) / 180,
        tol: settings.curveTolerance,
      });
      if (lostArea > 0.05) {
        draftLoss.push(`${item.inst.text} (face ${plan.faceNames[item.fi]}, ${(lostArea * 100).toFixed(0)}%)`);
      }
      if (!solid) continue;
      keep(solid);
      solids.push(keep(solid.transform(faceMatrix(item.face))));
    }

    if (draftLoss.length) {
      plan.warnings.push(
        `Draft angle is too steep for the stroke width: parts of ${draftLoss.slice(0, 4).join(', ')}` +
        `${draftLoss.length > 4 ? ` and ${draftLoss.length - 4} more` : ''} don't reach full depth. ` +
        'Reduce the draft angle or depth, or increase stroke weight.',
      );
    }
    let result = body;
    if (solids.length) {
      const all = keep(Manifold.union(solids));
      result = keep(engrave ? body.subtract(all) : body.add(all));
      result = dropSlivers(Manifold, result, keep);
    }
    // Blank core: hollow the numbered die to the core's shape (grown by the
    // fit clearance) and build the core itself as a separate solid.
    let core = null;
    let cavityId = -1;
    const cp = corePlan(die, settings);
    if (cp?.tooDeep) {
      plan.warnings.push(`Core skipped: depth plus offset (${cp.t.toFixed(2)} mm) leaves almost nothing inside this die. Reduce the offset.`);
    } else if (cp) {
      const detail = Math.max(2, settings.sphereDetail | 0);
      const cavity = keep(keep(solidFrom(Manifold, shrunkSolid(die, cp.tCavity, cp.rCavity), detail)).asOriginal());
      cavityId = cavity.originalID();
      result = keep(result.subtract(cavity));
      const coreSolid = keep(solidFrom(Manifold, shrunkSolid(die, cp.t, cp.rCore), detail));
      const cm = coreSolid.getMesh();
      core = {
        positions: cm.vertProperties.slice(), indices: cm.triVerts.slice(),
        volume: coreSolid.volume(), triangles: coreSolid.numTri(), status: coreSolid.status(),
        t: cp.t, clearance: cp.clearance,
      };
    }

    // Which triangles came from labels (for preview colouring), read from
    // manifold's provenance runs.
    const raw = result.getMesh();
    const rawLabel = new Uint8Array(raw.triVerts.length / 3);
    if (raw.runIndex && raw.runOriginalID) {
      for (let r = 0; r < raw.runOriginalID.length; r++) {
        if (raw.runOriginalID[r] === bodyId || raw.runOriginalID[r] === cavityId) continue;
        rawLabel.fill(1, raw.runIndex[r] / 3, raw.runIndex[r + 1] / 3);
      }
    }
    // Collapse zero-area triangles and redundant collinear vertices left at
    // coplanar junctions. Provenance boundaries block simplification, so do
    // it on a provenance-free copy. 10 nm is far below any printer's
    // resolution, and manifold guarantees the result stays watertight.
    const plain = keep(new Manifold(new wasm.Mesh({ numProp: 3, vertProperties: raw.vertProperties, triVerts: raw.triVerts })));
    result = keep(plain.simplify(1e-5));
    const mesh = result.getMesh();
    const triLabel = transferLabels(raw, rawLabel, mesh);
    const stats = {
      hollow: !!core, // a cavity adds a second (inner) surface
      status: result.status(),
      genus: result.genus(),
      triangles: result.numTri(),
      vertices: result.numVert(),
      volume: result.volume(),
      surfaceArea: result.surfaceArea(),
    };
    return {
      positions: mesh.vertProperties.slice(), // numProp is 3: plain xyz
      indices: mesh.triVerts.slice(),
      triLabel,
      core,
      stats,
      plan,
    };
  } finally {
    for (const m of trash) { try { m.delete(); } catch { /* already freed */ } }
  }
}
