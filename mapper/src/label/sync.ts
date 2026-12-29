// The labels in a Google Sheet (app/apps_script/Code.gs) or the local server's CSV: every label saved here is
// sent there, and a labeller opening the app on another computer gets their labels back.
//
// The browser stays the first copy (localStorage, store.ts): saving never waits on the network, and a label is
// "waiting" until the sheet names it in `accepted` -- then it is "sent". What was sent is remembered per expert as a
// signature of the record, so an edit is sent again, and a label deleted here is sent as a tombstone (its key and
// `deleted_at`) for the other computers to drop. The same for the patches' "checked" marks (cleared = `cleared_at`).
//
// Pulling (`pull`, on start and on switching expert) asks for this expert's rows and merges them newest-wins, as an
// imported CSV is merged: a remote tombstone newer than the local label deletes it.
//
// Where they go is `sheetUrl` in the campaign's settings: the Sheet's /exec address, or the `plotcall` command on this computer.
// With neither, the labels stay in the browser and leave as a CSV.
import type { CheckedPatch, LabelRecord } from "./store.js";
import { EXPORT_COLS, expertIdOf, exportRow, recordFromExport } from "./store.js";
import { CAMPAIGN, CFG, SPACE } from "../campaign.js";

type Cfg = { sheetUrl?: string; submitToken?: string };
/** A demo has nowhere to send a label (settings.js `demoConfig` has already emptied both). */
const cfg: Cfg = { sheetUrl: CFG.sheetUrl, submitToken: CFG.submitToken };

export type SyncStatus = { state: "off" | "sent" | "waiting" | "sending" | "error"; waiting: number; message: string };
let status: SyncStatus = { state: "off", waiting: 0, message: "" };
const listeners = new Set<(s: SyncStatus) => void>();
export function onSyncStatus(f: (s: SyncStatus) => void): () => void { listeners.add(f); f(status); return () => listeners.delete(f); }
function setStatus(s: SyncStatus): void { status = s; for (const f of listeners) f(s); }

// ---- what was sent, per expert ----------------------------------------------------------------------------------
/** `del`: when a label or mark was first seen deleted here (id / patch -> ISO time). The tombstone carries THAT time,
 *  however late it is sent: an offline delete sent an hour later must not beat a re-label made in that hour. */
type Sent = { labels: Record<string, { s: string; c: string; b: string }>; checked: Record<string, string>;
  del: { labels: Record<string, string>; checked: Record<string, string> } };
const lsSentKey = (expertId: string) => `plotcall-map:sent:${SPACE}:${expertId}`;
function loadSent(expertId: string): Sent {
  const empty = (): Sent => ({ labels: {}, checked: {}, del: { labels: {}, checked: {} } });
  try {
    const s = Object.assign(empty(), JSON.parse(localStorage.getItem(lsSentKey(expertId)) ?? "{}")) as Sent;
    s.del = Object.assign({ labels: {}, checked: {} }, s.del);
    return s;
  } catch { return empty(); }
}
function saveSent(expertId: string, s: Sent): void {
  try { localStorage.setItem(lsSentKey(expertId), JSON.stringify(s)); } catch { /* resent next time: harmless */ }
}
/** A label's row and signature per workspace, made once per record object (records are replaced on a change, never
 *  edited): `pending` runs on every change and several times a flush, and hashing every label's row each time -- masks
 *  of hundreds of kB included -- grew with every label saved. */
