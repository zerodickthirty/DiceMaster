# DiceMaster

A browser app for designing 3D-printable dice (d4, d6, d8, d10, d00, d12, d20) with precise
control over character placement and guaranteed-clean meshes.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/ (host anywhere, e.g. itch.io HTML upload)
npm test         # layout + mesh-quality tests
```

## Character placement

Every face gets an **allowed area**: the flat part of the face (after edge rounding), inset by the
**edge margin**. Labels are fitted using the convex hull of their real glyph outlines, not font
metrics, so nothing ever crosses the margin. The preview shows the allowed area in blue and each
label's bounds in red.

| Placement | Behaviour |
|-----------|-----------|
| **Center** | The label's ink box is centered on the face centroid (optionally nudged with X/Y offset). |
| **Fit box** | The label is centered in the largest box of its proportions that fits inside the allowed area. On triangles and kites, this lets a wide "20" sit where the face is widest. |
| **Justify** | The label slides toward a chosen direction (8-way compass) until it touches the margin. *Snap to nearest corner* aims at the actual face corner; *Point toward* rotates the label to face it. |

Size options:

- **Fixed height:** cap height in mm, so "1" and "20" are the same height. The label shrinks only if it would cross the margin, and you get a warning when that happens.
- **Fit to space:** the largest size that fits, times a fill factor.
- **Same size on all faces:** one height for the whole die, the largest that fits every face.

**Per-face placement:** click a face on the die or in the face chips. The face editor shows the
full placement controls (mode, justification direction, size, margin, rotation). Only the
settings you change are stored for that face, so later global changes still apply to everything
else. "Use global" clears that face's overrides.

d4 dice support "numbers at corners" (vertex numbering). Each corner label is confined to its own
corner cell, so labels can't collide.

## Spacing

- Letter spacing is added between glyph advances, after kerning, and measured in cap heights. It scales with the characters.
- Font kerning pairs are applied (toggleable).
- Centering uses the visible ink, or the cap-height box if you want consistent baselines.
- 6/9-style markers (underline or dot) are added automatically to any label that reads as another label when upside down. They are excluded from centering, so the digit itself stays centered.

## Images on faces

Import an SVG, PNG, JPG, or WebP in the **Images** section. The image is rasterized and traced
into vector outlines:

- Marching squares with sub-pixel interpolation, so edges are smooth, not pixel staircases.
- Optional smoothing (blur before tracing), Douglas–Peucker simplification, and speck removal.
- Source: automatic (alpha if the image has transparency, otherwise dark areas), dark areas, light areas, or alpha.

Put an image on any face from the face editor (Content → Image). It's placed and sized exactly
like characters: "height" is the image height in mm, and all placement modes and margins apply.

## Edges and walls

- **Edges:** Sharp, or Rounded with a typed-in radius. The radius is a true fillet; faces stay flat and in place. Radii that would leave almost no flat face are limited, with a warning.
- **Draft angle:** tapers engraving walls (narrower at the floor) or emboss walls (narrower at the top). The outline where it meets the face surface stays exactly as laid out, with sharp corners kept sharp (mitered). If a stroke is too thin to reach full depth at the chosen angle, you get a warning naming the affected labels.

  The drafted solid is the exact Minkowski sum of the narrow outline with a cone. It's built from convex pieces (one hull per outline edge) because manifold's generic Minkowski sum takes seconds per glyph.

## Mesh quality

- All solid modelling uses [manifold-3d](https://github.com/elalish/manifold). Its booleans always produce watertight, 2-manifold output. The status bar reports manifold status and genus for every build.
- Glyph curves are flattened adaptively to a chord-error tolerance in mm (default 0.005 mm), instead of using a fixed number of segments per curve.
- Edge rounding is a true constant-radius fillet: a hull of spheres placed at the shrunk vertices. The sample directions are built from the face normals, so faces stay exactly flat and in place, and edges are clean cylinders.
- After the booleans, zero-volume sliver components are dropped, and zero-area triangles are collapsed at a 10 nm tolerance.
- 3MF export keeps shared vertices, so the file itself stays watertight. Binary STL is also available.

The tests check that every edge is shared by exactly two oppositely-wound triangles, that no
triangles are degenerate, and that labels stay inside the margin. They cover every die, both
engrave and emboss, and all placement modes.

## Layout

```
src/core/layout.js  2D geometry: insets, half-plane feasibility, fit & placement (pure)
src/core/text.js    font shaping, kerning/tracking, adaptive flattening, 6/9 markers
src/core/dice.js    polyhedra, face frames, label numbering
src/core/draft.js   exact drafted (tapered) extrusions
src/core/trace.js   raster → vector tracing (marching squares, simplification)
src/images.js       image decoding / coverage / preview (browser side)
src/core/build.js   planning + manifold CSG
src/worker.js       runs builds off the main thread
src/viewer.js       three.js preview
src/main.js         UI
```
