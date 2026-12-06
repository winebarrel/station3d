// 国土交通省「屋内地図オープンデータ」（階層別屋内地理空間情報データ仕様書 準拠の Shapefile）を読む。
//
// ディレクトリ構成: <root>/<番号.施設名>/<階>/<接頭辞>_<階>_<レイヤ>.shp
//   Floor   : 階の範囲（ordinal: -1=B1, 0=グランドレベル(1F屋外), 1=1F, 2=2F ...）
//   Space   : 部屋・通路など（category: B001〜B030）
//   Fixture : 固定設置物
//   Opening : 出入口・改札（線）
//   Drawing : 描画用の線
// 座標は JGD2011 の経緯度。属性は UTF-8。
import fs from "node:fs";
import path from "node:path";
import { open } from "shapefile";
import { BBox } from "./geo.mjs";

// 地物凡例（物理的な空間のカテゴリー）
export const SPACE_CATEGORIES = {
  B001: "shop", // 商業施設
  B002: "office", // 事務所
  B003: "public", // 公的施設
  B004: "waiting", // 待合室・休憩所
  B005: "ticket", // きっぷ売り場
  B006: "info", // 受付・案内
  B007: "toilet", // トイレ（男性用）
  B008: "toilet", // トイレ（女性用）
  B010: "toilet", // トイレ（男女不明）
  B011: "toilet_multi", // 多機能トイレ
  B014: "toilet_multi", // 凡例に無いが、東京駅のデータでは「多機能トイレ」の名前で使われている
  B016: "nursing", // 授乳室
  B018: "station_office", // 駅事務室
  B019: "room", // その他部屋の範囲
  B021: "stairs", // 階段の範囲
  B022: "elevator", // エレベーターの範囲
  B023: "escalator", // エスカレーターの範囲
  B025: "slope", // スロープの範囲
  B029: "walkway", // 通路/コンコース
  B030: "deck", // ペデストリアンデッキ
};

const LAYERS = ["Floor", "Space", "Fixture", "Opening", "Drawing"];

function walk(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

async function readShp(file) {
  const src = await open(file, file.replace(/\.shp$/i, ".dbf"), { encoding: "utf-8" });
  const out = [];
  for (let r = await src.read(); !r.done; r = await src.read()) out.push(r.value);
  return out;
}

const polygonsOf = (g) => (!g ? [] : g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []);
const linesOf = (g) => (!g ? [] : g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : []);
const cleanName = (n) => (n && n !== "不明" && n !== "null" ? String(n).trim() : null);

// ordinal 0（グランドレベル＝1F屋外）と 1（1F）は同じ高さなので、まとめて地上階 0 にする。
export const levelOfOrdinal = (ord) => (ord >= 1 ? ord - 1 : ord);

/**
 * @returns {{ bbox: BBox, levels: Map<number, LevelData> }} 座標は経緯度のまま
 */
export async function readIndoor(root) {
  const files = walk(root).filter((f) => f.toLowerCase().endsWith(".shp"));
  const byLayer = Object.fromEntries(LAYERS.map((l) => [l, []]));
  for (const f of files) {
    const m = path.basename(f).match(/_([A-Za-z]+)\.shp$/i);
    if (m && byLayer[m[1]]) byLayer[m[1]].push(f);
  }

  const bbox = new BBox();
  const levels = new Map();
  const level = (lv) => {
    if (!levels.has(lv)) levels.set(lv, { indoor: [], outdoor: [], spaces: [], fixtures: [], openings: [], drawings: [] });
    return levels.get(lv);
  };

  // floor_id → 階
  const floorLevel = new Map();
  for (const f of byLayer.Floor) {
    for (const ft of await readShp(f)) {
      const p = ft.properties;
      const lv = levelOfOrdinal(Number(p.ordinal));
      floorLevel.set(p.id, lv);
      for (const poly of polygonsOf(ft.geometry)) {
        poly.forEach((ring) => ring.forEach(([lon, lat]) => bbox.add(lon, lat)));
        // category 2 は屋外（グランドレベルやデッキ）
        level(lv)[String(p.category) === "2" ? "outdoor" : "indoor"].push(poly);
      }
    }
  }

  const levelOf = (props, file) => {
    const lv = floorLevel.get(props.floor_id);
    if (lv === undefined) console.warn(`  floor_id not found: ${props.floor_id} (${path.basename(file)})`);
    return lv;
  };

  const unknown = new Map();
  for (const f of byLayer.Space) {
    for (const ft of await readShp(f)) {
      const lv = levelOf(ft.properties, f);
      if (lv === undefined) continue;
      const code = ft.properties.category;
      const category = SPACE_CATEGORIES[code] ?? "other";
      if (!SPACE_CATEGORIES[code]) unknown.set(code, (unknown.get(code) ?? 0) + 1);
      for (const poly of polygonsOf(ft.geometry)) {
        level(lv).spaces.push({ name: cleanName(ft.properties.name), category, code, rings: poly });
      }
    }
  }
  if (unknown.size) console.warn(`  凡例に無いカテゴリ（other 扱い）: ${[...unknown].map(([k, v]) => `${k}×${v}`).join(", ")}`);

  for (const f of byLayer.Fixture) {
    for (const ft of await readShp(f)) {
      const lv = levelOf(ft.properties, f);
      if (lv === undefined) continue;
      for (const poly of polygonsOf(ft.geometry)) level(lv).fixtures.push({ name: null, category: "fixture", rings: poly });
    }
  }

  for (const f of byLayer.Opening) {
    for (const ft of await readShp(f)) {
      const lv = levelOf(ft.properties, f);
      if (lv === undefined) continue;
      const name = cleanName(ft.properties.name);
      const category = name && /改札/.test(name) ? "gate" : "door";
      for (const line of linesOf(ft.geometry)) level(lv).openings.push({ name, category, line });
    }
  }

  for (const f of byLayer.Drawing) {
    for (const ft of await readShp(f)) {
      const lv = levelOf(ft.properties, f);
      if (lv === undefined) continue;
      for (const line of linesOf(ft.geometry)) level(lv).drawings.push(line);
      for (const poly of polygonsOf(ft.geometry)) poly.forEach((ring) => level(lv).drawings.push(ring));
    }
  }

  return { bbox, levels };
}
