#!/usr/bin/env node
// リモートの巨大 ZIP（PLATEAU の CityGML など）から、指定したファイルだけを HTTP Range で取り出す。
// 使い方: node scripts/fetch-zip-entry.mjs <zipURL> <ZIP内のパス> <出力ファイル>
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [url, entryName, outFile] = process.argv.slice(2);
if (!url || !entryName || !outFile) {
  console.error("usage: fetch-zip-entry.mjs <zipURL> <entry> <outFile>");
  process.exit(1);
}

async function range(start, end) {
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
  if (res.status !== 206) throw new Error(`range request failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function totalSize() {
  const res = await fetch(url, { headers: { Range: "bytes=0-0" } });
  const m = res.headers.get("content-range")?.match(/\/(\d+)$/);
  await res.body?.cancel();
  if (!m) throw new Error("server does not report size");
  return Number(m[1]);
}

const total = await totalSize();
const tail = await range(Math.max(0, total - 70000), total - 1);
const eocd = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
if (eocd < 0) throw new Error("EOCD not found");
let cdSize = tail.readUInt32LE(eocd + 12);
let cdOff = tail.readUInt32LE(eocd + 16);
if (cdOff === 0xffffffff || cdSize === 0xffffffff) {
  const z = tail.lastIndexOf(Buffer.from("PK\x06\x06", "latin1"));
  cdSize = Number(tail.readBigUInt64LE(z + 40));
  cdOff = Number(tail.readBigUInt64LE(z + 48));
}
const cd = await range(cdOff, cdOff + cdSize - 1);

let found = null;
for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; ) {
  const method = cd.readUInt16LE(p + 10);
  let csize = cd.readUInt32LE(p + 20);
  let usize = cd.readUInt32LE(p + 24);
  const nlen = cd.readUInt16LE(p + 28), xlen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32);
  let lho = cd.readUInt32LE(p + 42);
  const name = cd.subarray(p + 46, p + 46 + nlen).toString("utf8");
  if (name === entryName) {
    const extra = cd.subarray(p + 46 + nlen, p + 46 + nlen + xlen);
    for (let q = 0; q + 4 <= extra.length; ) {
      const id = extra.readUInt16LE(q), len = extra.readUInt16LE(q + 2);
      if (id === 1) {
        let k = q + 4;
        if (usize === 0xffffffff) { usize = Number(extra.readBigUInt64LE(k)); k += 8; }
        if (csize === 0xffffffff) { csize = Number(extra.readBigUInt64LE(k)); k += 8; }
        if (lho === 0xffffffff) { lho = Number(extra.readBigUInt64LE(k)); k += 8; }
      }
      q += 4 + len;
    }
    found = { method, csize, usize, lho };
    break;
  }
  p += 46 + nlen + xlen + clen;
}
if (!found) throw new Error(`entry not found: ${entryName}`);

const lh = await range(found.lho, found.lho + 29);
const dataStart = found.lho + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
const comp = await range(dataStart, dataStart + found.csize - 1);
const data = found.method === 0 ? comp : found.method === 8 ? zlib.inflateRawSync(comp) : null;
if (!data) throw new Error(`unsupported compression method ${found.method}`);
if (data.length !== found.usize) throw new Error(`size mismatch: ${data.length} != ${found.usize}`);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, data);
console.log(`${entryName} -> ${outFile} (${(found.csize / 1e6).toFixed(1)}MB -> ${(data.length / 1e6).toFixed(1)}MB)`);
