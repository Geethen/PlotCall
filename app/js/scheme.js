// @ts-check
// What one answer consists of: a class for each labelled date.
//
// The app used to say `c2018` and `c2024` everywhere. Everything that depends on
// HOW MANY dates there are, or what they are called, is asked of this object
// instead, so a one-date campaign is a different list and not a different app.
//
// The names in the data are unchanged: a date labelled "2018" is still the
// draft key `c2018` and the column `class_2018`, so saved work and existing
// Sheets carry on.
//
// Pure -- no DOM, no app state -- and run in node by tests/test_settings.py.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.makeScheme = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** @param {Array<{label:string, slug:string, col:string, date:string, year:number}>} dates */
  return function makeScheme(dates) {
    const two = dates.length > 1;
    const first = dates[0], last = dates[dates.length - 1];
    const key = d => 'c' + d.slug;
    const keys = dates.map(key);

    const scheme = {
      dates, two, first, last, key, keys,

      /** The unanswered form. */
      blank() { return Object.fromEntries(keys.map(k => [k, null])); },
      /** Just the class answers out of anything carrying them. */
      pick(from) { return Object.fromEntries(keys.map(k => [k, from[k] || null])); },
      any(calls) { return keys.some(k => !!calls[k]); },
      complete(calls) { return keys.every(k => !!calls[k]); },
      /** The first date with no answer, or null. */
      missing(calls) { return dates.find(d => !calls[key(d)]) || null; },
      changed(calls) {
        return two && scheme.complete(calls) && calls[keys[0]] !== calls[keys[1]];
      },
      /** `A -> B`; with one date, just the class. */
      describe(calls) { return keys.map(k => calls[k]).join(' -> '); },

      /** The answer columns of a saved row. ONE DATE WRITES NO TRANSITION: an
       *  `is_change` of 0 on a single-date label would claim stability nobody
       *  assessed. */
      toRecord(calls, usable) {
        const rec = {};
        for (const d of dates) rec[d.col] = usable ? calls[key(d)] : '';
        if (two) {
          rec.transition = usable ? scheme.describe(calls) : '';
          rec.is_change = usable ? (scheme.changed(calls) ? 1 : 0) : '';
        }
        return rec;
      },
      fromRecord(rec) {
        return Object.fromEntries(dates.map(d => {
          const v = rec[d.col];      // a Sheet hands a class called `1` back as a number
          return [key(d), v === undefined || v === null || v === '' ? null : String(v)];
        }));
      },
      /** What a saved row says, or '' for "cannot interpret". Compared with a
       *  calibration point's `reference`, which is a transition for two dates
       *  and a class for one. */
      said(rec) { return two ? (rec.transition || '') : String(rec[first.col] || ''); },

      /** The export's columns, in order. */
      columns() {
        return ['campaign', 'batch_id', 'point_id', 'lon', 'lat']
          .concat(dates.map(d => d.col))
          .concat(two ? ['transition', 'is_change'] : [])
          .concat(['flags', 'confidence'])
          .concat(two ? ['change_year'] : [])
          .concat(['notes', 'calibration', 'reference', 'channel', 'rank', 'score',
                   'expert_id', 'labeller', 'labelled_at', 'seconds_on_point',
                   'uninterpretable_reason', 'imagery_a', 'imagery_b', 'app_version']);
      },
      /** True when a Code.gs that predates configurable dates can store this. */
      legacyColumns() {
        return dates.length === 2 && first.col === 'class_2018' && last.col === 'class_2024';
      },

      /** Answers to "when did it change": before the first date, each year up to
       *  the last, or unclear. */
      changeYears() {
        const out = ['<' + first.year];
        for (let y = first.year; y <= last.year; y++) out.push(String(y));
        return out.concat('unclear');
      }
    };
    return scheme;
  };
});
