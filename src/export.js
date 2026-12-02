// Mesh exporters: binary STL and 3MF (3MF stores shared vertices, so the
// file itself preserves the watertight topology; STL can't).

export function toSTL(positions, indices) {
  const nTri = indices.length / 3;
  const buf = new ArrayBuffer(84 + nTri * 50);
  const dv = new DataView(buf);
  const header = 'DiceMaster binary STL';
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, nTri, true);
  let o = 84;
  for (let t = 0; t < nTri; t++) {
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    o += 12;
    for (const v of [a, b, c]) {
      dv.setFloat32(o, positions[v], true);
      dv.setFloat32(o + 4, positions[v + 1], true);
      dv.setFloat32(o + 8, positions[v + 2], true);
      o += 12;
    }
    dv.setUint16(o, 0, true);
    o += 2;
  }
  return new Blob([buf], { type: 'model/stl' });
}

// --- Minimal ZIP (stored, no compression) for 3MF -------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameB = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameB.length, true);
    chunks.push(new Uint8Array(local.buffer), nameB, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameB.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameB);
    offset += 30 + nameB.length + data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'model/3mf' });
}

export function to3MF(positions, indices, name = 'die') {
  return to3MFMulti([{ name, positions, indices, offset: [0, 0, 0] }]);
}

/**
 * Several objects in one 3MF, each placed by a build-item transform (so the
 * mesh data itself stays untouched). Slicers open this as one plate with
 * separate, individually selectable parts.
 */
export function to3MFMulti(objects) {
  const enc = new TextEncoder();
  const fmt = (x) => (Math.round(x * 1e6) / 1e6).toString();
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const res = [];
  const items = [];
  objects.forEach((o, k) => {
    const id = k + 1;
    const verts = [];
    for (let i = 0; i < o.positions.length; i += 3) {
      verts.push(`<vertex x="${fmt(o.positions[i])}" y="${fmt(o.positions[i + 1])}" z="${fmt(o.positions[i + 2])}"/>`);
    }
    const tris = [];
    for (let i = 0; i < o.indices.length; i += 3) {
      tris.push(`<triangle v1="${o.indices[i]}" v2="${o.indices[i + 1]}" v3="${o.indices[i + 2]}"/>`);
    }
    res.push(`<object id="${id}" name="${esc(o.name)}" type="model"><mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh></object>`);
    const [x, y, z] = o.offset || [0, 0, 0];
    items.push(`<item objectid="${id}" transform="1 0 0 0 1 0 0 0 1 ${fmt(x)} ${fmt(y)} ${fmt(z)}"/>`);
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Application">DiceMaster</metadata>
<resources>${res.join('')}</resources>
<build>${items.join('')}</build>
</model>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  return zip([
    { name: '[Content_Types].xml', data: enc.encode(types) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ]);
}

/** A zip of individual STL files: [{ name, positions, indices }]. */
export async function stlZip(objects) {
  const files = [];
  for (const o of objects) {
    files.push({ name: `${o.name}.stl`, data: new Uint8Array(await toSTL(o.positions, o.indices).arrayBuffer()) });
  }
  return new Blob([await zip(files).arrayBuffer()], { type: 'application/zip' });
}

/**
 * Lay dice out flat on a print bed: a grid, each die resting at z = 0
 * (its lowest point), with `gap` mm between bounding boxes.
 */
export function plateLayout(objects, gap = 5) {
  const boxes = objects.map((o) => {
    const p = o.positions;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) {
      mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]);
    }
    return { mn, mx };
  });
  const cols = Math.ceil(Math.sqrt(objects.length));
  const cell = Math.max(...boxes.map((b) => Math.max(b.mx[0] - b.mn[0], b.mx[1] - b.mn[1]))) + gap;
  return objects.map((o, i) => {
    const b = boxes[i];
    const cx = (i % cols) * cell, cy = Math.floor(i / cols) * cell;
    return { ...o, offset: [cx - (b.mn[0] + b.mx[0]) / 2, cy - (b.mn[1] + b.mx[1]) / 2, -b.mn[2]] };
  });
}
