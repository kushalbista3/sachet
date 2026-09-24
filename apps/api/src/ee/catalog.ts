/**
 * Earth Engine catalog asset IDs Sachet may use.
 *
 * CANDIDATES — shown to the maintainer on 2026-09-24 and awaiting confirmation.
 * In Phase 1 they are only probed for access (metadata lookup, no computation).
 * Both DEM options and both flow-direction options are probed so the choice can be
 * made from real access results. Do not add sources the maintainer has not named.
 */
export interface CatalogEntry {
  key: string;
  assetId: string;
}

export const CATALOG: readonly CatalogEntry[] = [
  { key: 'sentinel2:l2a', assetId: 'COPERNICUS/S2_SR_HARMONIZED' },
  { key: 'sentinel1:grd', assetId: 'COPERNICUS/S1_GRD' },
  { key: 'landsat9:c2l2', assetId: 'LANDSAT/LC09/C02/T1_L2' },
  { key: 'landsat8:c2l2', assetId: 'LANDSAT/LC08/C02/T1_L2' },
  { key: 'landsat7:c2l2', assetId: 'LANDSAT/LE07/C02/T1_L2' },
  { key: 'landsat5:c2l2', assetId: 'LANDSAT/LT05/C02/T1_L2' },
  { key: 'dem:copernicus-glo30', assetId: 'COPERNICUS/DEM/GLO30' },
  { key: 'dem:nasadem', assetId: 'NASA/NASADEM_HGT/001' },
  { key: 'flow:merit-hydro', assetId: 'MERIT/Hydro/v1_0_1' },
  { key: 'flow:hydrosheds-03dir', assetId: 'WWF/HydroSHEDS/03DIR' },
];
