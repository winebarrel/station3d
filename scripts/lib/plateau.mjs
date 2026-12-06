// PLATEAU の地下街モデル（CityGML 2.0 + i-UR, udx/ubld/*.gml）から LOD4 のポリゴンを取り出す。
// 座標は EPSG:6697（緯度 経度 標高）。
import fs from "node:fs";
import { SaxesParser } from "saxes";
import { BBox } from "./geo.mjs";

// 最も近い祖先の意味要素 → 表示上の種類
const SEMANTIC = {
  "bldg:FloorSurface": "floor",
  "bldg:InteriorWallSurface": "wall",
  "bldg:CeilingSurface": "ceiling",
  "bldg:WallSurface": "shell", // 地下街の外殻
  "bldg:RoofSurface": "shell",
  "bldg:GroundSurface": "shell",
  "bldg:OuterFloorSurface": "floor",
  "bldg:OuterCeilingSurface": "ceiling",
  "bldg:ClosureSurface": null, // 仮想の閉じ面は描かない
  "bldg:Door": "door",
  "bldg:Window": "door",
  "bldg:IntBuildingInstallation": "installation",
  "bldg:BuildingInstallation": "installation",
  "bldg:BuildingFurniture": "installation",
  "bldg:Room": "room",
};

/**
 * @returns {{ bbox: BBox, minZ: number, maxZ: number, names: string[], polygons: {type: string, rings: number[][][]}[] }}
 *   rings の各点は [lon, lat, h]
 */
export function readPlateau(file) {
  const xml = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  const parser = new SaxesParser();
  const stack = [];
  const polygons = [];
  const names = [];
  const bbox = new BBox();
  let minZ = Infinity, maxZ = -Infinity;

  let poly = null; // { type, rings }
  let text = null;
  let inName = false;

  const semanticType = () => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const n = stack[i];
      if (/^bldg:lod[0-3]/.test(n)) return undefined; // LOD4 以外は使わない
      if (n in SEMANTIC) return SEMANTIC[n];
    }
    return undefined;
  };

  parser.on("opentag", (tag) => {
    stack.push(tag.name);
    if (tag.name === "gml:Polygon") {
      const type = semanticType();
      poly = type ? { type, rings: [] } : null;
    } else if (tag.name === "gml:posList" && poly) {
      text = "";
    } else if (tag.name === "gml:name" && stack.at(-2) === "grp:CityObjectGroup") {
      inName = true;
      text = "";
    }
  });
  parser.on("text", (t) => {
    if (text !== null) text += t;
  });
  parser.on("closetag", (tag) => {
    stack.pop();
    if (tag.name === "gml:posList" && poly && text !== null) {
      const v = text.trim().split(/\s+/).map(Number);
      const ring = [];
      for (let i = 0; i + 2 < v.length; i += 3) {
        const [lat, lon, h] = [v[i], v[i + 1], v[i + 2]];
        ring.push([lon, lat, h]);
        bbox.add(lon, lat);
        if (h < minZ) minZ = h;
        if (h > maxZ) maxZ = h;
      }
      poly.rings.push(ring);
      text = null;
    } else if (tag.name === "gml:Polygon") {
      if (poly && poly.rings.length) polygons.push(poly);
      poly = null;
    } else if (tag.name === "gml:name" && inName) {
      if (text.trim()) names.push(text.trim());
      inName = false;
      text = null;
    }
  });

  parser.write(xml).close();
  return { bbox, minZ, maxZ, names, polygons };
}
