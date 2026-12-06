import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Feature, Floor, Model, Poi, Ring } from "./types";

// 駅データから three.js のシーン（レイヤ）を組み立てる。DOM には触らない（ラベルの要素は呼び出し側が作る）。

// ---- 見た目の定義 ----
interface Style { color: number; height: number; label: string; base?: number }
// 屋内地図の空間カテゴリ（scripts/lib/indoor.mjs の SPACE_CATEGORIES と対応）
const SPACE_STYLES: Record<string, Style> = {
  walkway: { color: 0x8fa3b8, height: 0.1, base: 0.05, label: "通路・コンコース" },
  deck: { color: 0xa5b4c4, height: 0.1, base: 0.08, label: "デッキ" },
  slope: { color: 0xbdbdbd, height: 0.3, base: 0.11, label: "スロープ" },
  stairs: { color: 0xb3e5fc, height: 0.6, label: "階段" },
  escalator: { color: 0xffc966, height: 0.6, label: "エスカレーター" },
  elevator: { color: 0xfff3c4, height: 4.0, label: "エレベーター" },
  shop: { color: 0xe08a6f, height: 3.0, label: "商業施設" },
  office: { color: 0xb39ddb, height: 3.0, label: "事務所" },
  public: { color: 0x9a86d6, height: 3.0, label: "公的施設" },
  station_office: { color: 0x9575cd, height: 3.0, label: "駅事務室" },
  ticket: { color: 0xff9e80, height: 2.5, label: "きっぷ売り場" },
  info: { color: 0x80cbc4, height: 2.5, label: "案内" },
  waiting: { color: 0x6fd6a8, height: 3.0, label: "待合室・休憩所" },
  toilet: { color: 0x29a3c7, height: 3.0, label: "トイレ" },
  toilet_multi: { color: 0x9b6fe0, height: 3.0, label: "多機能トイレ" },
  nursing: { color: 0xf48fb1, height: 3.0, label: "授乳室" },
  room: { color: 0xd6c4a0, height: 3.0, label: "その他の部屋" },
  other: { color: 0xaaaaaa, height: 2.0, label: "その他" },
};
const FIXTURE_STYLE: Style = { color: 0x9aa3ad, height: 2.5, label: "固定設置物" };
const OPENING_STYLES: Record<string, Style> = {
  gate: { color: 0xff4d6d, height: 1.2, label: "改札" },
  door: { color: 0x33d17a, height: 1.2, label: "出入口" },
};
// PLATEAU のモデル（scripts/build-stations.mjs の面の種類と対応）
const MODEL_STYLES: Record<string, { color: number; opacity: number; label: string; hideable?: boolean }> = {
  floor: { color: 0xc8ccd4, opacity: 1, label: "床" },
  wall: { color: 0x8db3d9, opacity: 0.35, label: "壁" },
  ceiling: { color: 0xdadae6, opacity: 0.25, label: "天井", hideable: true },
  shell: { color: 0x808c99, opacity: 0.12, label: "外殻", hideable: true },
  door: { color: 0x33d17a, opacity: 1, label: "扉" },
  installation: { color: 0xf2bf59, opacity: 1, label: "設備" },
  room: { color: 0xb3b3b3, opacity: 0.4, label: "部屋" },
};
// 目印（OpenStreetMap）。改札・お店は屋内地図の色に合わせる
const POI_STYLES: Record<Poi["kind"], Style> = {
  entrance: { color: 0x4dd0e1, height: 0, label: "出入口 (OSM)" },
  gate: { color: 0xff4d6d, height: 0, label: "改札 (OSM)" },
  shop: { color: 0xe08a6f, height: 0, label: "お店 (OSM)" },
  // 駅・商業施設の建物。方向の目安なので、ほかの目印より高く立てる
  landmark: { color: 0xb388ff, height: 0, label: "駅・建物 (OSM)" },
};
const PIN_HEIGHT = 3; // 床から目印の玉までの高さ（m）
const pinHeight = (kind: Poi["kind"]) => (kind === "landmark" ? 10 : PIN_HEIGHT);
const spaceStyle = (c: string) => SPACE_STYLES[c] ?? SPACE_STYLES.other;
export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

