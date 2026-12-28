// E-means: mini-batch k-means with an exponential-moving-average update, TypeScript port of the NumPy/CPU
// path (`NumpyEmeans`) of facebookresearch/faiss `contrib/e_means`.
//
//   Copyright (c) Meta Platforms, Inc. and affiliates.
//   This source code is licensed under the MIT license found in the LICENSE file in the root directory of
//   the faiss source tree (https://github.com/facebookresearch/faiss, MIT License).
//   Paper: "E-Means: Scaling Laws for Mini-Batch K-Means", https://arxiv.org/abs/2611.09501
//   This port keeps the upstream variable names; `base.py:N` / `e_means.py:N` / `distances.cpp:N` cite the
//   line the code follows (files as of the faiss main branch read on 2026-11-25; distances.cpp is
//   faiss/utils/distances.cpp, which holds the three C++ helpers the NumPy class calls).
//
// WHAT IS PORTED: the initialisation (`_train_rows`, e_means.py:781-789), the batch and step scaling laws
// (base.py:61-99, 151-171) with the d <= 16 quality-batch rule (base.py:102-112), the cosine step schedule
// (base.py:215-219), the EMA centroid update (e_means.py:627-692), the default cluster revival for this d
// and k -- cost-based, `unused_threshold=None` (base.py:275-283, 289-314, e_means.py:283-346) -- including the
// removal statistics and axes the faiss helpers compute (distances.cpp:1048-1118), fractional epochs
// (base.py:174-184) and the closing means (e_means.py:718-752).
// WHAT IS NOT: the "closing handover" of `train` (e_means.py:348-417, base.py:187-199), which re-labels the
// last pass's rows a revived centroid held. Without it upstream uses the documented alternative (README
// "Cluster revival": "Without captured assignments, both centroids of a last-pass split return the mean of
// the points assigned to them after it", e_means.py:336-339), which is what this does; the comparison test
// runs NumpyEmeans with closing_handover=False to match. Also not ported: mass-based revival (a numeric
// `unused_threshold`), spherical mode, the GPU / torch / quantized / distributed classes.
// RNG: upstream draws permutations and axes from NumPy's RandomState (Mersenne twister); this uses a small
// seeded generator, so a seed here is not a seed there -- results are compared as distributions.

// ── constants (base.py:17-77) ──────────────────────────────────────────────────────────────────────────
const _ALPHA_MIN_FACTOR = 0.1;                   // base.py:18
const _CHECK_UNUSED_EVERY = 5;                   // base.py:21
const _INIT_USAGE = 2 ** -16;                    // base.py:28
const _REMOVAL_THRESHOLD = 0.3;                  // base.py:36
const _SPLIT_GAIN = 2 / Math.PI;                 // base.py:43
const _AUTO_QUALITY_MAX_D = 16;                  // base.py:59
const _BATCH_LAWS: Record<string, [number, number, number, number]> = {   // base.py:67-70 (C_B, b_k, b_n, b_T)
  throughput: [0.035134, 0.134749, 0.876473, 0.813344],
  quality: [0.00439175, 0.134749, 0.876473, 0.813344],
};
const _ALPHA_LAW: [number, number, number, number, number] = [0.8244, -0.4617, 0.9003, -0.4498, -0.1057]; // base.py:77

const f32 = Math.fround;

// ── scaling laws ───────────────────────────────────────────────────────────────────────────────────────
/** base.py:80-86 */
export function _round_power_of_two(value: number): number {
  if (value <= 1) return 1;
  const low = 2 ** Math.floor(Math.log2(value));
  const high = 2 * low;
  return value / low < high / value ? low : high;
}

/** base.py:89-99: initial EMA step coupled to a batch size by the fitted step law (Equation 6). */
export function _step_law(n: number, k: number, nepochs: number, batch_size: number): number {
  const [coefficient, k_exp, batch_exp, n_exp, iter_exp] = _ALPHA_LAW;
  const alpha0 = coefficient * k ** k_exp * batch_size ** batch_exp * n ** n_exp * nepochs ** iter_exp;
  return Math.min(Math.max(alpha0, 1e-4), 1.0);
}

