// Builds the map mode into the static app: app/map_app.html, and everything it loads in app/map/. Both are committed,
// so nobody who only uses PlotCall needs Node. `npm run build` after changing anything in mapper/.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { EXTERNAL, HERE, NM } from "./node-modules.mjs";

const APP = path.resolve(HERE, "..", "app");
// By path, because with MAPPER_NODE_MODULES this file does not sit above its own packages.
const react = (await import(pathToFileURL(path.join(NM, "@vitejs", "plugin-react", "dist", "index.js")).href)).default;

const externalNodeModules = {
  name: "external-node-modules",
  enforce: "pre",
  async resolveId(id, importer, opts) {
    if (!EXTERNAL || !importer || !importer.startsWith(HERE) || importer.includes("/node_modules/")) return null;
    if (/^[./\0]/.test(id) || /^[a-z]+:/.test(id)) return null;
    return this.resolve(id, path.join(NM, ".package-lock.json"), { ...opts, skipSelf: true });
  },
};
/** Last build's hashed files go before this build's are written; nothing else in app/ is touched. */
const cleanMap = { name: "clean-map", apply: "build", buildStart() { fs.rmSync(path.join(APP, "map"), { recursive: true, force: true }); } };
/** The scripts that read the campaign are the app's own files: leave their tags alone. */
const plugins = [externalNodeModules, cleanMap, react()];

export default {
  root: HERE,
  base: "./",
  publicDir: "public",
  cacheDir: process.env.MAPPER_VITE_CACHE || path.join(NM, ".vite-mapper"),
  optimizeDeps: { include: ["geotiff", "proj4"] },
  plugins,
  worker: { format: "es", plugins: () => [externalNodeModules] },
  build: {
    outDir: APP, emptyOutDir: false, assetsDir: "map", chunkSizeWarningLimit: 6000,
    rollupOptions: { input: path.join(HERE, "map_app.html") },
  },
};
