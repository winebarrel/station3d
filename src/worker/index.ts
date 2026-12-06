// /api/* だけを処理し、それ以外は静的アセット（dist/）を返す。
// 駅データは今は静的アセットとして同梱している。データが大きくなったら R2 から返すように差し替える。
interface Env {
  ASSETS: Fetcher;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/api/stations") {
      return revalidate(await fromAssets(req, env, "/data/stations/index.json"));
    }

    const m = url.pathname.match(/^\/api\/stations\/([\w-]+)$/);
    if (m) {
      const res = await fromAssets(req, env, `/data/stations/${m[1]}.json`);
      if (res.status === 304) return revalidate(res);
      if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
        return json({ error: "station not found" }, 404);
      }
      return revalidate(res);
    }

    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler<Env>;

// ブラウザの If-None-Match などをそのまま渡し、変わっていなければ 304 を返せるようにする
function fromAssets(req: Request, env: Env, path: string): Promise<Response> {
  return env.ASSETS.fetch(new Request(new URL(path, req.url), req));
}

// 駅データはデプロイのたびに形式が変わりうる。ブラウザが古いデータを使い続けると、新しい画面の JS と
// 合わずに壊れるので、静的アセットと同じく毎回 ETag で更新を確かめさせる（変わっていなければ 304 で軽い）。
function revalidate(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "public, max-age=0, must-revalidate");
  return out;
}