// ---- ジオメトリ ----
// 正規化データは (x=東, y=北) のメートル座標。three.js では x=東, y=上, z=南。
function toShape(rings: Ring[]): THREE.Shape {
  const [outer, ...holes] = rings;
  const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  return shape;
}

function extrude(rings: Ring[], height: number, base = 0): THREE.BufferGeometry | null {
  try {
    const geo = new THREE.ExtrudeGeometry(toShape(rings), { depth: height, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    if (base) geo.translate(0, base, 0);
    return geo.attributes.position.count ? geo : null;
  } catch {
    return null; // 自己交差などで三角形分割できない形は飛ばす
  }
}

function centroid(ring: Ring): THREE.Vector3 {
  let x = 0, y = 0;
  for (const [px, py] of ring) { x += px; y += py; }
  return new THREE.Vector3(x / ring.length, 0, -y / ring.length);
}

const nonIndexed = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);

/** 結合したメッシュの三角形番号 → 元の地物 */
export interface PickRange { start: number; name: string | null; label: string }

export function pickFromRanges(ranges: PickRange[], tri: number): PickRange | undefined {
  let lo = 0, hi = ranges.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].start <= tri) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ranges[ans];
}

/** 形をまとめて 1 つのメッシュにし、三角形の範囲を記録する */
function mergeWithRanges(items: { geo: THREE.BufferGeometry; name: string | null; label: string }[]) {
  const ranges: PickRange[] = [];
  let tri = 0;
  const geos = items.map(({ geo, name, label }) => {
    const g = nonIndexed(geo);
    ranges.push({ start: tri, name, label });
    tri += g.attributes.position.count / 3;
    return g;
  });
  const merged = geos.length ? mergeGeometries(geos, false) : null;
  geos.forEach((g) => g.dispose());
  items.forEach(({ geo }) => geo.dispose());
  return { merged, ranges };
}

// ---- レイヤ（屋内地図の階 / PLATEAU モデル）----
export interface Layer {
  id: string;
  label: string;
  /** 上から並べるための高さ */
  order: number;
  group: THREE.Group;
  materials: THREE.Material[];
  labels: CSS2DObject[];
  pickables: THREE.Mesh[];
  hideables: THREE.Object3D[];
  place(spread: number): void;
  usedStyles: { color: number; label: string }[];
}

function newMaterial(color: number, opacity: number, list: THREE.Material[], opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  const m = new THREE.MeshStandardMaterial({
    color, transparent: true, opacity, depthWrite: opacity >= 0.99, side: THREE.DoubleSide, ...opts,
  });
  m.userData.baseOpacity = opacity;
  list.push(m);
  return m;
}

export type MakeLabel = (text: string) => CSS2DObject;