const rowCache = new WeakMap<LabelRecord, { id: string; row: Record<string, unknown>; s: string }>();
function labelRowSig(r: LabelRecord, expertId: string): { row: Record<string, unknown>; s: string } {
  const c = rowCache.get(r);
  if (c && c.id === expertId) return c;
  const row = labelRow(r, expertId), e = { id: expertId, row, s: sig(row) };
  rowCache.set(r, e);
  return e;
}
/** A record's signature: any change to what would be sent changes it. */
function sig(o: object): string {
  const t = JSON.stringify(o);
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${t.length}:${h.toString(16)}`;
}
const TOMBSTONE = "deleted";

/** The row sent for `r` from `expertId`'s workspace. The key's expert is the workspace's, not the record's: a CSV
 *  exported by someone else (or before a name was typed) and imported here is this expert's label now, and sent under
 *  another id it would overwrite that expert's row and never come back to this one. */
function labelRow(r: LabelRecord, expertId: string): Record<string, unknown> {
  const o: Record<string, unknown> = {}, all = exportRow(r);
  for (const c of EXPORT_COLS) {
    const v = all[c];
    o[c] = Array.isArray(v) ? v.join("|") : v ?? "";
  }
  o.expert_id = expertId;
  return o;
}

// ---- every expert's state seen this session ------------------------------------------------------------------------
// One entry per expert this tab has shown, kept after switching: what one labeller saved just before the switch is
// still sent (a flush goes through every expert with something waiting), and the status line is the shown expert's.
type Local = { labels: Record<string, LabelRecord>; checked: Record<string, CheckedPatch> };
const local = new Map<string, Local>();
let expertName = "";
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false, failures = 0;

type Pending = { labels: { id: string; row: Record<string, unknown>; s: string; c: string; b: string }[]; checked: { patch: string; row: Record<string, unknown>; s: string }[] };
function pending(who: string): Pending {
  const out: Pending = { labels: [], checked: [] };
  const now = local.get(who);
  if (!now || !who.trim()) return out;
  const id = expertIdOf(who), sent = loadSent(id);
  let dirty = false;
  const firstSeen = (m: Record<string, string>, k: string) => (m[k] ??= ((dirty = true), new Date().toISOString()));
  for (const [pid, r] of Object.entries(now.labels)) {
    const { row, s } = labelRowSig(r, id);
    if (sent.del.labels[pid]) { delete sent.del.labels[pid]; dirty = true; }
    if (sent.labels[pid]?.s !== s) out.labels.push({ id: pid, row, s, c: r.campaign, b: r.batch_id });
  }
  for (const [pid, was] of Object.entries(sent.labels)) {
    if (now.labels[pid] || was.s === TOMBSTONE) continue;
    out.labels.push({ id: pid, s: TOMBSTONE, c: was.c, b: was.b, row: {
      campaign: was.c, batch_id: was.b, point_id: pid, expert_id: id, labeller: who.trim(),
      deleted_at: firstSeen(sent.del.labels, pid) } });
  }
  for (const [patch, m] of Object.entries(now.checked)) {
    const row = { campaign: CAMPAIGN, ...m, expert_id: id, cleared_at: "" };
    const s = sig(row);
    if (sent.del.checked[patch]) { delete sent.del.checked[patch]; dirty = true; }
    if (sent.checked[patch] !== s) out.checked.push({ patch, row, s });
  }
  for (const [patch, was] of Object.entries(sent.checked)) {
    if (now.checked[patch] || was === TOMBSTONE) continue;
    out.checked.push({ patch, s: TOMBSTONE, row: { campaign: CAMPAIGN, patch, expert_id: id, labeller: who.trim(),
      cleared_at: firstSeen(sent.del.checked, patch) } });
  }
  if (dirty) saveSent(id, sent);
  return out;
}
function count(p: Pending): number { return p.labels.length + p.checked.length; }
/** The experts with something waiting, the shown one last (its status is what the line reports). */
function waitingExperts(): string[] {
  return [...local.keys()].filter((w) => w !== expertName && count(pending(w)) > 0).concat(expertName.trim() ? [expertName] : []);
}
const othersWaiting = (): boolean => waitingExperts().some((w) => w !== expertName);

/** The labels and checked marks as they are now (App calls this on every change): sends what changed, soon. */
export function noteLocal(expert: string, labels: Record<string, LabelRecord>, checked: Record<string, CheckedPatch>): void {
  expertName = expert;
  if (expert.trim()) local.set(expert, { labels, checked });
  if (!cfg.sheetUrl || !expert.trim()) { setStatus({ state: "off", waiting: 0, message: cfg.sheetUrl ? "no labeller name" : "" }); return; }
  const n = count(pending(expert));
  if (!inFlight) setStatus(n ? { state: status.state === "error" ? "error" : "waiting", waiting: n, message: status.state === "error" ? status.message : "" }
    : { state: "sent", waiting: 0, message: "" });
  // another expert's unsent work (a switch within the delay) keeps the timer going too
  schedule(n || othersWaiting() ? 1500 : null);
}
function schedule(ms: number | null): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (ms !== null) timer = setTimeout(() => void flush(), ms);
}

const MAX_ROWS = 200, MAX_BYTES = 1_500_000;
async function post(body: object): Promise<{ ok: boolean; accepted?: string[]; error?: string }> {
  const text = JSON.stringify(body);
  // keepalive lets a post started as the tab closes finish (browsers allow it for bodies under 64 KB)
  const r = await fetch(cfg.sheetUrl!, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: text,
    keepalive: text.length < 60_000 });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
/** Send everything waiting, in posts of at most MAX_ROWS rows / MAX_BYTES, for every expert with something waiting.
 *  Retried with backoff while anything waits. */
export async function flush(): Promise<void> {
  if (inFlight || !cfg.sheetUrl) return;
  const experts = waitingExperts();
  if (!experts.some((w) => count(pending(w)))) { if (expertName.trim()) setStatus({ state: "sent", waiting: 0, message: "" }); return; }
  inFlight = true;
  try {
    await checkBackend();
    for (const who of experts) await flushOne(who);
    failures = 0;
    inFlight = false;
    // an edit made while this was in flight has a new signature, so it is still pending: go round again
    const left = count(pending(expertName)), others = othersWaiting();
    setStatus(left ? { state: "waiting", waiting: left, message: "" } : { state: "sent", waiting: 0, message: "" });
    schedule(left || others ? 500 : null);
  } catch (e) {
    inFlight = false;
    failures++;
    setStatus({ state: "error", waiting: count(pending(expertName)), message: e instanceof SheetError ? e.message : "not reachable (offline?)" });
    schedule(Math.min(60_000, 5_000 * 2 ** (failures - 1)));
  }
}
/** An older Code.gs accepts these rows and drops the outlines, so ask before the first post. */
let ready = false;
async function checkBackend(): Promise<void> {
  if (ready) return;
  const u = new URL(cfg.sheetUrl!, document.baseURI);
  u.searchParams.set("action", "ping");
  const r = await (await fetch(u)).json() as { map_labels?: boolean };
  if (!r.map_labels) throw new SheetError("the Google Sheet's script is older than this app. Paste in the new Code.gs and deploy it again");
  ready = true;
}
async function flushOne(who: string): Promise<void> {
  const id = expertIdOf(who);
  const p = pending(who);
  if (!count(p)) return;
  if (who === expertName) setStatus({ state: "sending", waiting: count(p), message: "" });
  const base = { token: cfg.submitToken ?? "", expert_id: id, labeller: who.trim() };
  for (let i = 0; i < p.labels.length;) {
    const part: typeof p.labels = [];
    let bytes = 0;
    while (i < p.labels.length && part.length < MAX_ROWS && (part.length === 0 || bytes < MAX_BYTES)) {
      bytes += JSON.stringify(p.labels[i]!.row).length; part.push(p.labels[i++]!);
    }
    const res = await post({ ...base, action: "submit", rows: part.map((x) => x.row) });
    if (!res.ok) throw new SheetError(res.error ?? "the sheet refused the labels");
    const acc = new Set(res.accepted ?? []);
    const sent = loadSent(id);
    for (const x of part) if (acc.has(x.id)) { sent.labels[x.id] = { s: x.s, c: x.c, b: x.b }; if (x.s !== TOMBSTONE) delete sent.del.labels[x.id]; }
    saveSent(id, sent);
  }
  for (let i = 0; i < p.checked.length; i += MAX_ROWS) {
    const part = p.checked.slice(i, i + MAX_ROWS);
    const res = await post({ ...base, action: "checked", rows: part.map((x) => x.row) });
    if (!res.ok) throw new SheetError(res.error ?? "the sheet refused the checked marks");
    const acc = new Set(res.accepted ?? []);
    const sent = loadSent(id);
    for (const x of part) if (acc.has(x.patch)) sent.checked[x.patch] = x.s;
    saveSent(id, sent);
  }
}
class SheetError extends Error {}

/** This expert's labels and checked marks from the sheet, merged into the local ones (`current()`, read when the answer
 *  arrives) newest-wins. Returns the merged
 *  sets (to store and show), or null when there is no sheet or it did not answer. */
export async function pull(expert: string, current: () => { labels: Record<string, LabelRecord>; checked: Record<string, CheckedPatch> }):
  Promise<{ labels: Record<string, LabelRecord>; checked: Record<string, CheckedPatch>; got: number } | null> {
  if (!cfg.sheetUrl || !expert.trim()) return null;
  const id = expertIdOf(expert);
  const u = new URL(cfg.sheetUrl, document.baseURI);
  u.searchParams.set("action", "mine"); u.searchParams.set("campaign", CAMPAIGN); u.searchParams.set("batch", "map"); u.searchParams.set("expert", id);
  if (cfg.submitToken) u.searchParams.set("token", cfg.submitToken);
  let res: { ok: boolean; rows?: Record<string, unknown>[]; checked?: Record<string, unknown>[]; error?: string };
  try { res = await (await fetch(u)).json(); } catch { setStatus({ state: "error", waiting: status.waiting, message: "not reachable (offline?)" }); return null; }
  if (!res.ok) { setStatus({ state: "error", waiting: status.waiting, message: res.error ?? "the sheet refused" }); return null; }
  const str = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v == null ? "" : String(v)]));
  const time = (s: string | undefined) => { const t = Date.parse(s ?? ""); return Number.isNaN(t) ? -Infinity : t; };
  // merged into the labels as they are NOW, not when the request left (a label saved meanwhile is kept)
  const { labels, checked } = current();
  const nextL = { ...labels }, nextC = { ...checked }, sent = loadSent(id);
  let got = 0;
  for (const raw of res.rows ?? []) {
    const r = str(raw);
    const have = nextL[r.point_id!], was = sent.labels[r.point_id!];
    if (r.deleted_at) {
      if (have && time(r.deleted_at) > time(have.labelled_at)) { delete nextL[r.point_id!]; got++; }
      if (!nextL[r.point_id!]) sent.labels[r.point_id!] = { s: TOMBSTONE, c: r.campaign!, b: r.batch_id! };
      continue;
    }
    const rec = recordFromExport(r);
    // a row edited by hand in the sheet into something unusable is not brought in (the import's rule, store.ts)
    if (!rec || ![rec.lon, rec.lat, rec.epsg, rec.cell_x, rec.cell_y].every(Number.isFinite) || Number.isNaN(Date.parse(rec.labelled_at))) continue;
    const s = sig(labelRow(rec, id));
    // deleted here and the tombstone not sent yet: the sheet still holds exactly what was sent, so the deletion stands
    if (!have && was && was.s === s) continue;
    // ...or holds an edit made elsewhere BEFORE it was deleted here
    if (!have && time(sent.del.labels[rec.point_id]) > time(rec.labelled_at)) continue;
    if (!have || time(rec.labelled_at) > time(have.labelled_at)) { nextL[rec.point_id] = rec; got++; }
    // what the sheet holds is what was sent: the label is "sent" if the local copy is this one
    if (sig(labelRow(nextL[rec.point_id]!, id)) === s) sent.labels[rec.point_id] = { s, c: rec.campaign, b: rec.batch_id };
  }
  for (const raw of res.checked ?? []) {
    const r = str(raw);
    const have = nextC[r.patch!];
    if (r.cleared_at) {
      if (have && time(r.cleared_at) > time(have.checked_at)) { delete nextC[r.patch!]; got++; }
      if (!nextC[r.patch!]) sent.checked[r.patch!] = TOMBSTONE;
      continue;
    }
    const m: CheckedPatch = { patch: r.patch!, block: r.block ?? "", run: r.run ?? "", expert_id: id,
      labeller: r.labeller ?? "", checked_at: r.checked_at ?? "", labels_at_check: Number(r.labels_at_check || 0) };
    const s = sig({ campaign: CAMPAIGN, ...m, cleared_at: "" });
    if (!have && sent.checked[m.patch] === s) continue;          // cleared here, not sent yet
    if (!have && time(sent.del.checked[m.patch]) > time(m.checked_at)) continue;
    if (!have || time(m.checked_at) > time(have.checked_at)) { nextC[m.patch] = m; got++; }
    if (sig({ campaign: CAMPAIGN, ...nextC[m.patch]!, expert_id: id, cleared_at: "" }) === s) sent.checked[m.patch] = s;
  }
  saveSent(id, sent);
  // it answered: a "not reachable" left by an earlier try is no longer true
  if (status.state === "error" && expert === expertName) {
    const n = count(pending(expert));
    setStatus(n ? { state: "waiting", waiting: n, message: "" } : { state: "sent", waiting: 0, message: "" });
    if (n) schedule(500);
  }
  return { labels: nextL, checked: nextC, got };
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  // leaving the page: one last try (a label saved a second ago is otherwise sent on the next visit)
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void flush(); });
}
