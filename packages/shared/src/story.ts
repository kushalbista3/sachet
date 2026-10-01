/**
 * The story pages' image chips (apps/web/public/story/manifest.json): written by
 * `npm run story-chips` in apps/api, read by the viewer. A chip is a saved Sentinel-2 image.
 * Its area is quoted from a stored discovery scan record or a stored measurement; nothing is
 * measured when a chip is rendered, and no page calls Earth Engine when it loads.
 */

export interface StoryFrameInfo {
  /** [lon, lat] of the frame centre. */
  center: [number, number];
  widthM: number;
  heightM: number;
  /** The frame is a rectangle in this UTM zone, e.g. EPSG:32645. */
  crs: string;
  /** Ground size of one image pixel (the satellite's own pixels are 10 m). */
  pixelM: number;
  /** Bands and stretch (reflectance × 10⁴), the same for every chip of this frame so dates compare directly. */
  vis: { bands: string[]; min: number; max: number; gamma: number };
}

interface StoryChipBase {
  id: string;
  /** Key into the manifest's frames. */
  frame: string;
  /** Path relative to the manifest, e.g. "chips/purepu-2019-05-18.png". */
  file: string;
  widthPx: number;
  heightPx: number;
  bytes: number;
  sha256: string;
  /** When this chip's file was rendered. */
  renderedAt: string;
  /** UTC acquisition date, YYYY-MM-DD. */
  date: string;
  /** COPERNICUS/S2_SR_HARMONIZED image IDs of the granules shown. */
  sceneIds: string[];
  /** Level-2A PRODUCT_ID of each granule when the chip was rendered. */
  productIds: (string | null)[];
  /** Whether those are the products the stored record was computed from; null when there is no record to compare. */
  productIdsMatchRecord: boolean | null;
}

/** A discovery body's water on one date, from a stored scan (dry run): area = stored pixel count, outline rebuilt at the stored threshold. */
export interface StoryDiscoveryChip extends StoryChipBase {
  kind: 'discovery';
  /** Which of the two Purepu scans: imagery to 1 June 2023 (look-ahead) or to July 2025 (full). */
  record: 'look-ahead' | 'full';
  scanId: string;
  bodyId: string;
  bodyKey: string;
  /** e.g. "discovery-scan@0.5.0" */
  method: string;
  areaM2: number;
  sigmaM2: number;
  /** In the scan's own terms: lower bound when more than 10 % of the footprint is obscured. */
  bound: 'exact' | 'lower_bound';
  /** The measurement method's near-resolution-limit rule, applied to the discovery counts for information. */
  nearResolutionLimit: boolean;
  obscuredShare: number;
  /** The date's stored lake-zone Otsu threshold (MNDWI). */
  threshold: number;
  /** Stored water pixel count (edge pixels weighted by overlap) and the drawn outline's unweighted count. */
  waterPixelsStored: number;
  outlinePixels: number;
}

/** A registry lake's stored measurement: area and outline exactly as stored. */
export interface StoryMeasurementChip extends StoryChipBase {
  kind: 'measurement';
  lakeId: string;
  measurementId: string;
  /** e.g. "s2-mndwi-otsu@1.2.0" */
  method: string;
  acquiredAt: string;
  areaM2: number;
  sigmaM2: number;
  bound: 'exact' | 'lower_bound';
  nearResolutionLimit: boolean;
}

/** An image with no outline and no area: nothing measured it. */
export interface StoryImageOnlyChip extends StoryChipBase {
  kind: 'image-only';
  acquiredAt: string;
  /** Share of the frame that was clear by Cloud Score+ at the method's clear threshold. */
  clearShare: number;
  /** How the date was chosen: the first granule in [from, until) with at least this clear share. */
  rule: { from: string; until: string; minClearShare: number };
}

export type StoryChip = StoryDiscoveryChip | StoryMeasurementChip | StoryImageOnlyChip;

export interface StoryManifest {
  version: string;
  /** When the manifest was last written (each chip carries its own renderedAt). */
  madeAt: string;
  /** Earth Engine requests made by the runs that rendered these chips, retries included. */
  earthEngineRequests: number;
  collection: string;
  outline: { color: string; casing: string; lineWidthPx: number };
  frames: Record<string, StoryFrameInfo>;
  chips: StoryChip[];
}
