import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";

/** The `onnxruntime-web/webgpu` module, loaded on first use. */
export type Ort = typeof import("onnxruntime-web/webgpu");

let ortPromise: Promise<Ort> | null = null;

/** The execution provider in use. "cpu-fallback" is a browser that offered a WebGPU adapter whose
 *  session or device then failed: from then on, for the rest of the session, the models run on the
 *  WebAssembly CPU provider. */
export type Backend = "webgpu" | "cpu" | "cpu-fallback";

let backend: Backend | null = null;
const listeners = new Set<(b: Backend) => void>();

export function currentBackend(): Backend | null {
  return backend;
}

/** Subscribe to backend changes; returns the unsubscribe. */
export function onBackendChange(fn: (b: Backend) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** WebGPU failed after it was chosen: use the CPU for the rest of the session. */
export function demoteToCpu(reason: unknown): void {
  if (backend === "cpu-fallback" || backend === "cpu") return;
  console.warn("WebGPU failed; falling back to the WebAssembly CPU provider:", reason);
  backend = "cpu-fallback";
  for (const fn of listeners) fn(backend);
}

let webGpuPromise: Promise<boolean> | null = null;

/** Whether this browser offers WebGPU with a usable adapter (asked once). */
export function supportsWebGpu(): Promise<boolean> {
  webGpuPromise ??= (async () => {
    if (!("gpu" in navigator)) {
      return false;
    }
    try {
      return (await navigator.gpu.requestAdapter()) !== null;
    } catch {
      return false;
    }
  })();
  return webGpuPromise;
}

/** The backend ONNX Runtime will use / is using. Decided once, from the adapter probe. */
export async function backendName(): Promise<Backend> {
  if (backend === null) {
    const gpu = await supportsWebGpu();
    backend ??= gpu ? "webgpu" : "cpu";
  }
  return backend;
}

/**
 * Load ONNX Runtime Web with its WebGPU execution provider, once.
 *
 * The JavaScript is a dynamic import, so the RGB view loads without it. The
 * WebAssembly binary (29 MB, 7 MB compressed) is served by Vite from the
 * npm package and fetched when the first session is created.
 */
export function loadOrt(): Promise<Ort> {
  if (!ortPromise) {
    ortPromise = (async () => {
      // Local patch: fall back to the WebAssembly CPU backend when there is no WebGPU.
      // The models are a 64-band dot product per pixel, so the CPU is fast enough.
      await backendName();
      const ort = await import("onnxruntime-web/webgpu");
      // Threads need cross-origin isolation; without it, one thread.
      ort.env.wasm.numThreads = globalThis.crossOriginIsolated
        ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      console.info(`ONNX Runtime backend: ${backend}`);
      ort.env.wasm.wasmPaths = { wasm: wasmUrl };
      return ort;
    })();
    ortPromise.catch(() => {
      ortPromise = null;
    });
  }
  return ortPromise;
}
