#!/usr/bin/env node
// stations.config.json に書いた駅を変換し、public/data/stations/ に出力する。
//   <id>.json : 駅のメタ情報と、屋内地図由来の階ごとの 2D データ（ビューアで押し出して 3D にする）
//   <id>.glb  : PLATEAU 由来の 3D モデル（面の種類ごとに 1 ノード）
//   index.json: 駅一覧
// 使い方: node scripts/build-stations.mjs [駅ID ...]
import fs from "node:fs";
import path from "node:path";
import { ShapeUtils, Vector2 } from "three";
import { BBox, makeProjector } from "./lib/geo.mjs";
import { readIndoor } from "./lib/indoor.mjs";
import { readPlateau } from "./lib/plateau.mjs";
import { nameIndoorSpaces, readOsmPois } from "./lib/osm.mjs";
import { writeGlb } from "./lib/glb.mjs";

const FLOOR_HEIGHT = 6;
const OUT_DIR = path.resolve("public/data/stations");
const config = JSON.parse(fs.readFileSync("stations.config.json", "utf8"));
const only = process.argv.slice(2);

const levelId = (lv) => (lv < 0 ? `B${-lv}` : `${lv + 1}F`);

// 閉じた ring の終点（始点と同じ点）を除く
function open(ring) {
  const a = ring[0], b = ring.at(-1);
  return ring.length > 1 && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] ? ring.slice(0, -1) : ring;
}

// ---- 屋内地図（2D）----
function convertIndoor(data, proj) {
  const P = (ring) => open(ring).map(([lon, lat]) => proj.xy(lon, lat));
  const poly = (rings) => rings.map(P).filter((r) => r.length >= 3);
  const floors = [...data.levels.entries()]
    .sort(([a], [b]) => a - b)
    .map(([lv, d]) => ({
      id: levelId(lv),
      level: lv,
      elevation: lv * FLOOR_HEIGHT,
      outline: d.indoor.map(poly).filter((p) => p.length),
      outdoor: d.outdoor.map(poly).filter((p) => p.length),
      spaces: d.spaces.map((s) => ({ name: s.name || null, category: s.category, rings: poly(s.rings) })).filter((s) => s.rings.length),
      fixtures: d.fixtures.map((s) => ({ name: null, category: s.category, rings: poly(s.rings) })).filter((s) => s.rings.length),
      openings: d.openings.map((o) => ({ name: o.name, category: o.category, line: o.line.map(([lon, lat]) => proj.xy(lon, lat)) })),
      drawings: d.drawings.map((l) => l.map(([lon, lat]) => proj.xy(lon, lat))),
    }));
  return floors;
}

// ---- PLATEAU（3D）----
const COLORS = {
  floor: [0.78, 0.8, 0.84, 1],
  wall: [0.55, 0.7, 0.85, 0.35],
  ceiling: [0.85, 0.85, 0.9, 0.25],
  shell: [0.5, 0.55, 0.6, 0.12],
  door: [0.2, 0.82, 0.48, 1],
  installation: [0.95, 0.75, 0.35, 1],
  room: [0.7, 0.7, 0.7, 0.4],
};

function triangulate(poly, toLocal, out) {
  const rings = poly.rings.map((r) => open(r).map(toLocal)).filter((r) => r.length >= 3);
  if (!rings.length) return;
  // Newell 法で法線を求め、いちばん大きい成分の軸を落として 2D にする
  const n = [0, 0, 0];
  const ext = rings[0];
  for (let i = 0; i < ext.length; i++) {
    const [x1, y1, z1] = ext[i], [x2, y2, z2] = ext[(i + 1) % ext.length];
    n[0] += (y1 - y2) * (z1 + z2);
    n[1] += (z1 - z2) * (x1 + x2);
    n[2] += (x1 - x2) * (y1 + y2);
  }
  const ax = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])];
  if (ax[0] + ax[1] + ax[2] < 1e-9) return; // 面積ゼロ
  const drop = ax[0] >= ax[1] && ax[0] >= ax[2] ? 0 : ax[1] >= ax[2] ? 1 : 2;
  const [u, v] = [[1, 2], [2, 0], [0, 1]][drop];
  const to2 = (r) => r.map((p) => new Vector2(p[u], p[v]));
  const pts = rings.flat();
  const faces = ShapeUtils.triangulateShape(to2(rings[0]), rings.slice(1).map(to2));
  for (const f of faces) for (const i of f) out.push(pts[i][0], pts[i][1], pts[i][2]);
}

