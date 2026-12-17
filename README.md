# DiceMaster

A browser app for designing 3D-printable dice (D4 in four styles, D6, D8, D10, D%, D12, D20, D20 Spindown, D100) with precise
control over character placement and guaranteed-clean meshes.

**Use it online (works on phones):** https://zerodickthirty.github.io/DiceMaster/
On a phone, use your browser's "Add to Home Screen" to open it full screen like an app.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/ (host anywhere, e.g. itch.io HTML upload)
npm test         # layout + mesh-quality tests
npm run deploy   # build and publish to GitHub Pages (gh-pages branch)
```

![DiceMaster app](docs/images/app.png)

## Features

### Finding your way around
- **Three pages:** **Design** (the settings and the 3D view), **Graphics** (drawings and pictures on the faces) and **Balance** (the whole set's balance report).
- **Three tabs on the Design page:** **Dice** (the dice in the set, die type and size, edges, style presets, blank cores), **Numbers** (font and text, placement and scaling, faces, glyphs, images) and **Surface** (engraving, the balance option, face border, and a summary of the die's graphics with a link to the Graphics page).
- **Project ▾** (next to the project name) holds Save to File, Open File…, Copy Share Link, New Project and the Browser Storage readout.
- **⚙ Preferences** (next to the title) holds how the preview looks: die and number colors, Painted or Unpainted finish, margins, banana for scale, and turning to a selected face. None of these change the dice or are undo steps.
- **Search settings** finds any setting across all tabs by its name or its help text.
- **Editing strip:** always visible under the tabs, it shows which die you're on and whether changes go to the Whole Set or Only that die. A dot on a tab means this die has its own values there.
- **Advanced** folds away settings most people never touch (kerning, rotation and offsets, mesh quality, wireframe).
- **?** next to a setting or section shows its help: hover on a computer, tap on a phone.
- **Export ▾** holds every download: this die, the whole set, blank cores and a picture (the balance report's PDF is saved from the Balance page). Its **Options** group sets the picture's size, background and shape, and the curve tolerance and edge detail of exported files.
- Clicking a face opens its editor beside the 3D view (a sheet along the bottom on phones). **Done** or Esc closes it.
- **3D | Unfolded** at the top of the Design view switches between the 3D die and the active die laid flat, with the numbers exactly as they're cut. On the flat view, click a face to edit it and drag a selected face's number to move it. The choice is remembered; **Whole Set** view always shows 3D.
- **Look:** a drafting-sheet style (paper, navy ink, one vermilion accent, the 3D view on graph paper), with a dark version that follows your system setting. The note under the title gives the Design view's scale, like a drawing's title block: how big the die looks on screen against its real size (for example *scale ≈ 4:1*). It changes as you zoom and is approximate, since it assumes a standard 96-pixels-per-inch screen. The interface uses Century Gothic where it's installed (it comes with Microsoft Office and many Windows PCs); elsewhere it uses URW Gothic or the bundled Didact Gothic, a close free match (SIL Open Font License, `src/fonts/`).

### Picture relief
Cut a photo or picture into chosen faces with varying depth, like a lithophane: dark areas are cut deepest and white stays at the surface, so paint, ink or side light brings the picture out.
- On the **Graphics** page (formerly Draw), switch to **Pictures**, add a picture, and click faces (in the strip, or in the Unfolded view) to choose which show it. The face editor's **Add a Picture to This Face…** and the Surface tab's **Graphics** summary jump straight there. Each face can have its own picture, or use **Use on Every Numbered Face**. Picture changes go on the die straight away (no Apply needed).
- **Number:** *Number on top* fills the face around the number, leaving a small uncut gap so the number stays readable; *Picture only* shows the picture instead of the number.
- Per face: depth, contrast, **invert** (light parts deeper, for a backlit lithophane in translucent resin), **Fill face** or **Whole picture**, turn, zoom, space around the number and distance from the edge.
- **Picture detail** sets the spacing of height samples (0.2 mm by default). Fine detail on many faces can take several seconds to build: once a die's last build took more than about 1.5 s, changes first show a quick version with coarser picture detail, then the full one, and the status line says roughly how long it will take. Pictures are always cut in, even on embossed dice, and are kept clear of sharp edges like everything else. Only the faces next to a deep picture are affected.
- Pictures on only some faces remove material from those faces, so the die may roll slightly unevenly; you're warned when that's the case.

![The Graphics page in Pictures mode: a picture on a D6 face around its number](docs/images/picture-relief.png)

#### Projected picture (across faces)
One picture can be spread over several faces so it lines up when the die is seen from one angle, for example a face looking out from the corner of a D6.
- In **Pictures**, switch to **Across Faces** and choose a picture. It starts on the selected face and the faces around it; click faces (in the strip, the face view or the Unfolded view) to add or remove them.
- The picture is cast straight along the viewing direction, so each flat face gets the stretched part that lines up from that angle. The direction starts square-on to the middle of the chosen faces; **Aim left/right** and **Aim up/down** swing it.
- **Look Straight At** pins the direction square to one of the chosen faces: that face faces you head-on, the picture sits on it undistorted and upright the way its number reads, and it carries on over the other chosen faces from there. While a face is pinned the aim sliders are hidden and dragging in the preview slides the picture; choose *Middle of the Faces* to aim freely again.
- **Seen from the viewing angle** shows the die from that direction with the picture in place. Drag the die there to turn it under the picture (left/right turns about the upright axis, up/down tips it), which changes where the picture lands; switch **Drag to** to *Move Picture* to slide the picture instead. Turn, zoom, depth, contrast, soften, invert, numbers on top or picture only, and distance from edge work as for single-face pictures.
- **See It on the Die** turns the 3D view to the viewing angle. In the 3D view, picture cuts are shaded by depth, so you can check the picture before printing.
- A chosen face that's turned away from the viewing angle is outlined in red and left uncut (you're warned). A face with its own picture keeps that picture. Each die in the set has its own projected picture.
- Each face still stops short of its edges (more on sharp edges), so there's a thin uncut line along the folds; the picture lines up across it.

![Across Faces: the picture as seen from the viewing angle, and how it's stretched over each face in the Unfolded view](docs/images/projected-picture.png)

#### Copy to other dice
Both modes of the Graphics page have **Copy to Other Dice**: tick dice in the set (or **All**) and copy this die's drawing or pictures to them, replacing theirs.
- **Drawing:** the repeated drawing is measured in face sizes, so it fits any die. Per-face turns, blank faces and single-face strokes only go to dice of the same shape.
- **Pictures:** to the same shape, face for face; to other shapes, onto the face with the same number (you're told about any that have no match, e.g. a D6's 4 on a D%). A projected picture only goes to the same shape.
- Undo reverses a copy in one step.

### Draw on the faces
The **Graphics** page (switch at the top of the panel), in **Drawing** mode, shows one face of the die, flat. Draw on it with the pen, lines, shapes or text (or rub out with the eraser), and the drawing appears on every numbered face. The strip below shows each face's copy:

![The Graphics page: one face of a D20 with a drawing, and a strip of every face below](docs/images/draw-page.png)

- **Turn** a face's copy by one side of the face (or any angle), **mirror** it, or **leave the face blank**. **Use This on Every Face** copies one face's turn and mirror to all.
- **Tools:** *Pen*, *Line*, *Shape* (rectangle, ellipse, polygon or star, outlined or filled; hold Shift for squares, circles and 15° steps), *Text* (type it in the panel, click to place; it uses the die's font, sized by capital height), *Eraser* and *Select*.
- **Select** picks a stroke, shape or text: drag to move it, turn it in 15° steps, make it bigger or smaller, duplicate it, or press Delete.
- **Symmetry** copies what you draw as you draw it, about the face center: *Mirror* (left/right), *Rotate* (evenly turned copies, starting at the face's number of sides) or *Both*.
- **Snap** pulls points onto the face center, its corners and the middles of its edges.
- **Pen pressure:** with a stylus (Apple Pencil, drawing tablet), pressing harder draws wider, up to twice the set width.
- **Templates:** ring, double ring, face outline, corner dots, corner stars, sunburst, vine and a rune ring, fitted to the face's shape. They're ordinary strokes afterwards, so you can move or delete parts with Select. **Undo Stroke** removes a whole template, text or symmetric set at once.

![A D20 with a vine template, rotated stars and text, applied](docs/images/drawing-tools.png)

- **Strokes go on: Only where I draw** engraves a stroke just where you put it instead of copying it. In the Unfolded view these strokes can carry on across edges onto neighboring faces, like a vine wrapping round the die. They work alongside the copied drawing, aren't affected by a face's turn or mirror, and still go on faces left blank.
- **3D view:** the box at the top right (toggle it with **3D**) shows the die in 3D with your drawing on its faces as you draw, before you Apply. Drag to turn it; ⟲ turns back to the selected face.

![Drawing tools and the live 3D view on the Graphics page](docs/images/draw-3d.png)

- **Unfolded** (top left of the drawing) lays the whole die out flat, so you can see how the copies sit next to each other. Draw on any face there and every face updates; the face you draw on becomes the selected one.
- **Drawing depth** (under *On the die*) cuts the drawing deeper or shallower than the numbers, or leave **Same depth as the numbers** ticked. On sharp edges, deeper cuts keep the drawing and the numbers on neighboring faces a little further from the edge, so the numbers can get slightly smaller.

![The unfolded view: every face of a D20 laid out flat with the drawing on each](docs/images/draw-net.png)
- The drawing stops a set distance from the numbers (0.4 mm unless you change it) and from the edges. Inside a face border, or near steep sharp edges, it is trimmed further in.
- Nothing changes on the die until you press **Apply to Die**. The die is then engraved (or embossed) with the drawing, using the same depth and style as the numbers. The drawing stays editable on the Graphics page, and the Surface tab's **Graphics** summary lists what's on the die with a link back to it. Each die in a set has its own drawing.

### Every common die
D4, D6, D8, D10, D% (percentile 00–90), D12 and D20, plus:

- **D20 Spindown:** life-counter numbering. Consecutive numbers sit on neighboring faces, 1 sits next to 20, and 20 is on top.
- **D100:** a 45 mm ball of 100 flat faces, all touching one inscribed sphere, so edge rounding and layout work exactly as on the other dice. No perfectly fair 100-faced polyhedron exists; face areas here are within about ±6% of each other. Numbers that read as another number upside down (6/9, 16/91, 66/99…) get markers automatically.

- Size each die by edge length or across-faces distance.
- Opposite faces sum correctly.
- Engraving never weakens an edge: on steep sharp edges (a D4 or D3), numbers and borders keep far enough in that cuts on neighboring faces can't meet inside the edge (at least 0.2 mm of material stays between them).
- The D8 and D10 (and D%, D14, D16) heights, tip to tip, are adjustable. A taller D8 keeps all eight faces identical, so it stays fair.
- Shape lengths (heights, coin thickness, crystal length and tip) are entered in millimeters (or inches). They keep their proportions when you change the die's Size.
- Hovering **Size** or one of these lengths shows a drawing of the die with a dimension line for exactly what it measures (distance across faces, edge length, diameter, tip-to-tip height and so on), updating as you drag.
- D4 variants:
  - **Numbers at corners** (read the top).
  - **Numbers at edges** (read the bottom: every visible face shows the roll along its bottom edge).
  - **One number per face.**
  - **D4 Crystal:** a long square "pencil" with four numbered faces and pointed ends, with adjustable length and tip height.

![All dice types](docs/images/dice-lineup.png)

More shapes:

- **D2:** a coin, with adjustable thickness.
- **D3:** a triangular barrel with pointed ends.
- **Barrel:** any number of sides from 3 to 20. Numbers read along the length.
- **D7:** a pentagonal prism, with adjustable height.
- **D14 and D16:** trapezohedra, like a longer D10.
- **D24:** a tetrakis hexahedron (24 identical triangles).
- **D30:** a rhombic triacontahedron (30 identical rhombi).

![D2, D3, Barrel, D7, D14, D16, D24 and D30](docs/images/more-shapes.png)

### Whole dice sets, glyphs in one place, and project files
A project is a **set** of dice. Each die keeps its own type, size and face edits, while font,
placement, edges, depth, draft, glyphs and images are shared. Switch to **Whole set** to see every
die side by side, and click any die to edit it. Use **Match character height across the set** to
give every die the same height: the largest that fits all of them (for dice set to a fixed
height with **Same size on all faces**; Fit to space always fills each face).

The **Glyphs** table lists every value used anywhere in the set (0–20, plus 00%–90% for the
percentile die). In one place you can:
- replace a value's text, or use an imported image instead,
- set its 6/9 marker,
- scale its size relative to the others.

A change applies on every die where that value appears, and a single face's own edits still take
priority.

**Project › Save to File** downloads a `.dicemaster.json` file with all dice, face edits, glyphs, images and any
custom font embedded. **Open File…** restores it anywhere. Export one die as 3MF or STL, or the whole set
as a 3MF print plate (one part per die, laid out flat) or a ZIP of STLs.

![Whole set view and glyph table](docs/images/set-and-glyphs.png)

### Blank cores
Turn on **Blank Cores** to make, for every die, a blank die of the same shape, shrunk to sit
inside the numbers. The numbered dice themselves stay solid.

- The core keeps a set **offset from the backs of the numbers**: the engraving floors, or the surface under embossed numbers.
- The core's edges follow the die's rounding exactly, with the radius reduced by the inset.
- **X-ray preview** shows the core inside a see-through die.
- Cores export separately, from the Blank Cores group in the **Export ▾** menu: this die's core as 3MF, STL or STEP, or all cores as a 3MF plate, a ZIP of STLs, or one STEP. The other exports contain only the numbered dice.

![Blank core inside a D20](docs/images/blank-core.png)

### Precise character placement
Every face has an allowed area: the flat face inset by an edge margin you choose. Labels are
fitted to the real outlines of the characters, not font metrics, so they never cross that margin.

- **Center:** the label is centered on the face.
- **Fit box:** the label is centered in the largest box that fits.
- **Justify:** the label slides toward any of 8 directions, or snaps to a face corner and can rotate to point at it.

The preview can outline the allowed area (blue) and each label's bounds (red).

![Placement modes](docs/images/placement-modes.png)

### Consistent character sizing
Size by character height in mm, so "1" and "20" are the same height. Or choose **Fit to space**:
every number grows to the largest size that fits inside the edge margin on its own face, so single
digits come out bigger than double digits. Fixed heights only shrink when they'd cross the margin
(on every face, with **Same size on all faces**), and you're told when that happens.

![Uniform vs per-face sizing](docs/images/uniform-sizing.png)

### Spacing control
- Letter spacing that scales with character size.
- Font kerning.
- Centering on the visible ink or on the cap height.
- Stroke-weight adjustment.
- **Upright marker** (Numbers › Font & Text, for the whole set): an underline or a dot showing which way is up, on just the 6/9-style numbers or on **Every Number**. The dot has the shape of the font's own period (round in one font, square in another) and is sized from the numbers' stroke weight, so it looks right even in fonts with a tiny period; **Dot Size** sets it (1.25× the stroke width by default). The underline takes the font's underline thickness.
- Five bundled fonts, plus your own:
  - **Upload or drag in a font file** (.ttf, .otf, .woff, or a .ttc/.otc collection, where you pick the face). Works in every browser, including Firefox. Uploaded fonts are **remembered in the browser**, so they stay in the font list on later visits. You can remove them under "fonts saved in this browser".
  - **Fonts installed on your computer** can be listed directly in Chrome and Edge on desktop, after you grant permission. Firefox and Safari don't offer this browser feature for privacy reasons, so use upload there.
- Drag and drop works anywhere in the app: fonts, images (become face graphics), and `.dicemaster.json` projects.

### Per-face justification and overrides
Click any face to change its text, or give it its own placement, direction, size and rotation.
Only the settings you change are stored, so global edits still apply everywhere else.

![Per-face editor](docs/images/per-face.png)

### Images as face graphics
Import an SVG, PNG, JPG or WebP. It's traced into smooth vector outlines with sub-pixel accuracy,
and you can adjust the threshold, smoothing, simplification and speck removal with a live preview.
Put the image on any face; it's placed and sized like characters.

![Image on a face](docs/images/image-graphic.png)

### Draft angle
Engraved walls can taper toward the floor, and embossed walls toward the top. The outline on the
face surface stays exactly as laid out. You're warned when a stroke is too thin for the chosen
angle. The cross-sections below are real slices of exported meshes.

![Draft angle cross-sections](docs/images/draft-profiles.png)

### Edges, engraving and embossing
Sharp edges, or rounded edges with a true constant-radius fillet you type in. Engrave or emboss,
with adjustable depth or height.

![Edges and emboss](docs/images/edges-emboss.png)

**Bumpers** (with sharp edges, in the Edges section) are for printing a master you'll sand and mold.
They add a thin rounded bead along every edge, standing **Bumper Height** (0.4 mm by default) out from
the faces, with a small cap where beads meet at a corner. Put your slicer supports on the bumpers,
then sand the faces flat. The bumpers take the support marks and the resin rounding, and the edges
come out crisp. Numbers that reach an edge are cut cleanly through the bead. The normal exports
include the bumpers. Bumpers can be switched on for the whole set or for one die, but the height is
one setting for the whole set, so every die sands down by the same amount.
To see the dice as they will look after sanding, turn off **Show bumpers** in ⚙ Preferences. The
preview then leaves the bumpers out, but every export (STL, 3MF, STEP and the whole-set exports)
still includes them. This is one setting for the whole set.

### Engraving styles, borders and chamfers
- **Solid:** the usual engraving, with a flat floor (or a flat top when embossed).
- **V-groove:** the walls slope at an angle you choose until they meet, like a chisel or V-bit. Wide strokes go deeper and thin strokes stay shallow, capped at the depth.
- **Outline:** only a band around the edge of each character, with the width you set.
- **Face borders:** a single or double ring around every numbered face, engraved or embossed like the numbers. Numbers keep clear of the border automatically.
- **Chamfered edges:** a flat bevel along every edge, as an alternative to sharp or rounded edges.

![V-groove engraving](docs/images/vgroove.png)
![Double border on chamfered edges](docs/images/border-chamfer.png)
![Outline numbers](docs/images/outline.png)

### Style presets
Apply a complete look (font, engraving, edges and placement) in one click. Six presets are built in
(Classic, Sharp & Clean, Chiseled, Raised, Framed, Sci-Fi Outline). **Save Current Look** stores your own preset. Saved presets are kept in the browser for every project and are also included in project files. Presets apply to the whole set or to one die, and never change die shapes, sizes or numbers.

![Style presets](docs/images/presets.png)

### Per-die settings
In the editing strip under the tabs, switch from **Whole Set** to **Only D20** (or whichever die is selected) to give one die its own font, engraving,
depth, draft, edges or placement. Fields with their own value are marked, and **Reset to Set** clears them.

![Per-die overrides](docs/images/per-die-overrides.png)

### Look at a face, drag numbers
Selecting a face turns the view to look straight at it, with the numbers upright. Drag a number on the
die to move it, or nudge it with the arrow keys (Shift for bigger steps). It always stays inside the margin.
**Reset Position** puts it back.

![Looking at a face](docs/images/look-at-face.png)
![Dragging a number](docs/images/drag-numbers.png)

### Balance check
The **Balance** check measures each finished die's center of mass against the same die without
numbers. It reports the offset in µm, rates it, and names the heavy face. **Even out engraving
volume** cuts faces with more ink (like "20") a little shallower and faces with less (like "1") a little deeper, so every face removes about the same volume. On a D20 this typically takes the offset from about 24 µm to 3 µm.

![Balance report](docs/images/balance.png)

The report itself is on the **Balance** page (the third tab, next to Design and Graphics), which builds
and shows the whole set at once. The sidebar lists every die with its rating and its most and least likely
numbers; click a name to jump to its card. Each card gives the center-of-mass offset, the heavy face, and a
bar for every number showing how much more or less often it comes up than on a fair die. All the bars share
one scale, so the dice can be compared at a glance; sort them **Most Likely First** or in **Face Order**.
**Even out engraving volume** can be switched on for the whole set from the same page.

The estimate uses the usual model for weighted dice: the die settles on a face in proportion to how much of
the view from its center of mass that face fills, and the number read is the face on top (or, on a D4, the
face that is down). Unnumbered faces such as crystal tips count as rerolls.

![Balance page](docs/images/balance-page.png)

**Compare with** (top right of the Balance page) builds any earlier step from History alongside the current
design: each card adds the earlier rating and offset ("before: 44 µm (0.22%) → now 86% closer to center"),
the sidebar shows "0.22% → 0.03%", and each number's bar gets a tick where it was before.

**Simulated Rolls** rolls every die 1,000 to 1,000,000 times from its estimated odds and shows each number's
count against a fair die's average. A note under each die says how much luck alone moves the counts at that
many rolls, whether the lean would show, and roughly how many rolls it would take to notice it. **Roll Again**
draws a fresh set of rolls.

**Export PDF** (top of the Balance page) saves the report as a printable PDF, on Letter paper when lengths are
shown in inches and A4 when in millimeters: a summary table of the set, then each die with its center-of-mass numbers and a bar for every number
(with the earlier version's ticks when comparing, or the simulated counts when Simulated Rolls is showing).

![Comparing with an earlier version](docs/images/balance-compare.png)

### Millimeters or inches
The **mm | in** switch next to the title shows every length in millimeters or inches: the controls, the
status line, warnings, help text and the Balance page (center-of-mass offsets go to 0.0001 in). Type
inches and the die is built to match (1 in = 25.4 mm exactly). The choice is remembered in this browser
and isn't an undo step. Files are always saved in millimeters, which is what slicers expect for STL and 3MF.

### Works offline
After one visit, DiceMaster keeps every file it needs (the app, fonts, the geometry engine) in the browser,
so it opens and builds dice with no connection. Installing it to the home screen or as an app (from the
browser's menu) works the same way. When a new version is published, it downloads in the background and a
message asks you to reload.

### Undo, share links and pictures
- **Undo / redo:** ↶ ↷ buttons, or Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z. Hover them to see what they'll undo or redo.
- **History:** the ☰ button lists every change by name (for example *Depth: 0.6 → 1.2* or *D6 #1: Face 6 text*); click one to jump straight back to it. Steps after it stay in the list (grayed) until you make a new change, so you can jump forward again.
- **Share:** Project › Copy Share Link copies a link that opens the whole set. It's compressed into the part of the address after `#`, so nothing is uploaded. Fonts you uploaded or installed aren't included in the link, and pictures go in at a lower resolution (128 px) to keep links short; save a project file to keep them sharp.
- **Browser storage:** Project › Browser Storage shows how much of the browser's space (about 5 MB) your work uses, and removes pictures and images no die uses.
- **Finish:** ⚙ Preferences › Finish shows the die *Painted* (cuts filled with the number color and the surface wiped clean; picture cuts shaded by depth, as paint pools deepest in the darkest parts) or *Unpainted* (plain resin, to judge how the cuts read from shadow alone). It applies to PNG pictures too.
- **Color wheel:** the die, number and core colors open a color wheel with a brightness slider, a hex box, common dice colors and a link to your system's own picker.
- **Banana for scale:** tick it under ⚙ Preferences to lay an 18 cm banana under the dice in the Whole Set view (and in pictures of the set).
- **Picture (PNG):** saves the die, or the whole set, without margins or selection marks. Under Export › Options you choose 1200, 2400 or 4000 px; a transparent, preview-colored or white background; and the preview's shape, cropped to the dice, or square. Square pictures of a set arrange the dice in a grid.

