// The keyboard handler, ported from initKeys() in app/js/app.js. Same keys, same ordering of the
// checks (Esc, typing fields, modifiers, controls that own Enter/Space, then the hotkeys).
import { useEffect, useRef } from "react";
import { CLASSES, FLAGS } from "./classes.js";
import { TWO } from "../campaign.js";

/** Which of the campaign's dates: the first (the only one, with one date) or the second. */
export type Side = "a" | "b";

export type KeyActions = {
  pick: (side: Side, cls: string) => void;
  toggleFlag: (key: string) => void;
  setConf: (n: number) => void;
  save: () => void;
  /** Shift+← / Shift+→: the previous / next SAVED LABEL (step 3; bare ← / → walk the patches) */
  step: (delta: number) => void;
  /** ← / →: the previous / next AREA of the bottom strip (the deployed app's ←/→ walk its points) */
  patchStep: (delta: number) => void;
  back: () => void;
  flicker: (on: boolean) => void;
  toggleHelp: () => void;
  /** L: hide / show the saved labels only (NEW, labeller) */
  toggleLabels: () => void;
  closeHelp: () => boolean;
  helpOpen: () => boolean;
  // ── step 2 (all NEW; the deployed app binds none of V, B, P or Delete) ──
  /** V / B: show the first / second date's member of the active imagery source. */
  year: (side: Side) => void;
  /** P: start (or abandon) drawing a polygon. */
  togglePolygon: () => void;
  /** Y: mark the current area as checked (looked over, labelled or not), or clear the mark. */
  toggleChecked: () => void;
  /** O: the point-sample tool on / off. */
  togglePoint: () => void;
  /** Delete: remove the selected saved label, after a confirm. */
  del: () => void;
  /** a polygon is being drawn: Enter closes it, Backspace drops a vertex, Esc cancels */
  drawing: () => boolean;
  closePoly: () => void;
  dropVertex: () => void;
  /** @return true when there was a drawing to cancel */
  cancelDraw: () => boolean;
};

const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** Typing fields: text-like inputs, textareas, contentEditable, and a select the KEYBOARD reached. Not
 *  radios, checkboxes or range inputs (the mode selector and the sliders leave one of those focused after
 *  a click, and a hotkey that dies until you press Esc is not a hotkey), and not a slider thumb. A select
 *  opened with the mouse and closed without a change keeps the focus: it used to swallow V / B / Space
 *  until Esc, so a mouse-focused select is not a field (the same rule as `radioOwnsKey`). */
export function inField(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.tagName === "SELECT") return focusFromKeyboard;
  if (t.tagName === "TEXTAREA" || t.isContentEditable) return true;
  if (t.tagName === "INPUT") {
    const type = (t as HTMLInputElement).type;
    return !["radio", "checkbox", "range", "button", "submit", "reset", "file"].includes(type);
  }
  return false;
}

let focusFromKeyboard = false;
/** The strip moves the focus itself (wireStrip, app.js 2405): tell the key handler it was the keyboard. */
export const markKeyboardFocus = (): void => { focusFromKeyboard = true; };

/** A radio or checkbox that Tab (not the mouse) put the focus on owns Space and the arrows. A
 *  mouse-focused one does not: the mode selector keeps focus after a click and must not silence
 *  the hotkeys. */
function radioOwnsKey(e: KeyboardEvent): boolean {
  if (!focusFromKeyboard) return false;
  const t = document.activeElement as HTMLInputElement | null;
  if (!t || t.tagName !== "INPUT" || !["radio", "checkbox"].includes(t.type)) return false;
  return e.key === " " || e.key.startsWith("Arrow");
}

/** Is a button/link/summary under a KEYBOARD focus? Then Enter/Space belong to it. */
function keyOwnedByControl(): boolean {
  if (!focusFromKeyboard) return false;
  const t = document.activeElement as HTMLElement | null;
  if (!t || t === document.body || (t as HTMLButtonElement).disabled) return false;
  if (!t.matches('button, summary, a[href], [role="button"]')) return false;
  return !!(t.offsetWidth || t.offsetHeight || t.getClientRects().length);
}

