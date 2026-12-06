// 経緯度 → 駅を原点にしたローカルのメートル座標（x = 東, y = 北）。
// 駅の範囲（数 km）なら正距円筒の近似で十分。
export function makeProjector(origin) {
  const kx = 111320 * Math.cos((origin.lat * Math.PI) / 180);
  const ky = 110574;
  const round = (v) => Math.round(v * 100) / 100;
  return {
    xy: (lon, lat) => [round((lon - origin.lon) * kx), round((lat - origin.lat) * ky)],
  };
}

export class BBox {
  minLon = Infinity;
  minLat = Infinity;
  maxLon = -Infinity;
  maxLat = -Infinity;
  add(lon, lat) {
    if (lon < this.minLon) this.minLon = lon;
    if (lon > this.maxLon) this.maxLon = lon;
    if (lat < this.minLat) this.minLat = lat;
    if (lat > this.maxLat) this.maxLat = lat;
  }
  merge(b) {
    this.add(b.minLon, b.minLat);
    this.add(b.maxLon, b.maxLat);
  }
  get empty() {
    return this.minLon === Infinity;
  }
  center() {
    return { lon: (this.minLon + this.maxLon) / 2, lat: (this.minLat + this.maxLat) / 2 };
  }
}
