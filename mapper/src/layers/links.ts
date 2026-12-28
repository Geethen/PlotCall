// @ts-nocheck -- verbatim port of untyped app code; the parity test is the check.
// Google Earth and Esri Wayback deep links for a point, copied VERBATIM from app/js/app.js
// (GE_RANGE_D .. googleEarthUrl, 2915-2980, and waybackSiteUrl, 3020-3023). Only `export` was added.
// tests/test_labeller_step2.py runs this file and app.js's own functions in node on the same inputs and
// compares the URLs byte for byte, so a change in one that is not made in the other fails there.
//
// The reasoning in app.js (why the history panel is one point-independent protobuf field, why the camera
// is pinned, and why `search/` and `@camera` sit OUTSIDE the blob so the link survives Google changing
// the encoding) is in the comment above GE_RANGE_D in app.js; it is not repeated here.

export const GE_RANGE_D = 748.30423413;
export const GE_FOV_Y = 35;
//: Field 1.4. Camera-derived, carried verbatim -- see above.
export const GE_BOX = [20.473522761844194, -20.473522761844194,
                50.95188050468606, -51.15988050468607];

/** Just enough protobuf to build the blob above: varints, doubles and
 *  length-delimited submessages, as plain byte arrays. */
export const PB = {
  varint(n) {
    const out = [];
    while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return out;
  },
  key(field, wire) { return PB.varint((field << 3) | wire); },
  vi(field, n) { return PB.key(field, 0).concat(PB.varint(n)); },
  dbl(field, v) {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setFloat64(0, v, true);                 // little-endian
    return PB.key(field, 1).concat([...new Uint8Array(buf.buffer)]);
  },
  ld(field, bytes) {
    return PB.key(field, 2).concat(PB.varint(bytes.length), bytes);
  },
  str(field, s) {
    return PB.ld(field, [...new TextEncoder().encode(s)]);
  },
  b64url(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
};

/** The `data=` blob for one point, with the historical imagery panel open. */
export function googleEarthData(lat, lon) {
  // Encode the doubles from the SAME six-decimal values the search string
  // carries, so the two halves of 1.3.2 cannot disagree about where this is.
  const q = lat.toFixed(6) + ',' + lon.toFixed(6);
  const [qlat, qlon] = q.split(',').map(Number);

  const m132 = PB.dbl(3, qlat).concat(PB.dbl(4, qlon), PB.str(5, q));
  const m13 = PB.ld(2, m132).concat(PB.vi(3, 2), PB.vi(4, 1));
  const m14 = PB.ld(1, GE_BOX.reduce(
    (acc, v, i) => acc.concat(PB.dbl(i + 1, v)), []));
  const m15 = PB.vi(1, 1).concat(PB.ld(2, []), PB.vi(3, 1));   // history ON
  const m1 = PB.ld(3, m13).concat(PB.ld(4, m14), PB.ld(5, m15),
                                  PB.ld(8, PB.vi(1, 1)));
  // Field 9.1 is 2^64-1, past what the varint helper's arithmetic can carry,
  // and it is a constant -- so it is written out rather than computed.
  const u64max = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];
  const tail9 = PB.key(1, 0).concat(u64max, PB.vi(2, 0));
  return PB.b64url(PB.ld(1, m1).concat(
    PB.ld(7, PB.str(1, '0')), PB.ld(8, PB.vi(1, 0)), PB.ld(9, tail9)));
}

export function googleEarthUrl(lat, lon) {
  const at = lat.toFixed(6) + ',' + lon.toFixed(6);
  let data = '';
  // A failure here must cost the panel, never the link.
  try { data = '/data=' + googleEarthData(lat, lon); }
  catch (e) { console.warn('google earth data blob', e); }
  return 'https://earth.google.com/web/search/' + at + '/@' + at + ',0a,'
       + GE_RANGE_D + 'd,' + GE_FOV_Y + 'y,0h,0t,0r' + data;
}

export function waybackSiteUrl(lat, lon) {
  return 'https://livingatlas.arcgis.com/wayback/#active=&mapCenter='
       + lon.toFixed(6) + '%2C' + lat.toFixed(6) + '%2C17';
}
