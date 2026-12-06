# station3d

駅構内を 3D で見るビューア。Three.js の SPA を Cloudflare Workers（Static Assets）で配信する。

収録駅: 池袋・新宿・渋谷・東京

| 駅 | データ | 内容 |
|---|---|---|
| 新宿 | 屋内地図オープンデータ ＋ OpenStreetMap | B3〜4F。JR・私鉄・地下鉄・地下街など 16 施設。一部のお店の名前は OSM |
| 東京 | 屋内地図オープンデータ ＋ PLATEAU ＋ OpenStreetMap | B2〜1F（丸の内側のビル群を含む）＋ B1 地下通路の 3D。一部のお店の名前は OSM |
| 池袋 | PLATEAU 地下街モデル ＋ OpenStreetMap | B1 地下通路のみ。出入口・改札・お店・駅と周辺の建物の目印 |
| 渋谷 | PLATEAU 地下街モデル ＋ OpenStreetMap | 駅周辺の B1〜B3 地下のみ。出入口・お店・駅と周辺の建物の目印 |

池袋・渋谷には駅構内の屋内地図が公開されていないので、PLATEAU の地下街モデルだけを使っている。ホームや駅舎は含まない。

## 構成

```
stations.config.json       駅ごとの入力データと出典
scripts/fetch-data.sh      変換元のオープンデータを data-src/raw/ に取得
scripts/build-stations.mjs 変換して public/data/stations/ に出力（<id>.json, <id>.glb, index.json）
scripts/lib/indoor.mjs     屋内地図（Shapefile）の読み込み
scripts/lib/plateau.mjs    PLATEAU（CityGML）の LOD4 ポリゴンの読み込み
scripts/lib/osm.mjs        OpenStreetMap（Overpass の JSON）から、PLATEAU に重ねる目印と、屋内地図の部屋に付けるお店の名前を選ぶ
scripts/lib/glb.mjs        GLB の書き出し
src/app/scene.ts           駅データから three.js のシーンを組み立てる
src/app/main.ts            画面と操作
src/worker/index.ts        /api/stations, /api/stations/:id を返す Worker
test/scene.test.ts         全駅のシーンを組み立てて確かめる
```

## 使い方

```sh
npm install
./scripts/fetch-data.sh   # 生データの取得（約 14MB。変換済みデータは public/ にあるので、作り直すときだけ）
npm run data              # 変換
npm test
npm run dev               # Vite 単体（/api は静的ファイルに読み替え）
npm run preview           # ビルドして wrangler dev（http://localhost:8787）
```

## データの扱い

- 屋内地図の階は `Floor` の `ordinal` で決める。0（グランドレベル＝1F 屋外）と 1（1F）は同じ高さなので、まとめて「1F」にしている。
- 屋内地図の空間カテゴリ（B001〜B030）は、データセットの「地物凡例」に従って色分けする（`scripts/lib/indoor.mjs` の `SPACE_CATEGORIES`）。凡例に無い B015・B017・B026 は「その他」扱い。
- PLATEAU は床面の高さがなだらかに変わるので階に分けず、実際の高さのまま表示する。地表の高さはモデルの最高点としている（`stations.config.json` の `groundZ` で上書きできる）。
- 東京駅の PLATEAU モデルは、床面の高さの中央値を屋内地図の B1 に合わせて配置している（`alignLevel`）。
- 新宿・東京の屋内地図には、お店の部屋はあっても名前が無い。OpenStreetMap のお店のうち、地下か 1F（level <= 0）の階が付いていて、その階の名前の無い商業施設などの部屋の中にあるものの名前を付ける（`stations.config.json` の `names`、名前を付けた部屋は `nameSource: "osm"`）。2F 以上は、日本の OSM で 1F を level=0 と書くか 1 と書くかが揃っていないので使わない。別々のお店が 2 つ以上入る部屋（店舗をまとめた区画）と、地下街・百貨店そのものの点も使わない。
- 池袋・渋谷の目印は OpenStreetMap から選ぶ（`stations.config.json` の `pois`）。出入口はモデルの範囲から 20m 以内のものを地表に置く。駅（鉄道会社ごと）と、駅ビル・百貨店・地下街などの商業施設は、モデルの範囲から 100m 以内のものを方向の目安として地表に置く（地下の階だけが付いていて床の真上にある地下街は、その床に置く）。OSM のタグが誤っているか足りない要素は、`pois.overrides` で要素ごとに表示名や種類を直す（池袋の東武の駅と東武百貨店）。改札は床の真上にあるものを、いちばん上の床（地下の階が付いていればその階）に置く。お店は地下の階（level < 0）が付いていて床の真上にあるものだけを使う。OSM の地下のお店は階が付いていないものが多く、地上の店と区別できないため。

## 出典と権利表示

出典は `stations.config.json` の `credit` に書き、次の 2 か所に出す。

- ビューアのパネル: 駅ごとに、利用規約の記載例どおりの「出典：…」「「データ名」（国土交通省）（URL）を加工して作成」と、国土交通省が作成したものではない旨
- `/credits`（`scripts/build-credits.mjs` がビルド時に生成）: 全データの出典・利用条件、加工の内容、免責、three.js の MIT ライセンス全文

| データ | 利用条件 |
|---|---|
| 新宿駅・東京駅周辺屋内地図オープンデータ（令和2年度更新版） | 各データセットの利用規約（政府標準利用規約 第2.0版準拠、CC BY 4.0 互換、商用可） |
| 3D都市モデル（Project PLATEAU）2025年度 | PLATEAU Site Policy（公共データ利用規約 第1.0版準拠、CC BY 4.0 互換） |
| OpenStreetMap（池袋・渋谷の目印、新宿・東京のお店の名前） | ODbL 1.0。「© OpenStreetMap contributors」を表示。駅データの OSM 由来の部分は ODbL で提供 |
| three.js | MIT License |

## ライセンス

- コード（`src/`、`scripts/`、`test/` など）: [CC0 1.0](LICENSE)
- データ（`public/data/`、`public/credits.html`）: LICENSE の対象外。各データの利用条件に従う
  - 屋内地図オープンデータ・PLATEAU 由来の部分: 上の表の利用規約（出典の表示が必要）
  - OpenStreetMap 由来の部分（池袋・渋谷の目印 `pois`、新宿・東京の `nameSource: "osm"` の名前）: ODbL 1.0