/** base.py:102-112 */
export function _resolve_batch_law(batch_law: string, d: number): [string, string] {
  if (batch_law !== "auto") return [batch_law, "requested"];
  if (d <= _AUTO_QUALITY_MAX_D) return ["quality", `d <= ${_AUTO_QUALITY_MAX_D}`];
  return ["throughput", `d > ${_AUTO_QUALITY_MAX_D}`];
}

/** base.py:151-171 */
export function _resolve_recipe(n: number, k: number, nepochs: number, batch_law: string,
                                batch_size: number | null, alpha0: number | null): [number, number] {
  if (batch_size === null) {
    const law = _BATCH_LAWS[batch_law];
    if (!law) throw new Error(`unknown batch_law ${batch_law}`);
    const [coefficient, k_exp, n_exp, iter_exp] = law;
    const raw_batch = coefficient * k ** k_exp * n ** n_exp * nepochs ** iter_exp;
    batch_size = _round_power_of_two(raw_batch);
    // These intentionally differ: they reproduce the two fitted recipes (base.py:161).
    if (batch_law === "throughput") batch_size = Math.min(batch_size, _round_power_of_two(n / 2));
    else batch_size = Math.min(batch_size, Math.floor(n / 2));
    batch_size = Math.max(1, Math.min(batch_size, n));
  } else {
    batch_size = Math.min(Math.trunc(batch_size), n);
  }
  if (alpha0 === null) alpha0 = _step_law(n, k, nepochs, batch_size);
  return [batch_size, alpha0];
}

/** Python's round(): ties to even. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** base.py:174-184: whole passes, a rounded fractional prefix, then moving closing. */
export function _epoch_rows(n: number, nepochs: number): number[] {
  const whole = Math.floor(nepochs);
  const remainder = roundHalfEven((nepochs - whole) * n);
  if (whole === 0) return [remainder];
  const out: number[] = Array(whole - 1).fill(n);
  if (remainder) out.push(remainder);
  out.push(n);
  return out;
}

/** base.py:202-212 */
export function _epoch_seed(seed: number, iteration: number): number {
  let s = (seed * 1000003 + iteration) % 2 ** 32;
  if (s === seed % 2 ** 32) s = (s + 0x9e3779b9) % 2 ** 32;
  return s;
}

/** base.py:215-219: cosine-anneal an EMA step towards one tenth of its initial value (Equation 5). */
export function _scheduled_alpha(alpha0: number, step: number, total_steps: number): number {
  const fraction = Math.min(step, total_steps) / Math.max(1, total_steps);
  const cosine = 0.5 * (1.0 + Math.cos(Math.PI * fraction));
  return alpha0 * (_ALPHA_MIN_FACTOR + (1.0 - _ALPHA_MIN_FACTOR) * cosine);
}

// ── a small seeded generator (stands in for np.random.RandomState) ─────────────────────────────────────
class Rng {
  private s: number;
  private spare: number | null = null;
  constructor(seed: number) { this.s = seed >>> 0; }
  /** mulberry32 */
  random(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** Fisher-Yates, like RandomState.permutation */
  permutation(n: number): Int32Array {
    const p = new Int32Array(n);
    for (let i = 0; i < n; i++) p[i] = i;
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      const t = p[i]!; p[i] = p[j]!; p[j] = t;
    }
    return p;
  }
  standard_normal(): number {
    if (this.spare !== null) { const v = this.spare; this.spare = null; return v; }
    let u = 0, v = 0, r = 0;
    do { u = 2 * this.random() - 1; v = 2 * this.random() - 1; r = u * u + v * v; } while (r >= 1 || r === 0);
    const m = Math.sqrt((-2 * Math.log(r)) / r);
    this.spare = v * m;
    return u * m;
  }
}

