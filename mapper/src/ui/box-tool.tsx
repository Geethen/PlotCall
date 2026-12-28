// The box tool: a rectangle that starts centred on the screen, sized by dragging its edges or corners and
// moved by dragging its inside, whose 10 m cells are labelled as ONE polygon label (a box is a 4-vertex
// ring: `label/polygon.ts` enumerates its cells, `buildPolygonRecord` stores it, the exports read it).
// NEW (labeller): the deployed app has no such tool; the bar under the box is in the style of the Map controls
// card. The rectangle is anchored to the ground (lon/lat bounds, the map is north-up while it is on), so
// panning and zooming keep what it covers; the drag works in screen pixels and unprojects at the end.
import { useEffect, useRef, useState } from "react";
import type { MapRef } from "react-map-gl/maplibre";
import "./draw-toolbar.css";

/** west, south, east, north (degrees) */
export type BoxB = { w: number; s: number; e: number; n: number };
export const BOX_FRACTION = 0.4;
const MIN_PX = 12;

/** The map's free band between the left panel and the Map controls card (else the label panel), in map pixels.
 *  Falls back to the whole width when the window is too narrow to leave 160 px. */
export function freeBand(map: MapRef): [number, number] {
  const c = map.getContainer(), cr = c.getBoundingClientRect(), W = c.clientWidth;
  const leftEl = document.querySelector(".cp") as HTMLElement | null;
  const rightEl = (document.querySelector("#ctrl-right") ?? document.querySelector(".lp")) as HTMLElement | null;
  const x0 = leftEl ? leftEl.getBoundingClientRect().right - cr.left + 12 : 0;
  const x1 = rightEl ? rightEl.getBoundingClientRect().left - cr.left - 12 : W;
  return x1 - x0 < 160 ? [0, W] : [x0, x1];
}

/** Shift a box's longitudes by whole turns so its centre is in [-180, 180): MapLibre unprojects to lng outside
 *  that range on a wrapped copy of the world, and `utmEpsg` would then pick the wrong zone (as selectAt/addVertex
 *  wrap their clicks). Both edges move together, so the width is kept. */
export function wrapBox(b: BoxB): BoxB {
  const k = Math.round((b.w + b.e) / 2 / 360) * 360;
  return k ? { ...b, w: b.w - k, e: b.e - k } : b;
}

/** The initial box: BOX_FRACTION of the map's width and height, centred on the screen. The two side panels and the
 *  Map controls card sit over the map, so "the screen" here is what is left between them (`freeBand`), and the box
 *  is shrunk to 80% of that if 40% would not fit: a box that starts under a panel has handles nobody can reach. */
export function initialBox(map: MapRef): BoxB {
  const c = map.getContainer();
  const W = c.clientWidth, H = c.clientHeight;
  const [x0, x1] = freeBand(map);
  const free = x1 - x0;
  const w = Math.min(W * BOX_FRACTION, free * 0.8), h = H * BOX_FRACTION;
  const cx = x0 + free / 2, cy = H / 2;
  const sw = map.unproject([cx - w / 2, cy + h / 2]), ne = map.unproject([cx + w / 2, cy - h / 2]);
  return wrapBox({ w: sw.lng, s: sw.lat, e: ne.lng, n: ne.lat });
}
export const boxRing = (b: BoxB): [number, number][] => [[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n], [b.w, b.s]];

type R = { l: number; t: number; r: number; b: number };
const HANDLES = ["n", "s", "e", "w", "c ne", "c nw", "c se", "c sw"] as const;