![Picture export](docs/images/picture-export.png)

### Print-ready meshes
- Every build is checked to be watertight and manifold, and the result is shown in the status bar.
- Curves are smoothed to an accuracy you set in mm.
- Degenerate triangles are cleaned up.
- Exports to 3MF (shared vertices), binary STL, or **STEP** for CAD (one die, or the whole set as separate solid bodies).

#### About STEP export
STEP files open as closed solid bodies in Fusion 360, SolidWorks, Onshape, FreeCAD and other CAD
tools. DiceMaster builds dice as precise triangle meshes, so the STEP export merges every flat region
into a single CAD face: die faces with the numbers as holes, engraving floors, and straight walls.
Curved areas (rounded edges, glyph curves) stay as small flat facets rather than true curved
surfaces. Files are larger than STL (a d20 is about 5 MB). `npm run test:step` checks the exports
with the OpenCascade CAD kernel (needs `pip install gmsh`): each die must import as a closed solid
whose volume matches the mesh.

## Details

### Character placement

Every face gets an **allowed area**: the flat part of the face (after edge rounding), inset by the
**edge margin**. Labels are fitted using the convex hull of their real glyph outlines, not font
metrics, so nothing ever crosses the margin. The preview shows the allowed area in blue and each
label's bounds in red.

| Placement | Behavior |
|-----------|-----------|
| **Center** | The label's ink box is centered on the face centroid (optionally nudged with X/Y offset). |
| **Fit box** | The label is centered in the largest box of its proportions that fits inside the allowed area. On triangles and kites, this lets a wide "20" sit where the face is widest. |
| **Justify** | The label slides toward a chosen direction (8-way compass) until it touches the margin. *Snap to nearest corner* aims at the actual face corner; *Point toward* rotates the label to face it. |

