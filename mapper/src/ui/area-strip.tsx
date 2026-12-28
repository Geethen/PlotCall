// The strip at the bottom of the map: one dot per area of the campaign (a point of its batches). `cur` is the area on
// screen, `done` one with a saved label inside it, ✓ one marked as looked over. Behaves as the point mode's strip does.
import { useEffect, useRef } from "react";
import { markKeyboardFocus } from "../label/keys.js";

export type StripArea = {
  /** the area's id (the tooltip) */
  name: string;
  /** saved labels inside its bounding box */
  labels: number;
  /** marked as looked over by this expert (Y), labelled or not */
  checked?: boolean;
};

export function AreaStrip({ areas, current, onGo }: { areas: StripArea[]; current: number; onGo: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.children[current] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [current, areas.length]);

  // ←/→/Home/End/Enter/Space walk the strip and keep the FOCUS with it,
  // which the window handler's ←/→ would not.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const dot = (e.target as HTMLElement).closest?.(".dot") as HTMLElement | null;
    if (!dot) return;
    // a modified key is not the strip's: Shift+arrows step saved labels, Alt+arrows are the browser's (the app's handler has no modifiers either)
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    const i = Number(dot.dataset.i);
    let to: number | null = null;
    if (e.key === "ArrowRight") to = Math.min(areas.length - 1, i + 1);
    else if (e.key === "ArrowLeft") to = Math.max(0, i - 1);
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = areas.length - 1;
    else if (e.key === "Enter" || e.key === " ") to = i;
    else return;
    e.preventDefault();
    e.stopPropagation();
    onGo(to);
    const next = ref.current?.children[to] as HTMLElement | undefined;
    if (next) { markKeyboardFocus(); next.focus(); }
  };

  return (
    <div id="strip" ref={ref} role="toolbar" aria-label="Areas" data-testid="strip"
      onClick={(e) => { const dot = (e.target as HTMLElement).closest(".dot") as HTMLElement | null; if (dot) onGo(Number(dot.dataset.i)); }}
      onKeyDown={onKeyDown}>
      {areas.map((p, i) => {
        const cur = i === current;
        // roving tabindex: the current dot is the one Tab stop; with no area open yet, the first dot is (else Tab skips the strip)
        const tab = cur || (current < 0 && i === 0);
        const done = p.labels > 0;
        const title = p.name + (done ? ` — ${p.labels} saved label${p.labels === 1 ? "" : "s"}` : " — no saved labels")
          + (p.checked ? " — checked" : "");
        return (
          <div key={p.name} className={"dot" + (done ? " done" : "") + (p.checked ? " checked" : "") + (cur ? " cur" : "")} role="button" data-i={i}
            title={title} aria-label={title} tabIndex={tab ? 0 : -1} aria-current={cur ? "true" : "false"}
            data-testid={`strip-dot-${p.name}`}>{p.checked ? "✓" : done ? "" : String(i + 1)}</div>
        );
      })}
    </div>
  );
}
