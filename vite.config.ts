import { defineConfig, type Plugin } from "vite";

// `vite` 単体で開発するとき用に、Worker の /api/* を静的ファイルへ読み替える。
const devApi = (): Plugin => ({
  name: "dev-api",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url === "/api/stations") req.url = "/data/stations/index.json";
      else {
        const m = req.url?.match(/^\/api\/stations\/([\w-]+)$/);
        if (m) req.url = `/data/stations/${m[1]}.json`;
      }
      next();
    });
  },
});

export default defineConfig({
  plugins: [devApi()],
  build: { outDir: "dist", emptyOutDir: true },
});
