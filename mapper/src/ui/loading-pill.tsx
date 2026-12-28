// The one loading indicator: a pill at the foot of the map, a spinner and WHAT is loading, so a slow layer reads as
// "loading" and a stuck one as stuck. Three sources feed it:
//   * MapLibre: every source with a visible layer that has tiles in flight (basemap, Wayback, Earth Engine, the
//     large model maps, which are drawn through the bigmap:// protocol), polled because MapLibre has no "busy" event
//     that also covers aborted and errored tiles;
//   * deck.gl: the layers whose `isLoaded` is false (the AlphaEarth tiles, the patch map), reported by the
//     `LoadWatch` widget on every redraw;
//   * the app's own work, passed in (`busy`): a model pass, a patch or its probabilities loading, a class mask read.
// It appears only after SHOW_AFTER_MS of continuous loading, so a fast pan does not flicker it.
// @deck.gl/widgets, not @deck.gl/core: a direct core import is a second pre-bundled copy under the vite dev server,
// which initialises luma.gl twice (a console error); the app already loads the widgets package.
import { LoadingWidget } from "@deck.gl/widgets";
import { useEffect, useRef, useState } from "react";
import type { Map as MaplibreMap } from "maplibre-gl";

const SHOW_AFTER_MS = 300;
const POLL_MS = 250;

/** A deck.gl widget with no UI of its own (deck.gl's LoadingWidget with its spinner switched off): it reports the
 *  ids of the layers still loading after every redraw. */
export class LoadWatch extends LoadingWidget {
  private last = "";
  constructor(private readonly report: (ids: string[]) => void) { super({ id: "loadwatch" }); }
  override onRenderHTML(): void { /* nothing to show: the pill is React's */ }
  override onRedraw(params: Parameters<LoadingWidget["onRedraw"]>[0]): void {
    const layers = (params as unknown as { layers: { id: string; isLoaded: boolean }[] }).layers;
    const ids = layers.filter((l) => !l.isLoaded).map((l) => l.id);
    const key = ids.join(",");
    if (key !== this.last) { this.last = key; this.report(ids); }
  }
}

/** A deck layer id -> what the user calls it (null: not worth naming). */
export function deckLayerName(id: string): string | null {
  if (id.startsWith("aef-zarr-layer")) return "AlphaEarth embeddings";
  if (id.startsWith("patch-")) return "model map";
  return null;
}

/** A MapLibre source id -> what the user calls it. */
function sourceName(id: string): string {
  if (id.startsWith("wayback")) return "Wayback imagery";
  if (id.startsWith("ee-")) return "Earth Engine layer";
  if (id.startsWith("big-map")) return "model map";
  if (id.startsWith("base-") || id === "labels") return "basemap";
  return "map tiles";
}

/** The sources with a visible layer that are still fetching tiles. */
function mapLoading(map: MaplibreMap | undefined | null): string[] {
  if (!map || !map.isStyleLoaded?.()) return map ? ["map style"] : [];
  const style = map.getStyle();
  const srcs = new Set<string>();
  for (const l of style.layers ?? []) {
    const src = (l as { source?: string }).source;
    if (!src || (l.layout as { visibility?: string } | undefined)?.visibility === "none") continue;
    srcs.add(src);
  }
  const out: string[] = [];
  for (const s of srcs) {
    try { if (!map.isSourceLoaded(s)) out.push(sourceName(s)); } catch { /* removed between the two calls */ }
  }
  return out;
}

export function LoadingPill({ getMap, deckLoading, busy }: {
  getMap: () => MaplibreMap | undefined | null;
  /** names of the deck layers still loading (from LoadWatch, through deckLayerName) */
  deckLoading: string[];
  /** the app's own work in progress, already named */
  busy: string[];
}) {
  const [fromMap, setFromMap] = useState<string[]>([]);
  useEffect(() => {
    const t = setInterval(() => {
      const now = mapLoading(getMap());
      setFromMap((prev) => (prev.join("|") === now.join("|") ? prev : now));
    }, POLL_MS);
    return () => clearInterval(t);
  }, [getMap]);
  const what = [...new Set([...busy, ...deckLoading, ...fromMap])];
  const loading = what.length > 0;
  const [shown, setShown] = useState(false);
  const since = useRef<number | null>(null);
  useEffect(() => {
    if (!loading) { since.current = null; setShown(false); return; }
    if (since.current === null) since.current = performance.now();
    const left = SHOW_AFTER_MS - (performance.now() - since.current);
    if (left <= 0) { setShown(true); return; }
    const t = setTimeout(() => setShown(true), left);
    return () => clearTimeout(t);
  }, [loading]);
  if (!shown || !loading) return null;
  return (
    <div id="loading-pill" data-testid="loading-pill" role="status" aria-live="polite">
      <span className="spin" aria-hidden="true" />
      <span>Loading {what.join(", ")}…</span>
    </div>
  );
}