export function BoxTool({ map, box, onBox, count, areaHa, tooBig, limit, masked, crossesSeam, onCommit, onCancel }: {
  map: MapRef; box: BoxB; onBox: (b: BoxB) => void; count: number; areaHa: number; tooBig: boolean; crossesSeam: boolean;
  /** the cell cap `tooBig` was judged against; `masked`: classifier mode, where only the cells it shows are labelled */
  limit: number; masked: boolean;
  onCommit: () => void; onCancel: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const m = map.getMap(), f = () => tick((t) => t + 1);
    m.on("move", f); m.on("resize", f);
    return () => { m.off("move", f); m.off("resize", f); };
  }, [map]);
  const rootRef = useRef<HTMLDivElement>(null);
  // the last pointer position (client px): each move applies its DELTA to the box as projected NOW, so a wheel
  // zoom in the middle of a drag cannot snap the other edges back to where they were on screen at pointer-down
  const drag = useRef<{ h: string; x: number; y: number } | null>(null);
  // several pointermoves can arrive before React re-renders: the box a move starts from is the last one APPLIED
  const cur = useRef(box);
  cur.current = box;
  const rect = (): R => {
    const a = map.project([cur.current.w, cur.current.n]), b = map.project([cur.current.e, cur.current.s]);
    return { l: a.x, t: a.y, r: b.x, b: b.y };
  };
  const rc = rect();
  const down = (e: React.PointerEvent, h: string) => {
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { h, x: e.clientX, y: e.clientY };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y, r = rect(), h = d.h;
    d.x = e.clientX; d.y = e.clientY;
    if (h === "m") { r.l += dx; r.r += dx; r.t += dy; r.b += dy; }
    else {
      if (h.includes("w")) r.l = Math.min(r.l + dx, r.r - MIN_PX);
      if (h.includes("e")) r.r = Math.max(r.r + dx, r.l + MIN_PX);
      if (h.includes("n")) r.t = Math.min(r.t + dy, r.b - MIN_PX);
      if (h.includes("s")) r.b = Math.max(r.b + dy, r.t + MIN_PX);
    }
    const sw = map.unproject([r.l, r.b]), ne = map.unproject([r.r, r.t]);
    const nb = wrapBox({ w: sw.lng, s: sw.lat, e: ne.lng, n: ne.lat });
    cur.current = nb;
    onBox(nb);
  };
  const up = () => { drag.current = null; };
  // The interior is not the map: forward the wheel to it, so zooming works with the cursor over the box.
  useEffect(() => {
    const el = rootRef.current?.querySelector(".bx") as HTMLElement | null;
    if (!el) return;
    const fwd = (e: WheelEvent) => {
      e.preventDefault();
      map.getCanvas().dispatchEvent(new WheelEvent("wheel", e));
    };
    el.addEventListener("wheel", fwd, { passive: false });
    return () => el.removeEventListener("wheel", fwd);
  });
  const H = map.getContainer().clientHeight, W = map.getContainer().clientWidth;
  // the bar stays on screen and inside the free band, whatever the box does
  const [fx0, fx1] = freeBand(map);
  const barTop = Math.max(8, Math.min(rc.b + 10, H - 46)), barLeft = Math.max(fx0, Math.min(rc.l, fx1 - 360, W - 360));
  const bad = tooBig || count === 0;
  return (
    <div id="box-tool" ref={rootRef} data-testid="box-tool">
      <div className={"bx" + (tooBig ? " big" : "")} data-testid="box-rect"
        style={{ left: rc.l, top: rc.t, width: rc.r - rc.l, height: rc.b - rc.t }}
        onPointerDown={(e) => down(e, "m")} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {HANDLES.map((h) => (
          <div key={h} className={"h " + h} data-h={h.replace("c ", "")}
            onPointerDown={(e) => down(e, h.replace("c ", ""))} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        ))}
      </div>
      <div className="bar" style={{ top: barTop, left: barLeft }} data-testid="box-bar"
        onPointerDown={(e) => e.stopPropagation()}>
        <span className={"n" + (tooBig ? " err" : "")} data-testid="box-count">
          {tooBig ? `over ${limit.toLocaleString("en")} cells: make it smaller`
            : `${count.toLocaleString("en")} cells${masked ? " scanned; only the masked ones are labelled" : ""} · ${areaHa.toFixed(areaHa < 100 ? 2 : 0)} ha${crossesSeam ? " · crosses a UTM seam" : ""}`}
        </span>
        <button type="button" className="go" disabled={bad} data-testid="box-commit" onClick={(e) => { onCommit(); e.currentTarget.blur(); }}
          title="Label every 10 m cell in the box as one label (Enter)">Label these cells <kbd>⏎</kbd></button>
        <button type="button" data-testid="box-cancel" onClick={(e) => { onCancel(); e.currentTarget.blur(); }} title="Cancel the box (Esc)">Cancel</button>
      </div>
    </div>
  );
}
