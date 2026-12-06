#!/usr/bin/env node
// stations.config.json の出典と、同梱するライブラリのライセンスから public/credits.html を作る。
// three.js の著作権表示はビルドで消えるので、MIT ライセンスの条件（著作権表示と許諾文の同梱）をここで満たす。
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("stations.config.json", "utf8"));
const threeLicense = fs.readFileSync("node_modules/three/LICENSE", "utf8").trim();
const threeVersion = JSON.parse(fs.readFileSync("node_modules/three/package.json", "utf8")).version;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const link = (url, text = url) => `<a href="${esc(url)}">${esc(text)}</a>`;

function creditHtml(c) {
  if (c.notice) {
    return `<p>${esc(c.notice)}（${link(c.url)}）</p><p class="license">利用条件: ${link(c.licenseUrl, c.license)}。駅データ（/api/stations/:id）のうち OpenStreetMap 由来の部分（目印の pois と、nameSource が osm の部屋の名前）は、同じ ODbL 1.0 で提供します。</p>`;
  }
  const edited = `「${esc(c.title)}」（${esc(c.publisher)}）（${link(c.url)}）を加工して作成`;
  const lines = c.source ? [`出典：${esc(c.source)}`, edited] : [`出典：${edited}`];
  return `${lines.map((l) => `<p>${l}</p>`).join("")}<p class="license">利用条件: ${link(c.licenseUrl, c.license)}</p>`;
}

const stations = config
  .map((st) => `<section><h3>${esc(st.name)}</h3>${st.note ? `<p class="note">${esc(st.note)}</p>` : ""}${st.sources.flatMap((s) => [s.credit, ...[s.pois, s.names].filter(Boolean).map((x) => x.credit)]).map(creditHtml).join("")}</section>`)
  .join("\n");

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>クレジット・ライセンス | 駅構内 3D ビューア</title>
<style>
  :root { color-scheme: dark; font-family: system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif; }
  body { margin: 0 auto; max-width: 760px; padding: 24px 16px 48px; background: #11151c; color: #e6e9ef; line-height: 1.7; font-size: 14px; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 32px; border-bottom: 1px solid #2c3440; } h3 { font-size: 14px; margin-bottom: 4px; }
  p { margin: 4px 0; overflow-wrap: anywhere; } a { color: #9cc3ff; }
  .note, .license { color: #8a93a3; font-size: 12px; }
  ul { padding-left: 1.4em; } pre { white-space: pre-wrap; font-size: 12px; background: #1a2029; padding: 12px; border-radius: 6px; }
</style>
</head>
<body>
<p><a href="/">← ビューアに戻る</a></p>
<h1>クレジット・ライセンス</h1>

<h2>このサイトについて</h2>
<ul>
  <li>国や地方公共団体が公開しているオープンデータを加工し、駅構内を 3D で表示するビューアです。</li>
  <li>本サイトは国土交通省、地方公共団体、鉄道事業者、各施設の管理者、OpenStreetMap Foundation が作成・運営するものではありません。</li>
  <li>表示は元データの作成時点のもので、現在の構内とは異なる場合があります。部屋の高さなどは表示用に設定した値で、実際の寸法ではありません。経路案内や避難など、正確さが必要な用途には使わないでください。</li>
</ul>

<h2>データの出典</h2>
${stations}

<h2>加工の内容</h2>
<ul>
  <li>屋内地図オープンデータ: 施設ごとのデータを駅単位にまとめ、階（Floor の ordinal）を揃えました。空間の種別ごとに色と高さを付けて立体化しています。</li>
  <li>3D都市モデル（PLATEAU）: 地下街モデルの LOD4 の面を三角形に分割し、glTF に変換しました。高さはモデルの最高点を地表とみなした相対値にしています。</li>
  <li>OpenStreetMap（新宿・東京のお店の名前）: 地下と 1F のお店のうち、階が付いていて屋内地図の商業施設などの部屋の中にあるものの名前を、その部屋に付けました。OSM に登録されていないお店や、階が付いていないお店の部屋は名前がありません。</li>
  <li>OpenStreetMap（池袋・渋谷の目印）: 地下モデルの周辺にある出入口・改札・駅・商業施設と、地下の階が付いたお店を選び、PLATEAU の床の高さか地表に置きました。高さは推定で、OSM に登録されていないお店は表示されません。</li>
</ul>

<h2>ソフトウェア</h2>
<h3>three.js ${esc(threeVersion)}</h3>
<pre>${esc(threeLicense)}</pre>
</body>
</html>
`;

fs.writeFileSync("public/credits.html", html);
console.log("wrote public/credits.html");
