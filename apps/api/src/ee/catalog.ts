/**
 * Earth Engine catalog asset IDs Sachet may use.
 *
 * `confirmed: true` = confirmed by the maintainer for use (2026-09-24: Sentinel-2 L2A and
 * Copernicus GLO30). Unconfirmed entries are only probed for access and must not be
 * used in processing. Do not add sources the maintainer has not named.
 */
export interface CatalogEntry {
  key: string;
  assetId: string;
  confirmed: boolean;
}

export const CATALOG: readonly CatalogEntry[] = [
  { key: 'sentinel2:l2a', assetId: 'COPERNICUS/S2_SR_HARMONIZED', confirmed: true },
  { key: 'sentinel1:grd', assetId: 'COPERNICUS/S1_GRD', confirmed: false },
  { key: 'landsat9:c2l2', assetId: 'LANDSAT/LC09/C02/T1_L2', confirmed: false },
  { key: 'landsat8:c2l2', assetId: 'LANDSAT/LC08/C02/T1_L2', confirmed: false },
  { key: 'landsat7:c2l2', assetId: 'LANDSAT/LE07/C02/T1_L2', confirmed: false },
  { key: 'landsat5:c2l2', assetId: 'LANDSAT/LT05/C02/T1_L2', confirmed: false },
  { key: 'dem:copernicus-glo30', assetId: 'COPERNICUS/DEM/GLO30', confirmed: true },
  { key: 'dem:nasadem', assetId: 'NASA/NASADEM_HGT/001', confirmed: false },
  { key: 'flow:merit-hydro', assetId: 'MERIT/Hydro/v1_0_1', confirmed: false },
  { key: 'flow:hydrosheds-03dir', assetId: 'WWF/HydroSHEDS/03DIR', confirmed: false },
];
