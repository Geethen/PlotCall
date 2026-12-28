// `tsc --noEmit`, told where the packages are when they are not in mapper/node_modules.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXTERNAL, HERE, NM } from "./node-modules.mjs";

let project = path.join(HERE, "tsconfig.json"), tmp = null;
if (EXTERNAL) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mapper-"));
  const { compilerOptions } = JSON.parse(fs.readFileSync(project, "utf8"));
  project = path.join(tmp, "tsconfig.json");
  fs.writeFileSync(project, JSON.stringify({
    compilerOptions: { ...compilerOptions, typeRoots: [path.join(NM, "@types"), NM], paths: {
      "react-map-gl/maplibre": [path.join(NM, "react-map-gl/dist/maplibre.d.ts")],
      "onnxruntime-web/webgpu": [path.join(NM, "onnxruntime-web/types.d.ts")],
      "@developmentseed/deck.gl-raster/gpu-modules": [path.join(NM, "@developmentseed/deck.gl-raster/dist/gpu-modules/index.d.ts")],
      "*": [path.join(NM, "@types/*"), path.join(NM, "*")],
    } },
    include: [path.join(HERE, "src")],
  }));
}
const r = spawnSync(process.execPath, [path.join(NM, "typescript", "bin", "tsc"), "--noEmit", "-p", project], { stdio: "inherit" });
if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
process.exit(r.status ?? 1);
