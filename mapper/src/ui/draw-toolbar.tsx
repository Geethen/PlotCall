// The drawing-tools toolbar, in the manner of Google Earth Engine's code-editor map tools: a compact row of
// square icon buttons (hand = pan / click a cell, point sample, polygon, rectangle, paint brush), exactly one selected, tooltip on each.
// NEW (labeller): the deployed app has no drawing tools (it labels the points of a batch). The chrome is the
// app's: glass surface, `--line-strong` hairline, `--control` fill and the accent for the selected state
// (the Map controls card's `#btn-cards` / `.mini` buttons), all tokens, so the dark theme applies.
// It sits just left of the two right-hand panels, off their width tokens (layers.css `--rpanel-w`,
// `--ctrl-w`), so it follows them if they are resized.
import type { ReactNode } from "react";
import "./draw-toolbar.css";

export type Tool = "hand" | "point" | "polygon" | "box" | "paint";

const TOOLS: { tool: Tool; label: string; tip: string; icon: ReactNode }[] = [
  { tool: "hand", label: "Hand", tip: "Pan the map and click a 10 m cell (Esc)",
    icon: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4a1.5 1.5 0 0 1 3 0v6m0-4.5a1.5 1.5 0 0 1 3 0V12m0-3.5a1.5 1.5 0 0 1 3 0V15c0 4-2.5 7-6.5 7h-1c-2.6 0-4-1-5.3-3L4.6 15.4a1.6 1.6 0 0 1 2.5-2L8 14.5" /> },
  { tool: "point", label: "Point", tip: "Point samples: every click labels the 10 m cell under it, inside a saved polygon too; the tool stays on after a save (O)",
    icon: <><circle cx="12" cy="12" r="3.2" className="dot" /><path d="M12 3v4.5M12 16.5V21M3 12h4.5M16.5 12H21" /></> },
  { tool: "polygon", label: "Polygon", tip: "Draw a polygon: click vertices, Enter or double-click closes (P)",
    icon: <><path d="M5 8.5 12 4l7 5.5-2.5 9h-9z" /><circle cx="5" cy="8.5" r="1.6" className="dot" /><circle cx="12" cy="4" r="1.6" className="dot" /><circle cx="19" cy="9.5" r="1.6" className="dot" /><circle cx="16.5" cy="18.5" r="1.6" className="dot" /><circle cx="7.5" cy="18.5" r="1.6" className="dot" /></> },
  { tool: "box", label: "Box", tip: "Draw a box: drag its edges, corners or inside; every 10 m cell in it is one label (Enter)",
    icon: <><rect x="5" y="6" width="14" height="12" /><rect x="3.6" y="4.6" width="2.8" height="2.8" className="dot" /><rect x="17.6" y="4.6" width="2.8" height="2.8" className="dot" /><rect x="3.6" y="16.6" width="2.8" height="2.8" className="dot" /><rect x="17.6" y="16.6" width="2.8" height="2.8" className="dot" /></> },
  { tool: "paint", label: "Paint", tip: "Paint 10 m cells: hold the left button to paint, the right to erase, the middle to pan; Ctrl+= / Ctrl+- size the brush, Backspace undoes a stroke; Enter makes the painted cells one label",
    icon: <><path d="M14.5 4.5l5 5-8 8-5-5z" /><path d="M6.5 12.5 4 15c-1 1-1 4-1 5 1 0 4 0 5-1l2.5-2.5" /><path d="M12.5 6.5l5 5" /></> },
];

export function DrawToolbar({ tool, onTool, labelsHidden, onToggleLabels }:
  { tool: Tool; onTool: (t: Tool) => void; labelsHidden?: boolean; onToggleLabels?: () => void }) {
  return (
    <div id="draw-tools" role="toolbar" aria-label="Drawing tools" data-testid="draw-tools">
      {TOOLS.map((t) => (
        <button key={t.tool} type="button" className={tool === t.tool ? "on" : ""} aria-pressed={tool === t.tool}
          aria-label={t.label} title={`${t.label}: ${t.tip}`} data-tool={t.tool} data-testid={`tool-${t.tool}`}
          onClick={(e) => { onTool(t.tool); e.currentTarget.blur(); }}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">{t.icon}</svg>
        </button>
      ))}
      {onToggleLabels && <>
        <span className="sep" aria-hidden="true" />
        {/* not a tool: a toggle that hides the labels only -- saved ones, the selection's cells and the brush strokes (L) */}
        <button type="button" className={labelsHidden ? "on" : ""} aria-pressed={!!labelsHidden}
          aria-label="Hide labels" title={labelsHidden ? "Show the labels and brush strokes (L)" : "Hide the labels only: cells, points, polygons and brush strokes (L)"}
          data-testid="toggle-labels" onClick={(e) => { onToggleLabels(); e.currentTarget.blur(); }}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" />
            {labelsHidden && <path d="M4 20 20 4" />}
          </svg>
        </button>
      </>}
    </div>
  );
}
