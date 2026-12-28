// ZSTD-compressed GeoTIFFs. Imported wherever one is decoded: the page and the decode worker each have their own geotiff.js.
import { addDecoder } from "geotiff";
import { ZSTDDecoder } from "zstddec";

// geotiff.js 2.1 has no ZSTD (compression 50000), which GDAL and terra write when asked. Its decoder
// contract is one method, `decode(fileDirectory, buffer)`. The class maps carry no predictor; the probability
// files carry horizontal differencing (PREDICTOR=2), undone here after zstd. Floating-point prediction (3) is
// refused rather than drawn wrong.
const zstd = new ZSTDDecoder();
interface TiffDir { Predictor?: number; TileWidth?: number; TileLength?: number; ImageWidth?: number; ImageLength?: number; RowsPerStrip?: number; BitsPerSample?: ArrayLike<number> | number; SamplesPerPixel?: number; PlanarConfiguration?: number }
class ZstdDecoder {
  async decode(dir: TiffDir, buffer: ArrayBuffer): Promise<ArrayBuffer> {
    const pred = dir.Predictor ?? 1;
    if (pred !== 1 && pred !== 2) throw new Error(`ZSTD with predictor ${pred} is not supported`);
    await zstd.init();
    // The block's decoded size, passed explicitly: a frame written without its content size otherwise leaves the
    // decoder guessing, and a wrong guess is a crashed tab, not an error (seen on gdal_translate output).
    // geotiff.js gives the per-sample tags as typed arrays (Uint16Array), not Arrays
    const bps = dir.BitsPerSample;
    const bits = typeof bps === "number" ? bps : Number(bps?.[0] ?? 8);
    const spp = dir.PlanarConfiguration === 2 ? 1 : (dir.SamplesPerPixel ?? 1);
    const w = dir.TileWidth ?? dir.ImageWidth ?? 0, rows = dir.ImageLength ?? 0;
    // "All in one strip" may be written as 2^32 - 1 rows, or by leaving the tag out.
    const h = dir.TileLength ?? Math.min(dir.RowsPerStrip ?? rows, rows);
    const size = Math.ceil((w * bits * spp) / 8) * h;
    const out = zstd.decode(new Uint8Array(buffer), size);       // already a fresh copy off the wasm heap
    const buf = out.byteOffset === 0 && out.byteLength === out.buffer.byteLength ? out.buffer as ArrayBuffer : out.slice().buffer;
    if (pred === 2) undoHorizontal(buf, w, h, spp, bits);
    return buf;
  }
}
/** TIFF predictor 2: each sample was stored as its difference from the one `spp` to its left in the same row. */
function undoHorizontal(buf: ArrayBuffer, w: number, h: number, spp: number, bits: number): void {
  const a = bits === 8 ? new Uint8Array(buf) : bits === 16 ? new Uint16Array(buf) : bits === 32 ? new Uint32Array(buf) : null;
  if (!a) throw new Error(`predictor 2 with ${bits}-bit samples is not supported`);
  const row = w * spp;
  for (let r = 0; r < h; r++) {
    const o = r * row;
    for (let i = o + spp, e = o + row; i < e; i++) a[i] = a[i]! + a[i - spp]!;   // typed arrays wrap, as the encoder did
  }
}
addDecoder(50000, async () => ZstdDecoder);
