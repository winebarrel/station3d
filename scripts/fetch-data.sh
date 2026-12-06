#!/usr/bin/env bash
# 変換元のオープンデータを data-src/raw/ に取得する（合計 約 13MB）。
#   屋内地図: G空間情報センター（国土交通省、政府標準利用規約）
#   PLATEAU : 区ごとの CityGML ZIP（0.6〜2.1GB）から、地下街モデル 1 ファイルだけを HTTP Range で取り出す
#   OSM     : Overpass API で各駅のお店・出入口など（約 1.7MB）
set -euo pipefail
cd "$(dirname "$0")/.."
R=data-src/raw
mkdir -p "$R/indoor-shinjuku" "$R/indoor-tokyo" "$R/plateau"

# 新宿駅周辺屋内地図オープンデータ（令和2年度更新版）Shapefile
curl -fsSL -o "$R/indoor-shinjuku/shapefile.zip" \
  https://www.geospatial.jp/ckan/dataset/ecabe2e2-21a9-4a72-8dee-0b34e2c34fb6/resource/f78d039e-7bb6-4b6a-9f5f-2b5a39e309d6/download/shapefile.zip
# 東京駅周辺屋内地図オープンデータ（令和2年度更新版）Shapefile
curl -fsSL -o "$R/indoor-tokyo/shapefile.zip" \
  https://www.geospatial.jp/ckan/dataset/eb79c194-3f26-4c41-9b48-6664f4684ebc/resource/d441c885-6a15-476b-836d-cddd9a5fa006/download/shapefile.zip
for s in shinjuku tokyo; do
  rm -rf "$R/indoor-$s/x"
  python3 -I scripts/unzip_cp932.py "$PWD/$R/indoor-$s/shapefile.zip" "$PWD/$R/indoor-$s/x"
done

# PLATEAU 2025年度 地下街モデル（udx/ubld）
node scripts/fetch-zip-entry.mjs \
  https://assets.cms.plateau.reearth.io/assets/32/d726d2-f749-431e-9c0e-f7f9fad2cd3a/13116_toshima-ku_pref_2025_citygml_1_op.zip \
  udx/ubld/53394576_ubld_6697_op.gml "$R/plateau/toshima_53394576_ubld.gml"
node scripts/fetch-zip-entry.mjs \
  https://assets.cms.plateau.reearth.io/assets/48/e684f3-fb86-44d4-b7e3-a3d72d54582d/13113_shibuya-ku_pref_2025_citygml_1_op.zip \
  udx/ubld/53393596_ubld_6697_op.gml "$R/plateau/shibuya_53393596_ubld.gml"
node scripts/fetch-zip-entry.mjs \
  https://assets.cms.plateau.reearth.io/assets/d1/e11ec4-3ad6-4923-a441-32cbd7455dee/13101_chiyoda-ku_pref_2025_citygml_1_op.zip \
  udx/ubld/53394611_ubld_6697_op.gml "$R/plateau/chiyoda_53394611_ubld.gml"

# OpenStreetMap（ODbL）: 各駅の範囲にある、名前付きのお店・施設・出入口・改札
# Overpass API は混んでいると 502/504 を返すので、間隔を倍にしながら再試行する。
# User-Agent が curl の既定値だと 406 で拒否されるので、用途がわかる名前を付ける（ブラウザなどを装わないこと）。
# OSM は日々更新されるので、取り直すと目印の数が変わる。
mkdir -p "$R/osm"
overpass() {
  local out=$1 bbox=$2 wait=30
  local q="[out:json][timeout:60];(nwr[\"name\"][\"shop\"]($bbox);nwr[\"name\"][\"amenity\"]($bbox);nwr[\"name\"][\"railway\"~\"station|subway_entrance|train_station_entrance\"]($bbox);nwr[\"name\"][\"public_transport\"=\"station\"]($bbox);nwr[\"name\"][\"indoor\"]($bbox););out center tags;"
  for _ in 1 2 3 4 5; do
    if curl -fsS -m 120 -A 'station3d-data-fetch/0.1 (curl)' -o "$out.tmp" --data-urlencode "data=$q" https://overpass-api.de/api/interpreter \
      && [ "$(head -c 1 "$out.tmp")" = "{" ]; then
      mv "$out.tmp" "$out"; return 0
    fi
    echo "overpass: retry in ${wait}s" >&2; sleep "$wait"; wait=$((wait * 2))
  done
  rm -f "$out.tmp"; return 1
}
# 範囲は池袋・渋谷が PLATEAU の地下モデル、新宿・東京が屋内地図の外接矩形（南,西,北,東）
overpass "$R/osm/ikebukuro.json" 35.72805,139.70939,35.73137,139.71337
overpass "$R/osm/shibuya.json" 35.65835,139.69851,35.66133,139.70305
overpass "$R/osm/shinjuku.json" 35.68740,139.69653,35.69530,139.70374
overpass "$R/osm/tokyo.json" 35.66853,139.75729,35.68851,139.77059
