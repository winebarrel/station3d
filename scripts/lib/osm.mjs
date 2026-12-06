// OpenStreetMap（Overpass API の JSON）から、PLATEAU の地下モデルに重ねる目印を選ぶ。
//   出入口（地下鉄・駅の出入口）: モデルの範囲の近くにあるもの。地表（y = 0）に置く
//   改札                       : 床の真上にあるもの。地下の階があればその階、階が無ければいちばん上の床に置く
//   お店                       : 地下の階（level < 0）が付いていて、床の真上にあるもの
//   建物（駅・商業施設）       : モデルの範囲の近くにある駅（鉄道会社ごと）と、駅ビル・百貨店・地下街などの商業施設。
//                                方向の目安として地表に置く。地下の階が付いた地下街で、床の真上にあればその床に置く
// OSM の地下のお店は階が付いていないものが多い。地上の店と区別できないので、階が無いお店は使わない。
import fs from "node:fs";

const ENTRANCE_MARGIN_M = 20; // モデルの範囲からこれだけ外れた出入口まで使う
const LANDMARK_MARGIN_M = 100; // 建物はこれだけ外れたものまで使う（大きな建物は中心が範囲の外に出やすい）
const SAME_LANDMARK_M = 100; // 同じ名前の建物がこれより近ければ 1 つにする（建物の輪郭と点の両方がある等）
const SAME_FLOOR_M = 2.5; // 床の高さの差がこれ以下なら同じ階とみなす
const SAME_PLACE_M = 30; // 同じ種類・同じ名前の目印がこれより近ければ 1 つにする

const isEntrance = (t) => t.railway === "subway_entrance" || t.railway === "train_station_entrance";
const isGate = (t) => t.amenity === "ticket_validator";
const isStation = (t) => t.railway === "station" || t.public_transport === "station";
const isLandmarkBuilding = (t) => t.shop === "mall" || t.shop === "department_store";
const isShop = (t) => !!t.shop || (t.amenity && !["ticket_validator", "bicycle_parking", "parking", "vending_machine", "atm", "telephone", "toilets"].includes(t.amenity));

/** OSM の level（"-1", "-1;0" など）のうち、いちばん低い階。無ければ null */
function lowestLevel(t) {
  const v = String(t.level ?? "").split(";").filter((x) => x.trim() !== "").map(Number).filter(Number.isFinite);
  return v.length ? Math.min(...v) : null;
}

function inside(x, y, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
}

// 駅は鉄道会社ごとに点があり、名前はどれも「池袋」なので、会社名を添える
// 会社名が日本語でないもの（入力の誤りと思われる "Tojoouter" など）は付けない
function stationName(t) {
  const base = t["name:ja"] || t.name;
  const name = base.endsWith("駅") ? base : `${base}駅`;
  const op = t.operator && /[^\x00-\x7f]/.test(t.operator) ? t.operator.split(";").join("・") : null;
  return op ? `${name}（${op}）` : name;
}

// 地下鉄の出入口は番号で呼ぶ。名前は「池袋駅28」「渋谷駅」のように駅名が入っているだけのことが多い
function entranceName(t) {
  if (t.railway === "train_station_entrance") return t.name;
  if (t.ref) return `出口 ${t.ref}`;
  return "地下鉄出入口";
}

/**
 * @param file Overpass API の JSON
 * @param plateau readPlateau() の結果
 * @param toLocal [lon, lat, h] → glb のローカル座標 [x, y, z]（y = 地表からの高さ）
 * @returns {{ kind: "entrance"|"gate"|"shop"|"landmark", name: string, position: number[] }[]}
 */
