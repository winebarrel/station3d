import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { buildFloorLayer, buildModelLayer, hex, pickFromRanges, type Layer, type PickRange } from "./scene";
import type { Credit, Station, StationSummary } from "./types";

// ---- three.js の基本セットアップ ----
const container = document.getElementById("viewer")!;
const renderer = new THREE.WebGLRenderer({ antialias: true });
// スマホの高解像度画面（3x など）でそのまま描くと重いので 2 までにする
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.style.position = "absolute";
labelRenderer.domElement.style.inset = "0";
labelRenderer.domElement.style.pointerEvents = "none";
container.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x11151c);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(80, 150, 60);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 20000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  renderer.setSize(w, h);
  labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

function makeLabel(text: string) {
  const el = document.createElement("div");
  el.className = "label";
  el.textContent = text;
  return new CSS2DObject(el);
}

// ---- 状態と UI ----
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stationSelect = $<HTMLSelectElement>("station");
const floorsEl = $("floors");
const spreadEl = $<HTMLInputElement>("spread");
const labelsEl = $<HTMLInputElement>("labels");
const ceilingEl = $<HTMLInputElement>("ceiling");
const tooltip = $("tooltip");
const loading = $("loading");

let station: Station | null = null;
let layers: Layer[] = [];
let activeLayer: string | null = null; // null = 全階
let grid: THREE.GridHelper | null = null;
let sceneRadius = 1000; // 表示中の駅の大きさ（クリップ面の計算に使う）
let loadSeq = 0;

function layout() {
  const spread = Number(spreadEl.value);
  for (const l of layers) l.place(spread);
}

function applyFocus() {
  for (const l of layers) {
    const on = activeLayer === null || l.id === activeLayer;
    for (const m of l.materials) m.opacity = (m.userData.baseOpacity as number) * (on ? 1 : 0.06);
    // ラベルは選んだ階だけに出す。階が 1 つしかない駅（池袋・渋谷）では「全階」でも出す
    const showLabels = labelsEl.checked && (activeLayer === l.id || layers.length === 1);
    for (const lb of l.labels) lb.element.classList.toggle("dim", !showLabels);
    for (const h of l.hideables) h.visible = ceilingEl.checked;
  }
  for (const b of floorsEl.querySelectorAll("button")) b.classList.toggle("active", b.dataset.layer === (activeLayer ?? ""));
}

function renderFloorButtons() {
  const add = (text: string, id: string | null) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.dataset.layer = id ?? "";
    b.onclick = () => { activeLayer = id; applyFocus(); };
    return b;
  };
  floorsEl.replaceChildren(
    add("全階", null),
    ...[...layers].sort((a, b) => b.order - a.order).map((l) => add(l.label, l.id)),
  );
}

function renderLegend() {
  const seen = new Map<string, number>();
  for (const l of layers) for (const s of l.usedStyles) seen.set(s.label, s.color);
  $("legend").replaceChildren(...[...seen].map(([label, color]) => {
    const s = document.createElement("span");
    const i = document.createElement("i");
    i.style.background = hex(color);
    s.append(i, label);
    return s;
  }));
}

// 利用規約の記載例どおりに「出典：…」と「「データ名」（公開者）（URL）を加工して作成」を出す
function creditLines(c: Credit): HTMLElement[] {
  const link = document.createElement("a");
  link.href = c.url;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = c.url;
  if (c.notice) {
    // OpenStreetMap は決まった文言（© OpenStreetMap contributors）と著作権ページへのリンクを出す
    const p = document.createElement("p");
    p.append(`目印：${c.notice}（`, link, "）");
    return [p];
  }
  const edited = document.createElement("p");
  edited.append(`${c.source ? "" : "出典："}「${c.title}」（${c.publisher}）（`, link, "）を加工して作成");
  if (!c.source) return [edited];
  const source = document.createElement("p");
  source.textContent = `出典：${c.source}`;
  return [source, edited];
}

function renderMeta(st: Station) {
  const note = $("note");
  note.hidden = !st.note;
  note.textContent = st.note ?? "";
  $("attribution").replaceChildren(...st.credits.flatMap(creditLines));
  $("spread-row").hidden = st.floors.length < 2;
  $("ceiling-row").hidden = st.models.length === 0;
}

function frame() {
  const box = new THREE.Box3();
  for (const l of layers) box.expandByObject(l.group);
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  sceneRadius = size.length() / 2;
  controls.target.copy(center);
  camera.position.copy(center).add(new THREE.Vector3(0.6, 0.55, 0.75).multiplyScalar(size.length() * 0.75));
  controls.update();

  if (grid) { scene.remove(grid); grid.dispose(); grid = null; }
  if (station && station.floors.length === 0) {
    // 地下だけのモデルには地表の目安を出す
    const extent = Math.ceil(Math.max(size.x, size.z) / 50) * 50 + 100;
    grid = new THREE.GridHelper(extent, extent / 10, 0x3a4658, 0x252d38);
    grid.position.set(center.x, 0, center.z);
    scene.add(grid);
  }
}

function disposeLayers() {
  for (const l of layers) {
    scene.remove(l.group);
    l.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
      if (o instanceof CSS2DObject) o.element.remove();
    });
    l.materials.forEach((m) => m.dispose());
  }
  layers = [];
}

