/** Lake names from the sourced data file: applied on read, never written; record names win. */
import { parseLakeNames, withLakeName } from '../src/registry/lakeNames.js';

// SYNTHETIC file content (not the real config).
const file = parseLakeNames({ source: 'Test source, Table 1', citation: 'Test citation', note: '', names: { GL000001E00001N: 'Test Lake' } });

describe('lake names', () => {
  test('a listed lake gets its name and the stated source', () => {
    expect(withLakeName({ lakeId: 'GL000001E00001N', name: null }, file)).toEqual({ lakeId: 'GL000001E00001N', name: 'Test Lake', nameSource: 'Test source, Table 1' });
  });
  test('a name already on the lake record wins', () => {
    expect(withLakeName({ lakeId: 'GL000001E00001N', name: 'Recorded' }, file)).toMatchObject({ name: 'Recorded', nameSource: 'lake record' });
  });
  test('an unlisted lake stays unnamed, with no source', () => {
    expect(withLakeName({ lakeId: 'GL000002E00002N' }, file)).toMatchObject({ name: null, nameSource: null });
  });
  test('the real file parses and every ID is well formed', async () => {
    const { readFileSync } = await import('node:fs');
    const real = parseLakeNames(JSON.parse(readFileSync(new URL('../config/lake-names.json', import.meta.url), 'utf8')));
    expect(real.source).toBe('ICIMOD 2020, Table 5.6');
    expect(Object.keys(real.names)).toHaveLength(10);
    expect(real.names['GL086925E27898N']).toBe('Imja Tsho');
  });
});