// ── float32 helpers ────────────────────────────────────────────────────────────────────────────────────
const _f32 = new Float32Array(1), _u32 = new Uint32Array(_f32.buffer);
/** np.nextafter(value, +inf) for a float32 (e_means.py:94-109 `_separate_splits`). */
function nextafter32Up(value: number): number {
  _f32[0] = value;
  if (!Number.isFinite(_f32[0]!)) return _f32[0]!;
  if (_f32[0] === 0) { _u32[0] = 1; return _f32[0]!; }
  _u32[0] = _f32[0]! > 0 ? _u32[0]! + 1 : _u32[0]! - 1;
  return _f32[0]!;
}
function nextafter32Down(value: number): number {
  _f32[0] = value;
  if (!Number.isFinite(_f32[0]!)) return _f32[0]!;
  if (_f32[0] === 0) { _u32[0] = 0x80000001; return _f32[0]!; }
  _u32[0] = _f32[0]! > 0 ? _u32[0]! - 1 : _u32[0]! + 1;
  return _f32[0]!;
}

export interface EmeansOptions {
  /** passes over the data, may be fractional (base: default 5) */
  nepochs?: number;
  batch_size?: number | null;
  alpha0?: number | null;
  /** "auto" (default) | "quality" | "throughput" */
  batch_law?: string;
  seed?: number;
}
export interface EmeansResult {
  /** k x d, row-major */
  centroids: Float32Array;
  /** mean squared distance of every row to its nearest FINAL centroid (upstream `assign`) */
  loss: number;
  recipe: { batch_size: number; alpha0: number; batch_law: string; batch_law_reason: string; total_steps: number; epoch_rows: number[]; nepochs: number };
  n_splits: number;
  ms: number;
}

/**
 * Train on `x` (n rows of d float32). e_means.py:776-842 `_train_rows` with capture_assignments=False.
 */