export function buildFloorLayer(floor: Floor, floorHeight: number, makeLabel: MakeLabel): Layer {
  const group = new THREE.Group();
  const materials: THREE.Material[] = [];
  const labels: CSS2DObject[] = [];
  const pickables: THREE.Mesh[] = [];
  const used = new Map<string, Style>();

  // 床スラブ（屋内は不透明、屋外は薄く）
  // 部屋や柱の底面は床の上面（y=0）とちょうど重なる。そのままだと奥行きの比較が毎フレーム揺れて
  // チラつくので、床は polygonOffset で奥に寄せ、同じ高さの面に必ず負けるようにする。
  // 屋外の床は屋内の床と重なるので、さらに 5cm 下げてもっと奥に寄せる。
  const slab = (polys: Ring[][], opacity: number, color: number, top: number, offset: number) => {
    const geos = polys.map((p) => extrude(p, 0.3, top - 0.3)).filter((g): g is THREE.BufferGeometry => !!g);
    if (!geos.length) return;
    const g = mergeGeometries(geos.map(nonIndexed), false);
    geos.forEach((x) => x.dispose());
    if (g) {
      group.add(new THREE.Mesh(g, newMaterial(color, opacity, materials, {
        polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset,
      })));
    }
  };
  slab(floor.outline, 1, 0x2a313c, 0, 1);
  slab(floor.outdoor ?? [], 0.35, 0x3a4350, -0.05, 2);

  // 空間: カテゴリごとに結合
  const edgeGeos: THREE.BufferGeometry[] = [];
  const byCat = new Map<string, Feature[]>();
  for (const s of floor.spaces) {
    const c = s.category in SPACE_STYLES ? s.category : "other";
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(s);
  }
  for (const [cat, feats] of byCat) {
    const st = spaceStyle(cat);
    used.set(cat, st);
    const items = [];
    for (const f of feats) {
      const geo = extrude(f.rings, st.height, st.base ?? 0);
      if (!geo) continue;
      if (st.height > 0.5) edgeGeos.push(new THREE.EdgesGeometry(geo, 20));
      items.push({ geo, name: f.name, label: f.nameSource === "osm" ? `${st.label}・名前は OSM` : st.label });
      if (f.name) {
        const label = makeLabel(f.name);
        label.position.copy(centroid(f.rings[0])).setY(st.height + 0.5);
        group.add(label);
        labels.push(label);
      }
    }
    const { merged, ranges } = mergeWithRanges(items);
    if (!merged) continue;
    const solid = st.height > 1.5;
    const mesh = new THREE.Mesh(merged, newMaterial(st.color, solid ? 0.45 : 0.95, materials));
    mesh.userData = { ranges, layer: floor.id };
    group.add(mesh);
    pickables.push(mesh);
  }
  if (edgeGeos.length) {
    const e = mergeGeometries(edgeGeos, false);
    edgeGeos.forEach((g) => g.dispose());
    if (e) group.add(new THREE.LineSegments(e, newLineMaterial(0xffffff, 0.3, materials)));
  }

  // 固定設置物
  const fx = floor.fixtures.map((f) => extrude(f.rings, FIXTURE_STYLE.height)).filter((g): g is THREE.BufferGeometry => !!g);
  if (fx.length) {
    const g = mergeGeometries(fx.map(nonIndexed), false);
    fx.forEach((x) => x.dispose());
    if (g) group.add(new THREE.Mesh(g, newMaterial(FIXTURE_STYLE.color, 0.9, materials)));
    used.set("fixture", FIXTURE_STYLE);
  }

  // 出入口・改札: 線分に沿って低い板を立てる
  const byOpening = new Map<string, { geo: THREE.BufferGeometry; name: string | null; label: string }[]>();
  for (const o of floor.openings) {
    const st = OPENING_STYLES[o.category] ?? OPENING_STYLES.door;
    for (let i = 0; i < o.line.length - 1; i++) {
      const [x1, y1] = o.line[i], [x2, y2] = o.line[i + 1];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 0.05) continue;
      const geo = new THREE.BoxGeometry(len, st.height, 0.4);
      geo.rotateY(Math.atan2(y2 - y1, x2 - x1));
      geo.translate((x1 + x2) / 2, st.height / 2, -(y1 + y2) / 2);
      if (!byOpening.has(o.category)) byOpening.set(o.category, []);
      byOpening.get(o.category)!.push({ geo, name: o.name, label: st.label });
    }
  }
  for (const [cat, items] of byOpening) {
    const st = OPENING_STYLES[cat] ?? OPENING_STYLES.door;
    used.set(`opening:${cat}`, st);
    const { merged, ranges } = mergeWithRanges(items);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, newMaterial(st.color, 1, materials, { emissive: st.color, emissiveIntensity: 0.4 }));
    mesh.userData = { ranges, layer: floor.id };
    group.add(mesh);
    pickables.push(mesh);
  }

  // 描画用の線
  if (floor.drawings?.length) {
    const pts: number[] = [];
    for (const line of floor.drawings) {
      for (let i = 0; i < line.length - 1; i++) pts.push(line[i][0], 0.2, -line[i][1], line[i + 1][0], 0.2, -line[i + 1][1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    group.add(new THREE.LineSegments(g, newLineMaterial(0x6b7890, 0.8, materials)));
  }

  return {
    id: floor.id,
    label: floor.id,
    order: floor.level,
    group,
    materials,
    labels,
    pickables,
    hideables: [],
    place: (spread) => { group.position.y = floor.level * floorHeight * spread; },
    usedStyles: [...used.values()],
  };
}

function newLineMaterial(color: number, opacity: number, list: THREE.Material[]) {
  const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  m.userData.baseOpacity = opacity;
  list.push(m);
  return m;
}

const gltfLoader = new GLTFLoader();

/** 目印: 床から立てた細い棒の先に玉を付け、名前のラベルを出す。種類ごとに 1 メッシュにまとめる */
function addPois(pois: Poi[], group: THREE.Group, materials: THREE.Material[], labels: CSS2DObject[], pickables: THREE.Mesh[], used: Map<string, Style>, layerName: string, makeLabel: MakeLabel) {
  const byKind = new Map<Poi["kind"], Poi[]>();
  for (const p of pois) {
    if (!byKind.has(p.kind)) byKind.set(p.kind, []);
    byKind.get(p.kind)!.push(p);
  }
  for (const [kind, list] of byKind) {
    const st = POI_STYLES[kind];
    used.set(`poi:${kind}`, st);
    const items = [];
    for (const p of list) {
      const [x, y, z] = p.position;
      const ph = pinHeight(kind);
      const head = new THREE.SphereGeometry(kind === "landmark" ? 1.6 : 1, 12, 8);
      head.translate(x, y + ph, z);
      const stick = new THREE.CylinderGeometry(0.15, 0.15, ph, 6);
      stick.translate(x, y + ph / 2, z);
      const geo = mergeGeometries([nonIndexed(head), nonIndexed(stick)], false)!;
      head.dispose();
      stick.dispose();
      items.push({ geo, name: p.name, label: st.label });
      const label = makeLabel(p.name);
      label.position.set(x, y + ph + 2, z);
      group.add(label);
      labels.push(label);
    }
    const { merged, ranges } = mergeWithRanges(items);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, newMaterial(st.color, 1, materials, { emissive: st.color, emissiveIntensity: 0.5 }));
    mesh.userData = { ranges, layer: layerName };
    group.add(mesh);
    pickables.push(mesh);
  }
}

export async function buildModelLayer(model: Model, floorHeight: number, glb: ArrayBuffer, makeLabel?: MakeLabel): Promise<Layer> {
  const gltf = await gltfLoader.parseAsync(glb, "");
  const group = new THREE.Group();
  const materials: THREE.Material[] = [];
  const pickables: THREE.Mesh[] = [];
  const hideables: THREE.Object3D[] = [];
  const used: { color: number; label: string }[] = [];
  gltf.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const type = (o.userData.type as string) ?? o.name;
    const st = MODEL_STYLES[type] ?? MODEL_STYLES.room;
    o.geometry.computeVertexNormals();
    (o.material as THREE.Material).dispose();
    o.material = newMaterial(st.color, st.opacity, materials);
    o.userData = { ranges: [{ start: 0, name: null, label: st.label }], layer: model.label };
    if (st.hideable) hideables.push(o);
    else pickables.push(o);
    used.push({ color: st.color, label: st.label });
  });
  group.add(gltf.scene);
  const labels: CSS2DObject[] = [];
  if (model.pois?.length && makeLabel) {
    const poiStyles = new Map<string, Style>();
    addPois(model.pois, group, materials, labels, pickables, poiStyles, model.label, makeLabel);
    used.push(...poiStyles.values());
  }
  const order = model.alignLevel ?? model.baseY / floorHeight;
  return {
    id: model.id,
    label: model.label,
    order,
    group,
    materials,
    labels,
    pickables,
    hideables,
    place: (spread) => {
      group.position.y = model.alignLevel === null ? 0 : model.alignLevel * floorHeight * spread - model.baseY;
    },
    usedStyles: used,
  };
}

