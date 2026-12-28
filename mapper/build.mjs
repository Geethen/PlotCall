import path from "node:path";
import { pathToFileURL } from "node:url";
import { HERE, NM } from "./node-modules.mjs";

const { build } = await import(pathToFileURL(path.join(NM, "vite", "dist", "node", "index.js")).href);
await build({ configFile: path.join(HERE, "vite.config.mjs") });