Size options:

- **Fixed height:** cap height in mm, so "1" and "20" are the same height. The label shrinks only if it would cross the margin, and you get a warning when that happens.
- **Fit to space:** the largest size that fits, times a fill factor.
- **Same size on all faces** (Fixed height): if the height has to shrink on any face to stay inside the margin, every face shrinks to match.

**Per-face placement:** click a face on the die or in the face chips. The face editor shows the
full placement controls (mode, justification direction, size, margin, rotation). Only the
settings you change are stored for that face, so later global changes still apply to everything
else. "Use global" clears that face's overrides.

d4 dice support "numbers at corners" (vertex numbering). Each corner label is confined to its own
corner cell, so labels can't collide.

### Spacing

- Letter spacing is added between glyph advances, after kerning, and measured in cap heights. It scales with the characters.
- Font kerning pairs are applied (toggleable).
- Centering uses the visible ink, or the cap-height box if you want consistent baselines.
- Upright markers (underline or dot) go on any label that reads as another label when upside down, or on every label with **Every Number** (faces carrying several numbers, like D4 corners, stay unmarked). The dot is the font's period glyph, scaled to Dot Size × the stroke width of the font's "1" and set on the baseline; fonts without a usable period get a round dot. When there's room, the mark never moves the number: it's sized and placed as if it had none. Only when the mark wouldn't fit inside the margin (a number filling its face) does the number slide the shortest way that makes room, shrinking only if that isn't enough.

