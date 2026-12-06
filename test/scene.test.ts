// 変換済みの全駅データからシーンを組み立て、例外が出ないことと、形がおかしくないことを確かめる。
// 実行: npm test （public/data/stations/ に npm run data の出力が必要）
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { buildFloorLayer, buildModelLayer, pickFromRanges } from "../src/app/scene.ts";
import type { Station, StationSummary } from "../src/app/types.ts";

const DIR = path.resolve("public/data/stations");
const index: StationSummary[] = JSON.parse(fs.readFileSync(path.join(DIR, "index.json"), "utf8"));

// DOM の代わり（CSS2DObject が触るところだけ）
const fakeLabel = (text: string) =>
  new CSS2DObject({ textContent: text, style: {}, setAttribute() {}, classList: { toggle() {} }, remove() {} } as unknown as HTMLElement);

function assertFinite(obj: THREE.Object3D, where: string) {
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
    const pos = o.geometry.attributes.position.array as ArrayLike<number>;
    for (let i = 0; i < pos.length; i++) assert.ok(Number.isFinite(pos[i]), `${where}: NaN/Infinity in ${o.name || o.type}`);
  });
}

test("index に 4 駅がある", () => {
  assert.deepEqual(index.map((s) => s.id), ["ikebukuro", "shinjuku", "shibuya", "tokyo"]);
});

for (const s of index) {
  test(`${s.name} のシーンを組み立てられる`, async () => {
    const st: Station = JSON.parse(fs.readFileSync(path.join(DIR, `${s.id}.json`), "utf8"));
    // 各データの利用規約が求める出典（データ名・公開者・URL）がそろっている
    // 屋内地図・PLATEAU の出典はデータごとに 1 つ。OSM を使っていれば OSM の出典もある
    const osmUsed = st.models.some((m) => m.pois?.length) || st.floors.some((f) => f.spaces.some((x) => x.nameSource === "osm"));
    assert.equal(st.credits.filter((c) => !c.notice).length, (st.floors.length ? 1 : 0) + st.models.length, "データごとに出典がある");
    assert.equal(st.credits.some((c) => c.notice), osmUsed, "OSM を使っていれば OSM の出典がある");
    for (const c of st.credits) {
      assert.ok(c.title && c.publisher && c.license, "出典の項目がある");
      if (c.notice) assert.equal(c.notice, "© OpenStreetMap contributors");
      else assert.match(c.url, /^https:\/\/www\.geospatial\.jp\/ckan\/dataset\//);
    }
    assert.ok(st.floors.length + st.models.length > 0, "階かモデルがある");

    for (const f of st.floors) {
      const layer = buildFloorLayer(f, st.floorHeight, fakeLabel);
      assert.ok(layer.pickables.length > 0, `${f.id}: ホバーできる形がある`);
      assertFinite(layer.group, f.id);
      // 結合したメッシュの三角形数と、記録した範囲が合っている
      for (const m of layer.pickables) {
        const tris = m.geometry.attributes.position.count / 3;
        const ranges = m.userData.ranges;
        assert.equal(ranges[0].start, 0);
        assert.ok(ranges.at(-1).start < tris, `${f.id}: 範囲が三角形数を超えない`);
        assert.equal(pickFromRanges(ranges, tris - 1), ranges.at(-1));
      }
      // 名前付きの空間の数だけラベルがある（押し出せなかった形の分は減る）
      const named = f.spaces.filter((x) => x.name).length;
      assert.ok(layer.labels.length <= named && layer.labels.length >= named * 0.95, `${f.id}: labels ${layer.labels.length}/${named}`);
    }

    for (const m of st.models) {
      const file = path.join("public", m.url);
      const buf = fs.readFileSync(file);
      const layer = await buildModelLayer(m, st.floorHeight, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), fakeLabel);
      // 目印は 1 つずつラベルとホバーの範囲がある。地表より下か地表に立っていて、モデルの範囲から大きく外れない
      const pois = m.pois ?? [];
      assert.equal(layer.labels.length, pois.length, `${m.id}: 目印のラベル`);
      const poiRanges = layer.pickables.filter((p) => String(p.userData.ranges[0]?.label).endsWith("(OSM)")).reduce((s, p) => s + p.userData.ranges.length, 0);
      assert.equal(poiRanges, pois.length, `${m.id}: 目印のホバー範囲`);
      for (const p of pois) assert.ok(p.position[1] <= 0 && p.position[1] > -40, `${m.id}: ${p.name} の高さ ${p.position[1]}`);
      assertFinite(layer.group, m.id);
      const types = new Set<string>();
      layer.group.traverse((o) => { if (o instanceof THREE.Mesh) types.add(o.name); });
      assert.ok(types.has("floor") && types.has("wall"), `${m.id}: 床と壁がある (${[...types]})`);
      // 地下のモデルなので、地表(0)より下に収まっている。
      // 屋内地図の階に合わせて動かすモデルは、出口の階段が 1 階分まで上に出てもよい
      layer.place(1);
      // 目印のピンは地表から立つので除き、モデル本体だけで測る
      const box = new THREE.Box3();
      layer.group.updateMatrixWorld(true);
      layer.group.traverse((o) => {
        if (o instanceof THREE.Mesh && !String(o.userData.ranges?.[0]?.label).endsWith("(OSM)")) box.expandByObject(o, false);
      });
      const top = m.alignLevel === null ? 1 : st.floorHeight;
      assert.ok(box.max.y <= top, `${m.id}: 上端 ${box.max.y.toFixed(1)}m`);
      assert.ok(box.min.y > -60, `${m.id}: 下端 ${box.min.y.toFixed(1)}m`);
    }
  });
}
