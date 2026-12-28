// zarrita's own zstd decoder makes functions out of strings, which the page's policy refuses (map_app.html has no
// 'unsafe-eval'). This one is plain WebAssembly, and already here for GeoTIFFs. Imported before any array is opened.
import { registry } from "zarrita";
import { ZSTDDecoder } from "zstddec";

const decoder = new ZSTDDecoder();
let started: Promise<void> | null = null;
registry.set("zstd", async () => {
  await (started ??= decoder.init());
  return {
    fromConfig: () => ({
      kind: "bytes_to_bytes" as const,
      encode: () => { throw new Error("this page only reads"); },
      decode: (bytes: Uint8Array) => decoder.decode(bytes),
    }),
  } as never;
});
