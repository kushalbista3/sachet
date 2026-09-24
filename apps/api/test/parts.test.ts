import { splitReferenceParts } from '../src/ee/s2/parts.js';

// SYNTHETIC squares near 0°N 0°E (not real places).
const sq = (cx: number, half: number): number[][][] => [[[cx - half, -half], [cx + half, -half], [cx + half, half], [cx - half, half], [cx - half, -half]]];

describe('main outline part', () => {
  test('a single Polygon is its own main part with no others', () => {
    const r = splitReferenceParts({ type: 'Polygon', coordinates: sq(0, 0.001) as never });
    expect(r.mainIndex).toBe(0);
    expect(r.others).toEqual([]);
    expect(r.mainAreaM2).toBeGreaterThan(0);
  });

  test('the largest part is main even when it is not first (like the ICIMOD multipart lakes)', () => {
    const r = splitReferenceParts({ type: 'MultiPolygon', coordinates: [sq(0, 0.0005), sq(0.01, 0.002)] as never });
    expect(r.mainIndex).toBe(1);
    expect(r.others.map((o) => o.partIndex)).toEqual([0]);
    expect(r.others[0]!.areaM2).toBeLessThan(r.mainAreaM2);
  });

  test('equal parts: the lowest index wins (deterministic)', () => {
    const r = splitReferenceParts({ type: 'MultiPolygon', coordinates: [sq(0, 0.001), sq(0.01, 0.001)] as never });
    expect(r.mainIndex).toBe(0);
  });
});