async function loadStation(id: string) {
  const seq = ++loadSeq;
  loading.hidden = false;
  try {
    const res = await fetch(`/api/stations/${encodeURIComponent(id)}`, { cache: "no-cache" });
    if (!res.ok) throw new Error(`駅データを読み込めません: ${id} (${res.status})`);
    const st = (await res.json()) as Station;
    const built: Layer[] = st.floors.map((f) => buildFloorLayer(f, st.floorHeight, makeLabel));
    const glbs = await Promise.all(st.models.map(async (m) => {
      const r = await fetch(m.url);
      if (!r.ok) throw new Error(`モデルを読み込めません: ${m.url} (${r.status})`);
      return r.arrayBuffer();
    }));
    built.push(...(await Promise.all(st.models.map((m, i) => buildModelLayer(m, st.floorHeight, glbs[i], makeLabel)))));
    if (seq !== loadSeq) {
      // 読み込み中に別の駅が選ばれた
      built.forEach((l) => l.materials.forEach((m) => m.dispose()));
      return;
    }
    disposeLayers();
    station = st;
    layers = built;
    layers.forEach((l) => scene.add(l.group));
    activeLayer = null;
    renderMeta(st);
    layout();
    renderFloorButtons();
    renderLegend();
    applyFocus();
    frame();
    history.replaceState(null, "", `?station=${encodeURIComponent(id)}`);
  } finally {
    if (seq === loadSeq) loading.hidden = true;
  }
}

spreadEl.addEventListener("input", layout);
labelsEl.addEventListener("change", applyFocus);
ceilingEl.addEventListener("change", applyFocus);
stationSelect.addEventListener("change", () => loadStation(stationSelect.value).catch(showError));

// ---- 名称の表示（マウスはホバー、タッチはタップ）----
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function pickAt(clientX: number, clientY: number): string | null {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const targets = layers.filter((l) => activeLayer === null || l.id === activeLayer).flatMap((l) => l.pickables);
  const hit = raycaster.intersectObjects(targets, false)[0];
  const ranges = hit?.object.userData.ranges as PickRange[] | undefined;
  const r = ranges && hit.faceIndex != null ? pickFromRanges(ranges, hit.faceIndex) : undefined;
  if (!hit || !r) return null;
  return `${hit.object.userData.layer}  ${r.name ? `${r.name}（${r.label}）` : r.label}`;
}

let hideTimer = 0;
function showTooltip(text: string | null, x: number, y: number) {
  clearTimeout(hideTimer);
  if (!text) { tooltip.hidden = true; return; }
  tooltip.hidden = false;
  tooltip.textContent = text;
  // 画面の端からはみ出さないようにする
  const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
  tooltip.style.left = `${Math.max(8, Math.min(x + 12, window.innerWidth - w - 8))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(y + 12, window.innerHeight - h - 8))}px`;
}

renderer.domElement.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") showTooltip(pickAt(e.clientX, e.clientY), e.clientX, e.clientY);
});
renderer.domElement.addEventListener("pointerleave", (e) => {
  if (e.pointerType === "mouse") showTooltip(null, 0, 0);
});

// タップ判定: 指 1 本で、ほとんど動かさずに離したとき
const touches = new Map<number, { x: number; y: number }>();
let multiTouch = false;
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size > 1) multiTouch = true;
});
const endTouch = (e: PointerEvent, cancelled: boolean) => {
  const start = touches.get(e.pointerId);
  touches.delete(e.pointerId);
  const wasMulti = multiTouch;
  if (touches.size === 0) multiTouch = false;
  if (!start || cancelled || wasMulti) return;
  if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;
  showTooltip(pickAt(e.clientX, e.clientY), e.clientX, e.clientY);
  hideTimer = window.setTimeout(() => (tooltip.hidden = true), 3000);
};
renderer.domElement.addEventListener("pointerup", (e) => e.pointerType !== "mouse" && endTouch(e, false));
renderer.domElement.addEventListener("pointercancel", (e) => e.pointerType !== "mouse" && endTouch(e, true));

// スマホでは詳細設定を折りたたむ
const panel = $("panel");
const toggle = $<HTMLButtonElement>("panel-toggle");
toggle.addEventListener("click", () => {
  const open = panel.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(open));
});

function showError(err: unknown) {
  console.error(err);
  loading.hidden = false;
  loading.textContent = String(err instanceof Error ? err.message : err);
}

// ---- 起動 ----
async function main() {
  const list = (await (await fetch("/api/stations", { cache: "no-cache" })).json()) as StationSummary[];
  stationSelect.replaceChildren(...list.map((s) => new Option(s.name, s.id)));
  const wanted = new URLSearchParams(location.search).get("station");
  const first = list.find((s) => s.id === wanted) ?? list[0];
  if (!first) return;
  stationSelect.value = first.id;
  await loadStation(first.id);
}

// 奥行きの精度は near に強く依存する（誤差 ≒ 距離² / (near × 2^24)）。near を固定の 0.5m にすると、
// 1km 規模の駅を引きで見たときに精度が 10cm 程度まで落ち、床と通路の面がチラつく。
// そこで near / far を注視点までの距離に合わせて変える。
function updateClipping() {
  const d = camera.position.distanceTo(controls.target);
  const near = THREE.MathUtils.clamp(d / 100, 0.1, 50);
  const far = d + sceneRadius * 3;
  if (Math.abs(near - camera.near) > 1e-4 || Math.abs(far - camera.far) > 1) {
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }
}

renderer.setAnimationLoop(() => {
  controls.update();
  updateClipping();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
});

main().catch(showError);