export function emeans(x: Float32Array, n: number, d: number, k: number, opts: EmeansOptions = {}): EmeansResult {
  const t0 = performance.now();
  const nepochs = opts.nepochs ?? 5;                                   // e_means.py:199-200
  const seed = Math.trunc(opts.seed ?? 1234);
  const batch_law_req = opts.batch_law ?? "auto";
  if (n < k) throw new Error(`e-means needs at least k=${k} rows, got ${n}`);

  // initialisation: "random initialization from the data" (e_means.py:781-788)
  const init = new Rng(seed).permutation(n);
  const centroids = new Float32Array(k * d);                           // self._centroids
  for (let j = 0; j < k; j++) {
    const src = n === k ? j : init[j]!;
    for (let c = 0; c < d; c++) centroids[j * d + c] = x[src * d + c]!;
  }
  const usage = new Float32Array(k).fill(_INIT_USAGE);                 // e_means.py:450
  const split_rng = new Rng(seed);                                     // np.random.RandomState(self.seed), e_means.py:452
  // cost-based revival is the default for k > 1 (base.py:275-283); mass-based is not ported
  const removal_revival = k > 1;
  const D1 = d + 1;
  const removal_stats = new Float32Array(k * D1);                      // e_means.py:457: [U / _axis_scale | R]
  let axis_scale = 1.0;
  const batch_removal = new Float32Array(k * D1);                      // e_means.py:459: [sum p y | sum d2 - d1]
  const axes = new Float32Array(k * d);                                // e_means.py:484-486 `_initial_removal_axes`
  for (let j = 0; j < k; j++) {
    let norm = 0;
    for (let c = 0; c < d; c++) { const v = split_rng.standard_normal(); axes[j * d + c] = v; norm += v * v; }
    norm = Math.sqrt(norm);
    for (let c = 0; c < d; c++) axes[j * d + c] = f32(axes[j * d + c]! / norm);
  }
  // recipe (base.py:379-440 `_resolve_run_recipe`)
  const [batch_law, batch_law_reason] = _resolve_batch_law(batch_law_req, d);
  const [batch_size, alpha0] = _resolve_recipe(n, k, nepochs, batch_law, opts.batch_size ?? null, opts.alpha0 ?? null);
  const epoch_rows = _epoch_rows(n, nepochs);
  const epoch_steps = epoch_rows.map((rows) => Math.ceil(rows / batch_size));
  const total_steps = epoch_steps.reduce((a, b) => a + b, 0);

  let n_splits = 0;
  let step = 0;
  let pass_counts = new Float64Array(k);
  let pass_sums: Float32Array | null = null;
  const batch_stats = new Float32Array(k * D1);                        // sums | counts (e_means.py:451)
  const d1 = new Float64Array(batch_size), d2 = new Float64Array(batch_size);
  const labels = new Int32Array(batch_size);
  const sums_view = batch_stats;

  /** e_means.py:419-434 `_assign_rows` with the two nearest: squared distances, ties to the lowest index. */
  const assignRow = (row: number, i: number): void => {
    let b1 = Infinity, b2 = Infinity, l1 = -1;
    const base = row * d;
    for (let j = 0; j < k; j++) {
      let s = 0;
      const cb = j * d;
      for (let c = 0; c < d; c++) { const t = x[base + c]! - centroids[cb + c]!; s += t * t; }
      if (s < b1) { b2 = b1; b1 = s; l1 = j; } else if (s < b2) { b2 = s; }
    }
    d1[i] = b1; d2[i] = b2; labels[i] = l1;
  };

  /** e_means.py:540-620 `_accumulate_core`, one logical batch against one fixed centroid snapshot. */
  const accumulate = (batch: Int32Array, begin: number, end: number): number => {
    batch_stats.fill(0);
    let objective = 0;
    const m = end - begin;
    for (let i = 0; i < m; i++) {
      const row = batch[begin + i]!;
      assignRow(row, i);
      const a = labels[i]!;
      if (removal_revival) {
        // distances.cpp:1048-1078 accumulate_removal_stats
        const base = row * d, cb = a * d;
        let p = 0;
        for (let c = 0; c < d; c++) p += (x[base + c]! - centroids[cb + c]!) * axes[cb + c]!;
        p = f32(p);
        const rb = a * D1;
        for (let c = 0; c < d; c++) batch_removal[rb + c] = batch_removal[rb + c]! + p * (x[base + c]! - centroids[cb + c]!);
        const margin = d2[i]! - d1[i]!;
        batch_removal[rb + d] = batch_removal[rb + d]! + (Number.isFinite(margin) ? margin : 0);
      }
      objective += d1[i]!;
      // distances.cpp:1025-1046 accumulate_cluster_sums
      const sb = a * D1, base = row * d;
      for (let c = 0; c < d; c++) sums_view[sb + c] = sums_view[sb + c]! + x[base + c]!;
      sums_view[sb + d] = sums_view[sb + d]! + 1;
    }
    return objective;
  };

  /** e_means.py:627-692 `_apply_statistics` (the removal-statistics part first, as upstream). */
  const applyStatistics = (alpha: number, decay: number, replace_usage: boolean): void => {
    const stats = removal_stats;
    if (removal_revival) {
      for (let j = 0; j < k; j++) stats[j * D1 + d] = f32(decay * stats[j * D1 + d]! + alpha * batch_removal[j * D1 + d]!);
      let scale = axis_scale * decay;
      if (!(scale > 2.0 ** -32)) {
        for (let j = 0; j < k; j++) for (let c = 0; c < d; c++) stats[j * D1 + c] = f32(stats[j * D1 + c]! * scale);
        scale = 1.0;
      }
      axis_scale = scale;
      // distances.cpp:1080-1118 update_removal_axes, over the touched rows (counts > 0)
      const weight = alpha / scale;
      for (let j = 0; j < k; j++) {
        if (!(sums_view[j * D1 + d]! > 0)) continue;
        let norm2 = 0;
        for (let c = 0; c < d; c++) {
          const u = f32(stats[j * D1 + c]! + weight * batch_removal[j * D1 + c]!);
          stats[j * D1 + c] = u;
          norm2 += u * u;
        }
        const norm = Math.sqrt(norm2);
        if (norm > 0) for (let c = 0; c < d; c++) axes[j * d + c] = f32(stats[j * D1 + c]! / norm);
        for (let c = 0; c <= d; c++) batch_removal[j * D1 + c] = 0;
      }
    }
    for (let j = 0; j < k; j++) {
      pass_counts[j] = pass_counts[j]! + sums_view[j * D1 + d]!;
      if (pass_sums) for (let c = 0; c < d; c++) pass_sums[j * d + c] = f32(pass_sums[j * d + c]! + sums_view[j * D1 + c]!);
    }
    if (!replace_usage) for (let j = 0; j < k; j++) usage[j] = usage[j]! * decay;
    for (let j = 0; j < k; j++) {
      const counts = sums_view[j * D1 + d]!;
      if (!(counts > 0)) continue;
      const retained = replace_usage ? 0 : usage[j]!;
      const mass = f32(retained + alpha * counts);
      const weight = f32((alpha * counts) / mass);
      for (let c = 0; c < d; c++) {
        const mean = sums_view[j * D1 + c]! / counts;
        centroids[j * d + c] = weight === 1 ? f32(mean) : f32(centroids[j * d + c]! + weight * (mean - centroids[j * d + c]!));
      }
      usage[j] = mass;
    }
  };

  /** base.py:289-308 `_choose_removal_splits` + 310-314 `_choose_removal_donors` */
  const chooseRemovalSplits = (): [number[], number[]] | null => {
    const removal = new Float64Array(k), axis_norm = new Float64Array(k);
    for (let j = 0; j < k; j++) {
      removal[j] = removal_stats[j * D1 + d]!;
      let s = 0;
      for (let c = 0; c < d; c++) s += removal_stats[j * D1 + c]! * removal_stats[j * D1 + c]!;
      axis_norm[j] = axis_scale * Math.sqrt(s);
    }
    const sorted = Array.from(removal).sort((a, b) => a - b);
    const median = k % 2 ? sorted[(k - 1) / 2]! : (sorted[k / 2 - 1]! + sorted[k / 2]!) / 2;      // np.median
    const candidates: number[] = [];
    for (let j = 0; j < k; j++) if (removal[j]! <= 0 || removal[j]! < _REMOVAL_THRESHOLD * median) candidates.push(j);
    if (candidates.length === 0) return null;
    const kept = candidates.slice().sort((a, b) => removal[a]! - removal[b]! || a - b);           // stable argsort
    const isKept = new Uint8Array(k);
    for (const j of kept) isKept[j] = 1;
    const donorsAll: number[] = [];
    for (let j = 0; j < k; j++) if (usage[j]! > 0 && !isKept[j]) donorsAll.push(j);
    donorsAll.sort((a, b) => f32(-axis_norm[a]!) - f32(-axis_norm[b]!) || a - b);                  // base.py:314
    const m = Math.min(kept.length, donorsAll.length);
    const donors = donorsAll.slice(0, m), keptM = kept.slice(0, m);
    let paid = 0;                                                                                  // np.cumprod(pays).sum()
    for (let i = 0; i < m; i++) {
      const gain = _SPLIT_GAIN * f32(axis_norm[donors[i]!]!);
      const pays = removal[keptM[i]!]! <= 0 || gain > removal[keptM[i]!]!;
      if (!pays) break;
      paid++;
    }
    return paid ? [donors.slice(0, paid), keptM.slice(0, paid)] : null;
  };

  /** e_means.py:311-346 `_apply_splits` (cost-based, no handover) */
  const applySplits = (source: number[], target: number[]): void => {
    for (let i = 0; i < source.length; i++) {
      const s = source[i]!, t = target[i]!;
      // c_j -/+ s_j u_j, s_j = sqrt(2 ||U_j|| / (pi N_j)), N_j before halving (e_means.py:312-322)
      let norm2 = 0;
      for (let c = 0; c < d; c++) norm2 += removal_stats[s * D1 + c]! * removal_stats[s * D1 + c]!;
      const norm = axis_scale * Math.sqrt(norm2), mass = usage[s]!;
      const valid = norm > 0 && mass > 0 && Number.isFinite(norm) && Number.isFinite(mass);
      const spread = Math.sqrt((2.0 * (valid ? norm / mass : 0)) / Math.PI);
      const donor = new Float32Array(d), child = new Float32Array(d);
      for (let c = 0; c < d; c++) {
        const off = spread * axes[s * d + c]!;
        donor[c] = centroids[s * d + c]! - off;
        child[c] = centroids[s * d + c]! + off;
      }
      // _separate_splits (e_means.py:94-109): identical copies are moved apart along coordinate 0
      let collapsed = true;
      for (let c = 0; c < d; c++) if (donor[c] !== child[c]) { collapsed = false; break; }
      if (collapsed) {
        let nb = nextafter32Up(child[0]!);
        if (!Number.isFinite(nb)) nb = nextafter32Down(child[0]!);
        child[0] = nb;
      }
      const half_usage = f32(usage[s]! / 2.0);
      usage[s] = half_usage;
      centroids.set(donor, s * d);
      usage[t] = half_usage;
      centroids.set(child, t * d);
      for (let c = 0; c <= d; c++) {
        removal_stats[s * D1 + c] = f32(removal_stats[s * D1 + c]! / 2);
        removal_stats[t * D1 + c] = removal_stats[s * D1 + c]!;
      }
      for (let c = 0; c < d; c++) axes[t * d + c] = axes[s * d + c]!;
      // last pass, no handover: neither end keeps rows from before the split (e_means.py:336-339)
      if (pass_sums) {
        for (let c = 0; c < d; c++) pass_sums[s * d + c] = pass_sums[t * d + c] = 0;
        pass_counts[s] = pass_counts[t] = 0;
      }
    }
    n_splits += source.length;
  };

  // ── the epochs (e_means.py:804-835) ──
  for (let epoch = 0; epoch < epoch_rows.length; epoch++) {
    const rows = epoch_rows[epoch]!;
    // _start_epoch (e_means.py:488-497)
    pass_counts = new Float64Array(k);
    pass_sums = epoch === epoch_rows.length - 1 ? new Float32Array(k * d) : null;
    const order = new Rng(_epoch_seed(seed, epoch)).permutation(n);
    for (let begin = 0; begin < rows; begin += batch_size) {
      const end = Math.min(begin + batch_size, rows);
      accumulate(order, begin, end);                                  // stats for the logical batch
      // base.py:336-374 `update`
      const alpha = _scheduled_alpha(alpha0, step, total_steps);
      applyStatistics(alpha, 1.0 - alpha, alpha === 1);
      if ((step + 1) % _CHECK_UNUSED_EVERY === 0 && removal_revival) {   // base.py:365-367 `_finish_step`
        const sp = chooseRemovalSplits();                                // base.py:285-287 `_revive_unused`
        if (sp) applySplits(sp[0], sp[1]);
      }
      step++;
    }
  }
  // finalize (e_means.py:718-752): the closing means of the last pass; unassigned centroids keep their position
  for (let j = 0; j < k; j++) {
    if (pass_counts[j]! > 0) for (let c = 0; c < d; c++) centroids[j * d + c] = f32(pass_sums![j * d + c]! / f32(pass_counts[j]!));
  }
  // upstream `assign` on all rows: the loss reported is mean squared distance to the nearest FINAL centroid
  let total = 0;
  for (let i = 0; i < n; i++) {
    let best = Infinity;
    for (let j = 0; j < k; j++) {
      let s = 0;
      for (let c = 0; c < d; c++) { const t = x[i * d + c]! - centroids[j * d + c]!; s += t * t; }
      if (s < best) best = s;
    }
    total += best;
  }
  return {
    centroids, loss: total / n, n_splits,
    recipe: { batch_size, alpha0, batch_law, batch_law_reason, total_steps, epoch_rows, nepochs },
    ms: performance.now() - t0,
  };
}
