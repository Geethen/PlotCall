// The label panel. Markup, class names, wording and the renderForm() logic are ported from
// app/label_app.html (#panel-head) and renderForm() / buildChoices() / the flag builder in
// app/js/app.js; styling is app/app.css (label/label.css). Only the cell read-out, the
// export/import row and the legend are new.
import { useEffect, useRef, useState } from "react";
import "../label/label.css";
import type { S2Cell } from "../label/cell.js";
import {
  ASK_YEAR, CHANGE_YEARS, CLASSES, cribsheetUrl, FLAGS, isChange, shownTransition, TRANSITION_LEGEND, transitionLabel, UNINTERP_REASONS,
} from "../label/classes.js";
import { CFG, DATE_A, DATE_B, DATES, ROSTER, TWO } from "../campaign.js";
import type { Side } from "../label/keys.js";
import type { Draft } from "../label/store.js";
import { saveable } from "../label/store.js";

/** A polygon selection (saved or not) as the panel needs to show it. */
export type PolyInfo = { id: string | null; count: number; areaM2: number; centroid: [number, number]; epsg: number; crossesSeam: boolean };
export type PanelLinks = { earth: string; wayback: string };

export type LabelPanelProps = {
  /** step 2: a polygon is selected instead of a cell */
  poly: PolyInfo | null;
  /** step 2: vertices so far while a polygon is being drawn, else null */
  drawing: number | null;
  /** the box tool is active (its rectangle is on the map; Enter labels its cells) */
  boxing: boolean;
  /** the paint tool is on (ui/paint-tool.tsx) */
  painting: boolean;
  /** A shape is open and not yet a selection: the form waits for it (the classes would otherwise go to whatever was
   *  selected before), and says what unlocks it. */
  lockedBy: "polygon" | "box" | "paint" | null;
  onBox: () => void;
  /** step 2: Google Earth and Wayback links for the selection (app.js 2167-2171) */
  links: PanelLinks | null;
  /** step 2: what the loaded patch map says at the selection, one line each */
  modelRead: string[];
  canDelete: boolean;
  onDraw: () => void;
  onDelete: () => void;
  onExportGeo: () => void;
  onExportPoints: () => void;
  /** the cells table: of this person's labels, or of the labels in a CSV (everybody's, from the Sheet or the server) */
  onExportCells: (csv?: File) => void;
  /** where the saved labels stand against the Google Sheet (label/sync.ts); null = no sheet */
  sheetStatus?: { text: string; bad: boolean } | null;
  cell: S2Cell | null;
  cellId: string | null;
  centre: [number, number] | null;
  draft: Draft;
  isSaved: boolean;
  savedCount: number;
  /** the transitions among the saved labels: the colour key lists those only */
  transitions: ReadonlySet<string>;
  toast: string | null;
  expert: string;
  /** the AlphaEarth year on screen, or null while the overlay is off (then it is not mentioned) */
  yearShown: number | null;
  onExpert: (name: string) => void;
  onPick: (side: Side, cls: string) => void;
  onFlag: (key: string) => void;
  onConf: (n: number) => void;
  onYear: (y: string) => void;
  onReason: (key: string) => void;
  onReasonText: (t: string) => void;
  onNotes: (text: string) => void;
  onSave: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
  onHelp: () => void;
};

const CONF: [string, string, string][] = [
  ["1", "low", "The imagery barely supports the interpretation."],
  ["2", "medium", "A reasonable reading; another interpreter might differ."],
  ["3", "high", TWO ? "Unambiguous at both dates." : "Unambiguous."],
];

/** The two links next to the coordinates, wording and tooltips as in goTo() (app/js/app.js 2167-2171). */
function ExtLinks({ links }: { links: PanelLinks }) {
  return (
    <>
      <a href={links.earth} target="_blank" rel="noopener" data-testid="link-earth"
        title="Google Earth, for the oblique and historical views not available in the in-app Wayback view">Google Earth</a>{" "}
      <a href={links.wayback} target="_blank" rel="noopener" data-testid="link-wayback"
        title="Open this sample in the official Esri Wayback site">Wayback</a>
    </>
  );
}

