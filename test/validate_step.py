"""Validate DiceMaster STEP exports with OpenCascade (via gmsh).

Usage: python3 test/validate_step.py <folder written by test/step-export.mjs>

Each file must import as the expected number of closed solids whose CAD
volume matches the mesh volume. Requires: pip install gmsh
"""
import json
import sys

import gmsh

folder = sys.argv[1]
manifest = json.load(open(f"{folder}/manifest.json"))
gmsh.initialize()
gmsh.option.setNumber("General.Terminal", 0)
failed = 0
for m in manifest:
    gmsh.clear()
    gmsh.model.add(m["file"])
    gmsh.option.setNumber("Geometry.OCCFixDegenerated", 0)
    gmsh.option.setNumber("Geometry.OCCFixSmallEdges", 0)
    gmsh.option.setNumber("Geometry.OCCFixSmallFaces", 0)
    gmsh.option.setNumber("Geometry.OCCSewFaces", 0)
    gmsh.option.setNumber("Geometry.OCCMakeSolids", 0)
    ents = gmsh.model.occ.importShapes(f"{folder}/{m['file']}")
    gmsh.model.occ.synchronize()
    vols = gmsh.model.getEntities(3)
    total = sum(gmsh.model.occ.getMass(3, tag) for _, tag in vols)
    err = abs(total - m["volume"]) / m["volume"]
    ok = len(vols) == m["solids"] and err < 1e-4
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {m['file']:<26} solids {len(vols)}/{m['solids']}  "
          f"CAD volume {total:10.3f}  mesh {m['volume']:10.3f}  diff {err:.1e}")
gmsh.finalize()
sys.exit(1 if failed else 0)