export function readOsmPois(file, plateau, toLocal, overrides = {}) {
  // overrides: OSM のタグが誤っているか足りないものを、要素ごとに直す（"node/123": { name, kind }）。
  //   name: 表示名を置き換える / kind: "landmark" なら建物の目印として扱う
  const elements = JSON.parse(fs.readFileSync(file, "utf8")).elements;

  // 床の面（水平な ring）を [経度, 緯度] の外周と高さにする
  const floors = [];
  for (const p of plateau.polygons) {
    if (p.type !== "floor") continue;
    const ring = p.rings[0];
    const hs = ring.map((q) => q[2]);
    if (ring.length < 4 || Math.max(...hs) - Math.min(...hs) > 0.3) continue;
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lon, lat] of ring) {
      minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
    }
    floors.push({ ring, h: hs.reduce((a, b) => a + b, 0) / hs.length, minLon, maxLon, minLat, maxLat });
  }
  /** その地点の床の高さ（上から順、近い高さはまとめる） */
  const floorHeightsAt = (lon, lat) => {
    const hs = floors
      .filter((f) => lon >= f.minLon && lon <= f.maxLon && lat >= f.minLat && lat <= f.maxLat && inside(lon, lat, f.ring))
      .map((f) => f.h)
      .sort((a, b) => b - a);
    const out = [];
    for (const h of hs) if (!out.length || out.at(-1) - h > SAME_FLOOR_M) out.push(h);
    return out;
  };

  const b = plateau.bbox;
  const mLat = ENTRANCE_MARGIN_M / 110574;
  const mLon = ENTRANCE_MARGIN_M / (111320 * Math.cos((((b.minLat + b.maxLat) / 2) * Math.PI) / 180));
  const near = (lon, lat, m) => {
    const dLat = m / 110574, dLon = (m / ENTRANCE_MARGIN_M) * mLon;
    return lon >= b.minLon - dLon && lon <= b.maxLon + dLon && lat >= b.minLat - dLat && lat <= b.maxLat + dLat;
  };
  const nearModel = (lon, lat) => near(lon, lat, ENTRANCE_MARGIN_M);

  const pois = [];
  for (const e of elements) {
    const t = e.tags ?? {};
    const lon = e.lon ?? e.center?.lon, lat = e.lat ?? e.center?.lat;
    if (lon == null || !t.name) continue;
    const fix = overrides[`${e.type}/${e.id}`];
    let poi = null;
    if (fix?.kind === "landmark") {
      poi = { kind: "landmark", name: fix.name ?? t["name:ja"] ?? t.name, h: null };
    } else if (isEntrance(t)) {
      if (nearModel(lon, lat)) poi = { kind: "entrance", name: entranceName(t), h: null };
    } else if (isStation(t) || isLandmarkBuilding(t)) {
      if (!near(lon, lat, LANDMARK_MARGIN_M)) continue;
      const lv = lowestLevel(t);
      // 地下の階だけが付いたもの（地下街）は、床の真上なら床に置く。地上の階もある建物（109 など）は地表
      const underground = lv !== null && lv < 0 && String(t.level).split(";").every((x) => Number(x) < 0);
      const hs = underground ? floorHeightsAt(lon, lat) : [];
      poi = { kind: "landmark", name: fix?.name ?? (isStation(t) ? stationName(t) : t["name:ja"] || t.name), h: hs.length ? hs[0] : null };
    } else if (isGate(t) || isShop(t)) {
      const lv = lowestLevel(t);
      const hs = floorHeightsAt(lon, lat);
      if (!hs.length) continue;
      // その地点に床が 1 枚しかなければ、その床に置く。重なっていれば上から数えて階を当てる
      const floorFor = (level) => (hs.length === 1 ? hs[0] : hs[Math.min(-level, hs.length) - 1]);
      if (isGate(t) && lv === null) poi = { kind: "gate", name: t.name, h: hs[0] };
      else if (lv !== null && lv < 0) poi = { kind: isGate(t) ? "gate" : "shop", name: t.name, h: floorFor(lv) };
    }
    if (!poi) continue;
    const [x, y, z] = toLocal([lon, lat, poi.h ?? 0]);
    // 同じ名前の目印が近くにあるもの（改札の両端、ノードと建物の両方など）は 1 つにする
    const same = poi.kind === "landmark" ? SAME_LANDMARK_M : SAME_PLACE_M;
    if (pois.some((p) => p.kind === poi.kind && p.name === poi.name && Math.hypot(p.position[0] - x, p.position[2] - z) < same)) continue;
    pois.push({ kind: poi.kind, name: poi.name, position: [x, poi.h === null ? 0 : y, z] });
  }
  return pois;
}

const SHOP_LIKE_SPACES = new Set(["shop", "room", "office", "other"]);

/**
 * 屋内地図の部屋（商業施設など）に、OpenStreetMap のお店の名前を付ける。名前の無い部屋だけが対象。
 * 日本の OSM は 1F を level=0 と書く人と level=1 と書く人がいるので、どちらに読んでも同じ階になる
 * 地下と 1F（level <= 0）で、その階の部屋の中に点があるものだけを使う。階が無いお店は使わない。
 * 別々のお店が 2 つ以上入る部屋（店舗をまとめた区画）には名前を付けない。
 * @param file Overpass API の JSON
 * @param floors convertIndoor() の結果（座標はローカルの [x=東, y=北]）。spaces[].name を書き換える
 * @param proj makeProjector() の結果
 * @returns {{ named: number, skipped: Record<string, number> }}
 */
export function nameIndoorSpaces(file, floors, proj) {
  const elements = JSON.parse(fs.readFileSync(file, "utf8")).elements;
  const byLevel = new Map(floors.map((f) => [f.level, f.spaces.map((s) => {
    const r = s.rings[0];
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    return { s, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  })]));
  const skipped = { 階が無い: 0, "2F 以上": 0, 部屋の外: 0, 複数のお店が入る部屋: 0 };
  const found = new Map(); // 部屋 → そこに入る OSM のお店の名前
  for (const e of elements) {
    const t = e.tags ?? {};
    if (!t.name || !(t.shop || t.amenity) || t.railway || isGate(t) || !isShop(t)) continue;
    if (t.shop === "mall" || t.shop === "department_store") continue; // 地下街・百貨店は施設全体の名前で、部屋の名前ではない
    const lv = lowestLevel(t);
    const lon = e.lon ?? e.center?.lon, lat = e.lat ?? e.center?.lat;
    if (lv === null) { skipped.階が無い++; continue; }
    if (lv > 0 || !Number.isInteger(lv)) { skipped["2F 以上"]++; continue; }
    const [x, y] = proj.xy(lon, lat);
    const hit = (byLevel.get(lv) ?? []).find(({ s, minX, maxX, minY, maxY }) =>
      !s.name && SHOP_LIKE_SPACES.has(s.category) && x >= minX && x <= maxX && y >= minY && y <= maxY
      && inside(x, y, s.rings[0]) && !s.rings.slice(1).some((h) => inside(x, y, h)));
    if (!hit) { skipped.部屋の外++; continue; }
    if (!found.has(hit.s)) found.set(hit.s, new Set());
    found.get(hit.s).add(t.name);
  }
  // 1 つの部屋に別々のお店が入るのは、いくつもの店舗をまとめた区画。どの名前も部屋全体の名前ではないので付けない
  let named = 0;
  for (const [space, names] of found) {
    if (names.size > 1) { skipped.複数のお店が入る部屋 += names.size; continue; }
    space.name = [...names][0];
    space.nameSource = "osm";
    named++;
  }
  return { named, skipped };
}