### Images on faces

Import an SVG, PNG, JPG, or WebP in the **Images** section. The image is rasterized and traced
into vector outlines:

- Marching squares with sub-pixel interpolation, so edges are smooth, not pixel staircases.
- Optional smoothing (blur before tracing), Douglas–Peucker simplification, and speck removal.
- Source: automatic (alpha if the image has transparency, otherwise dark areas), dark areas, light areas, or alpha.

Put an image on any face from the face editor (Content → Image). It's placed and sized exactly
like characters: "height" is the image height in mm, and all placement modes and margins apply.

### Edges and walls

- **Edges:** Sharp, or Rounded with a typed-in radius. The radius is a true fillet; faces stay flat and in place. Radii that would leave almost no flat face are limited, with a warning.
- **Draft angle:** tapers engraving walls (narrower at the floor) or emboss walls (narrower at the top). The outline where it meets the face surface stays exactly as laid out, with sharp corners kept sharp (mitered). If a stroke is too thin to reach full depth at the chosen angle, you get a warning naming the affected labels.

  The drafted solid is the exact Minkowski sum of the narrow outline with a cone. It's built from convex pieces (one hull per outline edge) because manifold's generic Minkowski sum takes seconds per glyph.

### Mesh quality

- All solid modeling uses [manifold-3d](https://github.com/elalish/manifold). Its booleans always produce watertight, 2-manifold output. The status bar reports manifold status and genus for every build.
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
src/step.js         STEP (AP214) export: planar-face merging into B-rep solids
src/images.js       image decoding / coverage / preview (browser side)
src/localfonts.js   installed fonts (Local Font Access API, .ttc extraction)
src/core/build.js   planning + manifold CSG
src/worker.js       runs builds off the main thread
src/viewer.js       three.js preview
src/main.js         UI
```