function convertPlateau(src, data, proj) {
  const groundZ = src.groundZ ?? data.maxZ;
  // glTF は y が上。x = 東, y = 高さ（地表からの相対）, z = 南
  const toLocal = ([lon, lat, h]) => {
    const [x, y] = proj.xy(lon, lat);
    return [x, Math.round((h - groundZ) * 100) / 100, -y];
  };
  const byType = new Map();
  for (const p of data.polygons) {
    if (!byType.has(p.type)) byType.set(p.type, []);
    triangulate(p, toLocal, byType.get(p.type));
  }
  // 位置合わせの基準: 床面の高さの中央値
  const floorYs = [];
  const fp = byType.get("floor") ?? [];
  for (let i = 1; i < fp.length; i += 3) floorYs.push(fp[i]);
  floorYs.sort((a, b) => a - b);
  const baseY = floorYs.length ? floorYs[Math.floor(floorYs.length / 2)] : 0;

  const nodes = [...byType.entries()].filter(([, a]) => a.length).map(([type, arr]) => ({
    name: type,
    extras: { type },
    color: COLORS[type] ?? [0.7, 0.7, 0.7, 1],
    positions: new Float32Array(arr),
  }));
  const tris = nodes.reduce((s, n) => s + n.positions.length / 9, 0);
  return { nodes, baseY, tris, groundZ, toLocal };
}

// ---- メイン ----
fs.mkdirSync(OUT_DIR, { recursive: true });
const index = [];
for (const st of config) {
  index.push({ id: st.id, name: st.name, note: st.note ?? null });
  if (only.length && !only.includes(st.id)) continue;
  console.log(`== ${st.id} ${st.name}`);

  const loaded = [];
  const bbox = new BBox();
  for (const src of st.sources) {
    const data = src.type === "indoor" ? await readIndoor(src.path) : readPlateau(src.path);
    bbox.merge(data.bbox);
    loaded.push({ src, data });
  }
  const origin = st.origin ?? bbox.center();
  const proj = makeProjector(origin);

  const station = {
    id: st.id,
    name: st.name,
    note: st.note ?? null,
    origin,
    floorHeight: FLOOR_HEIGHT,
    credits: st.sources.flatMap((s) => [s.credit, ...[s.pois, s.names].filter(Boolean).map((x) => x.credit)]),
    floors: [],
    models: [],
  };

  for (const { src, data } of loaded) {
    if (src.type === "indoor") {
      const floors = convertIndoor(data, proj);
      if (src.names) {
        // お店の名前（OpenStreetMap）
        const r = nameIndoorSpaces(src.names.path, floors, proj);
        console.log(`  お店の名前 (OSM): ${r.named} 件 / 使わなかったもの ${Object.entries(r.skipped).map(([k, v]) => `${k}=${v}`).join(" ")}`);
      }
      station.floors.push(...floors);
      for (const f of station.floors) {
        console.log(`  ${f.id}: 外形=${f.outline.length}+${f.outdoor.length} 空間=${f.spaces.length} 設置物=${f.fixtures.length} 出入口=${f.openings.length} 線=${f.drawings.length}`);
      }
    } else {
      const m = convertPlateau(src, data, proj);
      const file = `${st.id}${station.models.length ? `-${station.models.length}` : ""}.glb`;
      fs.writeFileSync(path.join(OUT_DIR, file), writeGlb(m.nodes));
      // 目印（OpenStreetMap）。座標は glb と同じ
      const pois = src.pois ? readOsmPois(src.pois.path, data, m.toLocal, src.pois.overrides) : [];
      station.models.push({
        id: src.id ?? `model${station.models.length}`,
        label: src.label,
        url: `/data/stations/${file}`,
        baseY: m.baseY,
        alignLevel: src.alignLevel ?? null,
        pois,
      });
      console.log(`  model ${file}: 三角形=${m.tris} ポリゴン=${data.polygons.length} 地表=${m.groundZ.toFixed(1)}m 床の中央値=${m.baseY.toFixed(1)}m 名前=${data.names.join(",") || "-"}`);
      if (src.pois) {
        const n = (k) => pois.filter((p) => p.kind === k).length;
        console.log(`  目印: 出入口=${n("entrance")} 改札=${n("gate")} お店=${n("shop")} 建物=${n("landmark")}`);
        console.log(`    建物: ${pois.filter((p) => p.kind === "landmark").map((p) => p.name).join(", ") || "-"}`);
      }
    }
  }

  const out = path.join(OUT_DIR, `${st.id}.json`);
  fs.writeFileSync(out, JSON.stringify(station));
  console.log(`  -> ${out} (${(fs.statSync(out).size / 1e6).toFixed(2)}MB)`);
}
fs.writeFileSync(path.join(OUT_DIR, "index.json"), JSON.stringify(index, null, 2) + "\n");