const RULES = CFG.rules ?? [];
/** A rule's **bold**, *italic* and [links](https://…): what plotcall.yaml promises, built as elements, never as HTML. */
function Rule({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/).map((part, i) => {
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(part);
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener">{link[1]}</a>;
    if (/^\*\*.+\*\*$/.test(part)) return <b key={i}>{part.slice(2, -2)}</b>;
    if (/^\*.+\*$/.test(part)) return <i key={i}>{part.slice(1, -1)}</i>;
    return part;
  })}</>;
}

export function LabelPanel(p: LabelPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cellsRef = useRef<HTMLInputElement>(null);
  // The name is committed on blur/Enter: committing per keystroke would open a new (empty) workspace
  // for every prefix of the name.
  const [name, setName] = useState(p.expert);
  useEffect(() => setName(p.expert), [p.expert]);
  const [typing, setTyping] = useState(false);
  const d = p.draft;
  const un = d.flags.has("uninterpretable");
  const hasSel = !!p.cell || !!p.poly;
  const locked = p.lockedBy !== null;
  const ok = hasSel && saveable(d) && !locked;
  const press = (on: boolean) => ({ className: on ? "on" : "", "aria-pressed": on });
  const timed = ASK_YEAR && !un && (isChange(d.c2018, d.c2024) || d.flags.has("transient_change"));

  // The transition read-out and the Save label: renderForm() in app/js/app.js, verbatim wording.
  let outClass = "", out: React.ReactNode;
  if (un) {
    out = <>Cannot interpret<span className="sub">{d.reason ? "Excluded from model training — reason recorded" : "Select a reason below, then save"}</span></>;
  } else if (!TWO) {
    out = d.c2018 ? <>{shownTransition(d.c2018)}{d.conf ? null : <span className="sub">now select confidence 1, 2 or 3</span>}</> : "Select a class";
  } else if (d.c2018 && d.c2024) {
    const chg = isChange(d.c2018, d.c2024);
    outClass = chg ? "change" : "stable";
    out = <>{shownTransition(transitionLabel(d.c2018, d.c2024))}<span className="sub">{chg ? "Change" : "Stable"}{d.conf ? "" : " — now select confidence 1, 2 or 3"}</span></>;
  } else {
    out = d.c2018 ? `Now classify ${DATE_B.label}` : d.c2024 ? `Now classify ${DATE_A.label}` : "Select both dates";
  }
  const saveLabel = locked ? (p.lockedBy === "polygon" ? "Close the polygon first" : "Label these cells first")
    : !hasSel ? "Click the map to select a cell"
    : ok ? "Save ⏎"
    : un ? "Select a reason to save"
    : d.c2018 && (d.c2024 || !TWO) ? "Set confidence (1/2/3) to save"
    : !TWO ? "Select a class to save"
    : d.c2018 ? `Select ${DATE_B.label} to save`
    : d.c2024 ? `Select ${DATE_A.label} to save` : "Select both dates to save";

  const flagBtn = (f: (typeof FLAGS)[number]) => (
    <button key={f.key} className={"flag" + (f.tone === "caution" ? " caution" : "") + (d.flags.has(f.key) ? " on" : "")}
      aria-pressed={d.flags.has(f.key)} title={f.tip} data-testid={`flag-${f.key}`}
      onClick={(e) => { p.onFlag(f.key); e.currentTarget.blur(); }}>
      {f.label} <kbd>{f.k}</kbd>
    </button>
  );

  return (
    <div className="lp" data-testid="label-panel">
      <div className="lp-scroll">
        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
          <b data-testid="saved-count">{p.savedCount} saved label{p.savedCount === 1 ? "" : "s"}</b>
          {/* who is labelling: at the top, so it is set before the first label rather than after twenty */}
          {ROSTER.length > 0 && !typing ? (
            <select className="who" aria-label="Labeller" data-testid="expert" style={{ flex: 1, minWidth: 0 }}
              value={ROSTER.some((e) => e.name === p.expert) ? p.expert : p.expert ? "+typed" : ""}
              onChange={(e) => { const v = e.target.value; e.target.blur(); if (v === "+other") setTyping(true); else p.onExpert(v); }}>
              {!p.expert && <option value="">Who is labelling?</option>}
              {ROSTER.map((e) => <option key={e.id} value={e.name}>{e.name}</option>)}
              {p.expert && !ROSTER.some((e) => e.name === p.expert) && <option value="+typed">{p.expert}</option>}
              <option value="+other">Someone else…</option>
            </select>
          ) : (
            <input className="who" placeholder="your name" title="Each name has its own saved labels" autoFocus={typing}
              aria-label="Labeller" value={name} onChange={(e) => setName(e.target.value)}
              onBlur={() => { setTyping(false); if (name !== p.expert) p.onExpert(name); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} data-testid="expert-typed" style={{ flex: 1, minWidth: 0 }} />
          )}
          <button className="mini" onClick={p.onHelp} title="Keyboard shortcuts (?)"><kbd>?</kbd> keys</button>
        </div>
        <div className="cellbox" style={{ marginTop: 8 }}>
          {p.drawing != null ? (
            <span data-testid="draw-status" style={{ wordBreak: "normal" }}>Drawing a polygon: {p.drawing} vertice{p.drawing === 1 ? "" : "s"}. Click to add one; Enter or double-click closes; Backspace drops the last; Esc cancels.</span>
          ) : p.boxing ? (
            <span data-testid="box-status" style={{ wordBreak: "normal" }}>Box tool: drag its edges or corners to size it, its inside to move it. Every 10 m cell in it is one label. Enter labels them, Esc cancels.</span>
          ) : p.painting && !p.poly ? (
            <span data-testid="paint-status" style={{ wordBreak: "normal" }}>Paint tool: hold the left button to paint 10 m cells, the right to erase, the middle to pan; Ctrl+= / Ctrl+- size the brush. Enter makes the painted cells one label, Esc ends the tool.</span>
          ) : p.poly ? (
            <>
              <b data-testid="cell-id">{p.poly.id ?? "new polygon"}</b><br />
              Polygon, EPSG:{p.poly.epsg} · {p.poly.count.toLocaleString("en")} 10 m cells ({(p.poly.areaM2 / 1e4).toFixed(2)} ha) · centroid{" "}
              {p.poly.centroid[1].toFixed(6)}, {p.poly.centroid[0].toFixed(6)}{" "}
              {p.links && <ExtLinks links={p.links} />}<br />
              {p.isSaved ? "saved (editing re-saves)" : "not saved"}{p.yearShown !== null ? ` · embedding year on screen: ${p.yearShown}` : ""}
              {p.poly.crossesSeam && <><br /><span style={{ color: "var(--warn)" }}>Crosses a UTM zone seam: the cells are clipped to zone {p.poly.epsg % 100}.</span></>}
            </>
          ) : p.cell ? (
            <>
              <b data-testid="cell-id">{p.cellId}</b><br />
              10 m cell, EPSG:{p.cell.epsg} · {p.centre ? `${p.centre[1].toFixed(6)}, ${p.centre[0].toFixed(6)}` : ""}{" "}
              {p.links && <ExtLinks links={p.links} />}<br />
              {p.isSaved ? "saved (editing re-saves)" : "not saved"}{p.yearShown !== null ? ` · embedding year on screen: ${p.yearShown}` : ""}
            </>
          ) : "Click the map to select a 10 m cell, or draw a polygon (P) or a box with the toolbar."}
          {p.modelRead.length > 0 && (
            <div data-testid="model-read" style={{ marginTop: 4 }}>
              {p.modelRead.map((l, i) => <div key={i}>{l}</div>)}
            </div>
          )}
        </div>

        {locked && (
          <div className="lock-note" role="status" data-testid="panel-locked">
            {p.lockedBy === "polygon"
              ? <>Close the polygon first: <kbd>⏎</kbd> or double-click. Its classes are picked after that.</>
              : <>Click <b>Label these cells</b> (<kbd>⏎</kbd>) first: the classes are picked for the cells it selects. <kbd>Esc</kbd> cancels.</>}
          </div>
        )}
        {/* one switch for the whole form: a disabled fieldset disables every control in it */}
        <fieldset disabled={locked} className={"lp-form" + (locked ? " locked" : "")} data-testid="label-form">
        {([["a", DATE_A, "c2018"], ["b", DATE_B, "c2024"]] as const).slice(0, DATES.length).map(([side, date, field]) => (
          <div className="sec" key={side}>
            <div className="lab" role="heading" aria-level={2} title={date.hint || undefined}>{`Class in ${date.label}`}
              {side === "a" && cribsheetUrl() && (
                <a className="crib" data-testid="cribsheet-link" href={cribsheetUrl()} target="_blank" rel="noopener"
                  title="Open the campaign's full class definitions">Class definitions ↗</a>
              )}</div>
            <div className="choices">
              {CLASSES.map((c) => (
                <button key={c.key} style={{ "--c": c.colour } as React.CSSProperties} className={`choice${d[field] === c.key ? " on" : ""}${un ? " dim" : ""}`}
                  aria-pressed={d[field] === c.key} data-side={side} data-class={c.key} disabled={un}
                  data-testid={`class-${side}-${c.key}`} title={c.hint}
                  onClick={(e) => { p.onPick(side, c.key); e.currentTarget.blur(); }}>
                  <span className="sw" style={{ background: c.colour }} />
                  {c.name}<span className="k">{side === "a" ? c.k : c.k2}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        {RULES.length > 0 && (
          <details className="lp-rules" data-testid="rules">
            <summary>What counts as what</summary>
            <dl>{CLASSES.filter((c) => c.hint).map((c) => <div key={c.key}><dt>{c.name}</dt><dd>{c.hint}</dd></div>)}</dl>
            <ul>{RULES.map((r, i) => <li key={i}><Rule text={r} /></li>)}</ul>
          </details>
        )}

        {FLAGS.length > 0 && <div className="sec">
          <div className="lab" role="heading" aria-level={2}>Image quality and interpretation flags</div>
          <div className="flags">{FLAGS.map(flagBtn)}</div>
        </div>}

        {un && (
          <div className="sec" id="sec-uninterp">
            <div className="lab" role="heading" aria-level={2}>Why is this sample uninterpretable?</div>
            <div className="flags">
              {UNINTERP_REASONS.map((r) => (
                <button key={r.key} className={"flag" + (d.reason === r.key ? " on" : "")} aria-pressed={d.reason === r.key}
                  data-testid={`reason-${r.key}`} onClick={(e) => { p.onReason(r.key); e.currentTarget.blur(); }}>{r.label}</button>
              ))}
            </div>
            {d.reason === "other" && (
              <input type="text" aria-label="Say what stopped you" placeholder="Describe what prevents interpretation"
                value={d.reasonText} onChange={(e) => p.onReasonText(e.target.value)}
                style={{ width: "100%", marginTop: 6, fontSize: 12, padding: "5px 7px", border: "1px solid var(--line)", borderRadius: 6 }} />
            )}
            <div className="note-small">Required. It is excluded from training, and the reason helps improve later sampling and imagery.</div>
          </div>
        )}

        <div className="sec" style={un ? { opacity: 0.45 } : undefined}>
          <div className="lab" role="heading" aria-level={2} title="keys 1 2 3">Confidence <span className="req" aria-hidden="true">required</span></div>
          <div className="conf">
            {CONF.map(([v, l, t]) => (
              <button key={v} {...press(d.conf === Number(v))} disabled={un} title={t} data-testid={`conf-${v}`}
                onClick={(e) => { p.onConf(Number(v)); e.currentTarget.blur(); }}>{v} · {l}</button>
            ))}
          </div>
        </div>

        {timed && (
          <div className="sec" id="sec-year">
            <div className="lab" role="heading" aria-level={2}>When did it change? <span className="kbd-hint">optional</span></div>
            <div className="years">
              {CHANGE_YEARS.map((y) => (
                <button key={y} {...press(d.year === y)} data-testid={`year-${y}`}
                  onClick={(e) => { p.onYear(y); e.currentTarget.blur(); }}>{y}</button>
              ))}
            </div>
            <div className="note-small">Leave it blank if you are not sure.</div>
          </div>
        )}

        <div className="sec">
          <div className="lab" role="heading" aria-level={2}>Notes</div>
          <textarea id="notes" data-testid="notes" aria-label="Notes for later review"
            placeholder="Optional notes: what you observed, what was uncertain, or what would resolve the interpretation"
            value={d.notes} onChange={(e) => p.onNotes(e.target.value)} />
        </div>
        </fieldset>
      </div>

      <div className="lp-foot">
        <div id="transition-out" className={locked ? "" : outClass} role="status" aria-live="polite" aria-atomic="true" data-testid="transition">{out}</div>
        <div className="actions">
          <button id="btn-save" data-testid="save" disabled={!ok} onClick={(e) => { p.onSave(); e.currentTarget.blur(); }}>{saveLabel}</button>
        </div>
        {p.canDelete && (
          <button className="mini" data-testid="delete-label" style={{ marginTop: 6 }} onClick={(e) => { p.onDelete(); e.currentTarget.blur(); }}
            title="Delete the selected saved label (asks first)">Delete this label <kbd>Del</kbd></button>
        )}
        {p.toast && (
          <div id="toast" role="status" aria-live="polite" data-testid="toast"
            style={/^(Not stored|Needs|Nothing|Click)/.test(p.toast) ? { background: "var(--errbg)", color: "var(--err)" } : undefined}>
            <span>{p.toast}</span>
          </div>
        )}
        {p.sheetStatus && (
          <div data-testid="sheet-status" style={{ fontSize: 12, margin: "4px 0", color: p.sheetStatus.bad ? "var(--err)" : "var(--muted)" }}>
            {p.sheetStatus.text}
          </div>
        )}
        <details className="lp-files" data-testid="files">
          <summary data-testid="files-menu">Export, import and label colours</summary>
          <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }}>
            <button className="mini" onClick={p.onExport} disabled={p.savedCount === 0} data-testid="export">Export CSV</button>
            <button className="mini" onClick={() => fileRef.current?.click()}>Import CSV</button>
            <button className="mini" onClick={p.onExportGeo} disabled={p.savedCount === 0} data-testid="export-geojson"
              title="Saved polygon labels as GeoJSON (EPSG:4326)">Polygons GeoJSON</button>
            <button className="mini" onClick={p.onExportPoints} disabled={p.savedCount === 0} data-testid="export-points"
              title="Saved point samples (single 10 m cell labels) as GeoJSON points at the cell centre (EPSG:4326), with the cell's UTM grid position">Points GeoJSON</button>
            <button className="mini" onClick={() => p.onExportCells()} disabled={p.savedCount === 0} data-testid="export-cells"
              title="Every labelled 10 m cell, with what the model map says there when one is loaded: the table to train on">Cells CSV</button>
            <button className="mini" onClick={() => cellsRef.current?.click()}
              title="The same table from a labels CSV: everybody's labels, from the Google Sheet or data/labels/. Nothing is added to yours">Cells from a CSV…</button>
            <input ref={cellsRef} type="file" accept=".csv,text/csv" hidden data-testid="cells-file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onExportCells(f); e.target.value = ""; }} />
            <input ref={fileRef} type="file" accept=".csv,text/csv" hidden data-testid="import-file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onImport(f); e.target.value = ""; }} />
          </div>
          <div className="legend" style={{ marginTop: 8 }} aria-label="saved label colours">
            {TRANSITION_LEGEND.filter(([t]) => p.transitions.has(t)).map(([t, c]) => <span key={t}><i style={{ background: `rgb(${c.join(",")})` }} />{shownTransition(t)}</span>)}
          </div>
        </details>
      </div>
    </div>
  );
}
