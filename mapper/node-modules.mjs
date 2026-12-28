// Where the packages are: beside this file after `npm ci`, or wherever MAPPER_NODE_MODULES says (a network drive
// without symlinks cannot hold a node_modules, so it can live in a local cache instead).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
const own = path.join(HERE, "node_modules");
export const NM = process.env.MAPPER_NODE_MODULES || own;
export const EXTERNAL = NM !== own;
if (!fs.existsSync(path.join(NM, "vite")))
  throw new Error(`No packages in ${NM}. Run "npm ci" in mapper/ first.`);
