// seconds_on_point, ported from app/js/app.js (S.tStart / S.awayMs / S.hiddenAt and
// secondsOnPoint()): time since the cell was selected, minus the time the tab was hidden.
let tStart = Date.now();
let awayMs = 0;
let hiddenAt = 0;

document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt) { awayMs += Date.now() - hiddenAt; hiddenAt = 0; }
});

/** A new cell was selected: start the clock. */
export function startPoint(): void {
  tStart = Date.now();
  awayMs = 0;
  hiddenAt = document.hidden ? Date.now() : 0;
}

export function secondsOnPoint(): number {
  const away = awayMs + (hiddenAt ? Date.now() - hiddenAt : 0);
  return Math.max(0, Math.round((Date.now() - tStart - away) / 1000));
}
