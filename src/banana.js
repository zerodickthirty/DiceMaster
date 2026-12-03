import * as THREE from 'three';

/**
 * A banana for scale, in millimetres: about 18 cm along its centre, 3.6 cm
 * thick, lying in the XZ plane (curving up at both ends) so it reads from the
 * front like the set view's rows of dice. Built procedurally: a swept,
 * slightly five-ridged tube with a short stem and a dark tip.
 */
export const BANANA_LENGTH_MM = 180;

export function bananaGeometry() {
  const bodyLen = 160, stemLen = 22, R = 18, stemR = 4.2;
  const arc = 1.25; // radians of bend over the body
  const Rc = bodyLen / arc;
  const ALONG = 120, AROUND = 48;
  const total = bodyLen + stemLen;

  // Centreline: an arc for the body, carrying on straight along the last
  // tangent for the stem.
  const centre = (s) => {
    if (s <= bodyLen) {
      const phi = (s / bodyLen - 0.5) * arc;
      return { p: new THREE.Vector3(Rc * Math.sin(phi), 0, Rc * (1 - Math.cos(phi))), t: new THREE.Vector3(Math.cos(phi), 0, Math.sin(phi)) };
    }
    const end = centre(bodyLen);
    return { p: end.p.clone().addScaledVector(end.t, s - bodyLen), t: end.t };
  };
  // Radius along the length: blunt rounded tip, fat middle, a neck into the stem.
  const radius = (s) => {
    if (s >= total) return 0;
    if (s > bodyLen) return s > total - 1.2 ? stemR * 0.85 : stemR;
    const u = s / bodyLen;
    const tip = Math.sqrt(Math.max(0, Math.min(1, u / 0.08) * (2 - Math.min(1, u / 0.08)))); // round cap
    const body = Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.92 + 0.04)), 0.55);
    const neck = u > 0.78 ? stemR + (R * body - stemR) * Math.pow(1 - (u - 0.78) / 0.22, 1.6) : R * body;
    return Math.max(u > 0.5 ? stemR : 0, Math.min(R * body, neck)) * (u < 0.08 ? tip : 1);
  };

  const yellow = new THREE.Color('#f2cf3a'), green = new THREE.Color('#9fae3a'), brown = new THREE.Color('#4a3519'), ridge = new THREE.Color('#d8ac28');
  const pos = [], col = [], idx = [];
  const tmp = new THREE.Color();
  const B = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= ALONG; i++) {
    const s = total * (i / ALONG);
    const { p, t } = centre(s);
    const N = new THREE.Vector3().crossVectors(B, t).normalize();
    const r = radius(s);
    const u = s / bodyLen;
    for (let j = 0; j <= AROUND; j++) {
      const th = (j / AROUND) * Math.PI * 2;
      const ribs = 1 + 0.07 * Math.cos(5 * th) - 0.02 * Math.cos(10 * th); // five soft ridges
      const rr = r * (s > bodyLen ? 1 : ribs);
      pos.push(p.x + rr * (Math.cos(th) * N.x), p.y + rr * Math.sin(th), p.z + rr * (Math.cos(th) * N.z));
      if (u < 0.035) tmp.copy(brown);
      else if (s > bodyLen) tmp.copy(green).lerp(brown, Math.min(1, (s - bodyLen) / stemLen) * 0.55);
      else {
        tmp.copy(yellow).lerp(ridge, Math.max(0, Math.cos(5 * th)) * 0.35);
        if (u > 0.8) tmp.lerp(green, (u - 0.8) / 0.2 * 0.8);
        if (u < 0.08) tmp.lerp(brown, (0.08 - u) / 0.045 * 0.7);
      }
      col.push(tmp.r, tmp.g, tmp.b);
    }
  }
  const row = AROUND + 1;
  for (let i = 0; i < ALONG; i++) {
    for (let j = 0; j < AROUND; j++) {
      const a = i * row + j, b = a + row;
      idx.push(a, a + 1, b, a + 1, b + 1, b); // outward-facing
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingBox();
  return g;
}
