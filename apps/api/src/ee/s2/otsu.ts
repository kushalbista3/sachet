/**
 * Otsu's threshold on a fixed-bin histogram (pure, deterministic).
 * The histogram itself is computed in Earth Engine (ee.Reducer.fixedHistogram);
 * only the resulting bin counts are passed here.
 */

export interface FixedHistogram {
  /** Lower edge of the first bin. */
  min: number;
  /** Width of every bin. */
  binWidth: number;
  /** Pixel counts per bin (may be fractional when EE weights edge pixels). */
  counts: number[];
}

export interface OtsuResult {
  /** Values strictly above this are the upper (water) class. Null when not computable. */
  threshold: number | null;
  /** Between-class variance / total variance, 0–1. Higher = better separated. */
  separability: number;
  lowerFraction: number;
  upperFraction: number;
  totalCount: number;
  separable: boolean;
  /** Why the histogram was judged not separable, if it was not. */
  failure?: 'empty' | 'single_class' | 'low_separability' | 'minority_class_too_small';
}

export interface OtsuCriteria {
  /** Minimum between-class / total variance ratio. */
  minSeparability: number;
  /** Minimum fraction of pixels in the smaller class. */
  minClassFraction: number;
}

export function otsu(hist: FixedHistogram, criteria: OtsuCriteria): OtsuResult {
  const { min, binWidth, counts } = hist;
  const n = counts.length;
  const total = counts.reduce((a, c) => a + c, 0);
  const none = { threshold: null, separability: 0, lowerFraction: 0, upperFraction: 0, totalCount: total, separable: false };
  if (n === 0 || total <= 0) return { ...none, failure: 'empty' };

  const centre = (i: number) => min + (i + 0.5) * binWidth;
  let sumAll = 0;
  for (let i = 0; i < n; i++) sumAll += counts[i]! * centre(i);
  const meanAll = sumAll / total;
  let totalVar = 0;
  for (let i = 0; i < n; i++) totalVar += counts[i]! * (centre(i) - meanAll) ** 2;
  totalVar /= total;
  if (totalVar === 0) return { ...none, failure: 'single_class' };

  // Split after bin k: lower class = bins 0..k, upper class = bins k+1..n-1.
  // The first maximum wins, so ties resolve deterministically.
  let bestK = -1;
  let bestVar = -1;
  let w0 = 0;
  let sum0 = 0;
  for (let k = 0; k < n - 1; k++) {
    w0 += counts[k]!;
    sum0 += counts[k]! * centre(k);
    const w1 = total - w0;
    if (w0 === 0 || w1 === 0) continue;
    const mu0 = sum0 / w0;
    const mu1 = (sumAll - sum0) / w1;
    const between = (w0 / total) * (w1 / total) * (mu0 - mu1) ** 2;
    if (between > bestVar) {
      bestVar = between;
      bestK = k;
    }
  }
  if (bestK < 0) return { ...none, failure: 'single_class' };

  let lower = 0;
  for (let i = 0; i <= bestK; i++) lower += counts[i]!;
  const lowerFraction = lower / total;
  const upperFraction = 1 - lowerFraction;
  const separability = bestVar / totalVar;
  const threshold = min + (bestK + 1) * binWidth;
  const base = { threshold, separability, lowerFraction, upperFraction, totalCount: total };

  if (separability < criteria.minSeparability) return { ...base, separable: false, failure: 'low_separability' };
  if (Math.min(lowerFraction, upperFraction) < criteria.minClassFraction) {
    return { ...base, separable: false, failure: 'minority_class_too_small' };
  }
  return { ...base, separable: true };
}

/** Converts EE fixedHistogram output ([[binMin, count], ...]) into a FixedHistogram. */
export function fromEeFixedHistogram(rows: unknown, min: number, max: number, bins: number): FixedHistogram {
  const binWidth = (max - min) / bins;
  const counts = new Array<number>(bins).fill(0);
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const [lo, c] = row as [number, number];
      const i = Math.round((lo - min) / binWidth);
      if (i >= 0 && i < bins && Number.isFinite(c)) counts[i]! += c;
    }
  }
  return { min, binWidth, counts };
}
