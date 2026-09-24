import { fromEeFixedHistogram, otsu, type FixedHistogram } from '../src/ee/s2/otsu.js';
import { PARAMS } from '../src/ee/s2/params.js';

const { min, max, bins } = PARAMS.histogram;
const binWidth = (max - min) / bins;
const criteria = PARAMS.otsu;

/** Synthetic fixed-bin histogram from Gaussian components (algorithm test input, not observations). */
function gaussians(components: { mean: number; sd: number; n: number }[]): FixedHistogram {
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < bins; i++) {
    const x = min + (i + 0.5) * binWidth;
    for (const { mean, sd, n } of components) {
      counts[i]! += (n * binWidth * Math.exp(-0.5 * ((x - mean) / sd) ** 2)) / (sd * Math.sqrt(2 * Math.PI));
    }
  }
  return { min, binWidth, counts };
}

describe('otsu', () => {
  test('bimodal histogram: threshold lies between the modes and is separable', () => {
    const r = otsu(gaussians([{ mean: -0.4, sd: 0.08, n: 7000 }, { mean: 0.3, sd: 0.08, n: 3000 }]), criteria);
    expect(r.separable).toBe(true);
    expect(r.threshold).not.toBeNull();
    expect(r.threshold!).toBeGreaterThan(-0.4);
    expect(r.threshold!).toBeLessThan(0.3);
    expect(r.upperFraction).toBeCloseTo(0.3, 1);
    expect(r.separability).toBeGreaterThan(0.8);
  });

  test('equal, symmetric modes split at the midpoint (to one bin)', () => {
    const r = otsu(gaussians([{ mean: -0.3, sd: 0.05, n: 5000 }, { mean: 0.3, sd: 0.05, n: 5000 }]), criteria);
    expect(Math.abs(r.threshold!)).toBeLessThanOrEqual(binWidth);
  });

  test('threshold falls on a bin edge', () => {
    const r = otsu(gaussians([{ mean: -0.35, sd: 0.1, n: 6000 }, { mean: 0.25, sd: 0.1, n: 4000 }]), criteria);
    const k = (r.threshold! - min) / binWidth;
    expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-9);
  });

  test('is deterministic', () => {
    const h = gaussians([{ mean: -0.2, sd: 0.1, n: 8000 }, { mean: 0.4, sd: 0.06, n: 2000 }]);
    expect(otsu(h, criteria)).toEqual(otsu(h, criteria));
  });

  test('unimodal histogram is not separable', () => {
    const r = otsu(gaussians([{ mean: 0, sd: 0.15, n: 10000 }]), criteria);
    expect(r.separable).toBe(false);
    expect(r.failure).toBe('low_separability');
  });

  test('single Gaussian has η ≈ 2/π and is rejected', () => {
    const r = otsu(gaussians([{ mean: 0, sd: 0.1, n: 10000 }]), criteria);
    expect(r.separability).toBeCloseTo(2 / Math.PI, 2);
    expect(r.separable).toBe(false);
  });

  test('flat (uniform) histogram has η ≈ 0.75 and is rejected', () => {
    const counts = new Array<number>(bins).fill(0).map((_, i) => (i >= 100 && i < 300 ? 50 : 0));
    const r = otsu({ min, binWidth, counts }, criteria);
    expect(r.separability).toBeCloseTo(0.75, 2);
    expect(r.separable).toBe(false);
  });

  test('tiny minority class is rejected even when well separated', () => {
    const r = otsu(gaussians([{ mean: -0.6, sd: 0.03, n: 9850 }, { mean: 0.7, sd: 0.03, n: 150 }]), criteria);
    expect(r.separable).toBe(false);
    expect(r.separability).toBeGreaterThan(PARAMS.otsu.minSeparability);
    expect(r.failure).toBe('minority_class_too_small');
  });

  test('empty histogram', () => {
    const r = otsu({ min, binWidth, counts: new Array(bins).fill(0) }, criteria);
    expect(r).toMatchObject({ separable: false, failure: 'empty', threshold: null });
    expect(otsu({ min, binWidth, counts: [] }, criteria).failure).toBe('empty');
  });

  test('all pixels in one bin', () => {
    const counts = new Array<number>(bins).fill(0);
    counts[200] = 1234;
    expect(otsu({ min, binWidth, counts }, criteria)).toMatchObject({ separable: false, failure: 'single_class' });
  });

  test('two occupied bins give the boundary between them', () => {
    const counts = new Array<number>(bins).fill(0);
    counts[100] = 600;
    counts[300] = 400;
    const r = otsu({ min, binWidth, counts }, criteria);
    expect(r.separable).toBe(true);
    expect(r.threshold).toBeCloseTo(min + 101 * binWidth, 12);
    expect(r.separability).toBeCloseTo(1, 12);
  });
});

describe('fromEeFixedHistogram', () => {
  test('maps [binMin, count] rows to bins and ignores malformed rows', () => {
    const h = fromEeFixedHistogram([[-1, 5], [-0.995, 2], [0.995, 7], ['x', 1], [2, 9], null], min, max, bins);
    expect(h.counts[0]).toBe(5);
    expect(h.counts[1]).toBe(2);
    expect(h.counts[399]).toBe(7);
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(14);
    expect(h.binWidth).toBeCloseTo(0.005, 12);
  });

  test('non-array input gives an empty histogram', () => {
    expect(fromEeFixedHistogram(null, min, max, bins).counts.every((c) => c === 0)).toBe(true);
  });
});