export function useLabelKeys(actions: KeyActions, saveFromNotes: () => void): void {
  const ref = useRef(actions);
  ref.current = actions;
  const notesRef = useRef(saveFromNotes);
  notesRef.current = saveFromNotes;

  useEffect(() => {
    const onPointer = () => { focusFromKeyboard = false; };
    const onTab = (e: KeyboardEvent) => { if (e.key === "Tab") focusFromKeyboard = true; };
    const onKey = (e: KeyboardEvent) => {
      const a = ref.current;
      // The name prompt owns the keyboard: nothing may be labelled behind it.
      if (document.querySelector('[aria-modal="true"]')) return;
      if (e.key === "Escape") {
        if (!a.closeHelp() && !a.cancelDraw()) (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      // While the help overlay is up it owns the keyboard, as app.js's lightbox does (8844-8856):
      // only ? and Esc act, everything else is swallowed.
      if (a.helpOpen()) {
        if (e.key === "?") { e.preventDefault(); a.toggleHelp(); }
        return;
      }
      if (inField(e)) {
        // Enter still saves from the notes box; everything else is typing.
        if (e.key === "Enter" && (e.target as HTMLElement).id === "notes" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          notesRef.current();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Navigation keys on a focused slider thumb move the slider; every other hotkey still works.
      // A focused slider keeps its navigation keys, with or without Shift: the Chakra thumbs (role=slider) AND the
      // native <input type="range"> (patch opacity, low-confidence t, the Wayback / Earth Engine opacity sliders).
      const tgt = e.target as HTMLInputElement | null;
      if ((tgt?.getAttribute?.("role") === "slider" || (tgt?.tagName === "INPUT" && tgt.type === "range")) && SLIDER_KEYS.has(e.key)) return;
      if (radioOwnsKey(e)) return;
      if ((e.key === "Enter" || e.key === " ") && keyOwnedByControl()) return;
      // A control the MOUSE focused does not own Enter/Space, but it still has the focus: Firefox clicks a
      // focused button on Space's KEYUP whatever keydown prevented, so Space after clicking the V button hid the
      // layers AND switched the year back. Let go of it before the hotkey runs.
      if (e.key === " " || e.key === "Enter") {
        const t = document.activeElement as HTMLElement | null;
        // checkboxes and radios too: after a click on "Turn on archive imagery", Space must not toggle the archive
        if (t && t !== document.body && t.matches('button, summary, a[href], [role="button"], select, input[type="checkbox"], input[type="radio"]')) t.blur();
      }
      const k = e.key.toLowerCase();
      const ca = CLASSES.find((c) => !!c.k && c.k.toLowerCase() === k);
      const cb = CLASSES.find((c) => !!c.k2 && c.k2.toLowerCase() === k);
      const fl = FLAGS.find((f) => f.k.toLowerCase() === k);
      if (ca) { e.preventDefault(); a.pick("a", ca.key); }
      else if (cb) { e.preventDefault(); a.pick("b", cb.key); }
      else if (fl) { e.preventDefault(); a.toggleFlag(fl.key); }
      else if (k === "1" || k === "2" || k === "3") { e.preventDefault(); a.setConf(Number(k)); }
      else if (e.key === "Enter") { e.preventDefault(); if (a.drawing()) a.closePoly(); else a.save(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); if (e.shiftKey) a.step(1); else a.patchStep(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); if (e.shiftKey) a.step(-1); else a.patchStep(-1); }
      else if (e.key === "Backspace") { e.preventDefault(); if (a.drawing()) a.dropVertex(); else a.back(); }
      else if (e.key === "Delete") { e.preventDefault(); a.del(); }
      else if (k === "v") { e.preventDefault(); a.year("a"); }
      else if (k === "b" && TWO) { e.preventDefault(); a.year("b"); }
      else if (k === "p") { e.preventDefault(); a.togglePolygon(); }
      else if (k === "l") { e.preventDefault(); a.toggleLabels(); }
      else if (k === "o") { e.preventDefault(); a.togglePoint(); }
      else if (k === "y" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); a.toggleChecked(); }
      else if (e.key === "?") { e.preventDefault(); a.toggleHelp(); }
      else if (e.key === " ") { e.preventDefault(); if (!e.repeat) a.flicker(true); }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== " ") return;
      // no keyup click on whatever has the focus -- except a control the keyboard reached, whose Space it is
      if (!inField(e) && !keyOwnedByControl() && !radioOwnsKey(e)) e.preventDefault();
      ref.current.flicker(false);
    };
    const onBlur = () => ref.current.flicker(false);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onTab, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onTab, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
