// 三角形の集まりを最小構成の glTF バイナリ（GLB）に書き出す。
// nodes: [{ name, extras, color: [r,g,b,a], positions: Float32Array (x,y,z の非インデックス三角形) }]
export function writeGlb(nodes) {
  const views = [], accessors = [], meshes = [], materials = [], gltfNodes = [], chunks = [];
  let offset = 0;
  nodes.forEach((n, i) => {
    const p = n.positions;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < p.length; k += 3) {
      for (let a = 0; a < 3; a++) {
        if (p[k + a] < min[a]) min[a] = p[k + a];
        if (p[k + a] > max[a]) max[a] = p[k + a];
      }
    }
    const bytes = Buffer.from(p.buffer, p.byteOffset, p.byteLength);
    chunks.push(bytes);
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: 34962 });
    offset += bytes.length; // Float32 なので常に 4 の倍数
    accessors.push({ bufferView: i, componentType: 5126, count: p.length / 3, type: "VEC3", min, max });
    const [r, g, b, a] = n.color;
    materials.push({
      name: n.name,
      pbrMetallicRoughness: { baseColorFactor: [r, g, b, a], metallicFactor: 0, roughnessFactor: 0.9 },
      alphaMode: a < 1 ? "BLEND" : "OPAQUE",
      doubleSided: true,
    });
    meshes.push({ name: n.name, primitives: [{ attributes: { POSITION: i }, material: i }] });
    gltfNodes.push({ name: n.name, mesh: i, extras: n.extras ?? {} });
  });

  const json = {
    asset: { version: "2.0", generator: "station3d" },
    scene: 0,
    scenes: [{ nodes: gltfNodes.map((_, i) => i) }],
    nodes: gltfNodes,
    meshes,
    materials,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: offset }],
  };

  const pad = (buf, fill) => {
    const r = buf.length % 4;
    return r ? Buffer.concat([buf, Buffer.alloc(4 - r, fill)]) : buf;
  };
  const jsonBuf = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const binBuf = pad(Buffer.concat(chunks), 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binBuf.length, 8);
  const chunkHeader = (len, type) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([header, chunkHeader(jsonBuf.length, 0x4e4f534a), jsonBuf, chunkHeader(binBuf.length, 0x004e4942), binBuf]);
}
