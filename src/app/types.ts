export type Point = [number, number];
export type Ring = Point[];

export interface Feature {
  name: string | null;
  /** 名前を OpenStreetMap から付けたとき "osm" */
  nameSource?: "osm";
  category: string;
  rings: Ring[];
}

export interface Opening {
  name: string | null;
  category: string;
  line: Point[];
}

/** 屋内地図由来の階（2D ポリゴンをビューアで押し出す） */
export interface Floor {
  id: string;
  /** 地上階 = 0, B1 = -1, 2F = 1 */
  level: number;
  elevation: number;
  outline: Ring[][];
  outdoor?: Ring[][];
  spaces: Feature[];
  fixtures: Feature[];
  openings: Opening[];
  drawings?: Point[][];
}

/** モデルに重ねる目印（OpenStreetMap 由来） */
export interface Poi {
  kind: "entrance" | "gate" | "shop" | "landmark";
  name: string;
  /** glb と同じローカル座標 [x=東, y=地表からの高さ, z=南]（m） */
  position: [number, number, number];
}

/** PLATEAU 由来の 3D モデル（GLB） */
export interface Model {
  id: string;
  label: string;
  url: string;
  /** モデル内の床面の高さの中央値（m） */
  baseY: number;
  /** この階の床に合わせて配置する。null なら地表 = 0 の実高さで置く */
  alignLevel: number | null;
  pois?: Poi[];
}

/** データの出典。各データの利用規約が求める「出典」と「加工して作成」の表示に使う */
export interface Credit {
  /** 決まった文言の権利表示（OpenStreetMap など）。あればこれと URL だけを出す */
  notice?: string;
  /** 利用規約が指定する出典の記載（無ければ title から作る） */
  source?: string;
  title: string;
  publisher: string;
  url: string;
  license: string;
  licenseUrl: string;
}

export interface Station {
  id: string;
  name: string;
  note: string | null;
  origin: { lon: number; lat: number };
  floorHeight: number;
  credits: Credit[];
  floors: Floor[];
  models: Model[];
}

export interface StationSummary {
  id: string;
  name: string;
  note: string | null;
}
