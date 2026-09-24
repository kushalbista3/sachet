import { parseDate } from '../src/services/measurement.service.js';

describe('parseDate', () => {
  test('accepts a real past date', () => expect(parseDate('2024-02-29')).toBe('2024-02-29'));
  test.each(['2024-02-30', '2023-02-29', '2024-13-01', '2024-1-01', 'yesterday', 20240101, null])('rejects %p', (d) => {
    expect(() => parseDate(d)).toThrow(/YYYY-MM-DD/);
  });
  test('rejects future dates', () => expect(() => parseDate('2099-01-01')).toThrow(/future/));
});
