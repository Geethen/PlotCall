/// <reference types="vite/client" />

// Side-effect stylesheet imports that go through package `exports` (TS cannot see them through the
// out-of-tree node_modules path mapping).
declare module "@deck.gl/widgets/stylesheet.css";
declare module "maplibre-gl/dist/maplibre-gl.css";
declare module "@developmentseed/deck.gl-raster/gpu-modules/colormaps.png" {
  const url: string;
  export default url;
}
declare module "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url" {
  const url: string;
  export default url;
}
