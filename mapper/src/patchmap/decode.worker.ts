// The decode worker: a model map's GeoTIFFs are inflated and their posterior's max / arg-max computed here, off the
// main thread, so the map and the panels keep responding while a patch or its probabilities come in (load.ts posts
// the bytes; it decodes on the main thread itself if this worker cannot start).
import { decodeMap, decodeProbs } from "./decode.js";
import type { PatchMap } from "./load.js";
import type { Legend } from "./qml.js";

type Msg =
  | { id: number; kind: "map"; name: string; tif: ArrayBuffer; legend: Legend }
  | { id: number; kind: "probs"; p: Pick<PatchMap, "name" | "grid" | "legend" | "codes">; tif: ArrayBuffer };
const post = (m: unknown, transfer: ArrayBufferLike[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, [...new Set(transfer)] as Transferable[]);

self.onmessage = async (ev: MessageEvent<Msg>) => {
  const m = ev.data;
  try {
    if (m.kind === "map") {
      const r = await decodeMap(m.name, m.tif, m.legend);
      post({ id: m.id, ...r }, [r.codes.buffer]);
    } else {
      const probs = await decodeProbs(m.p as PatchMap, m.tif);
      post({ id: m.id, probs }, [...probs.bands.map((b) => b.buffer), probs.maxp.buffer, probs.arg.buffer]);
    }
  } catch (e) {
    post({ id: m.id, error: (e as Error).message });
  }
};
