/**
 * Image chips for the story pages (landing page, Purepu case study): a PNG of one date's
 * Sentinel-2 granules in a fixed rectangular frame, natural colour, with an outline painted on
 * top (or none), and a listing of how clear a frame is on each date. Presentation only: nothing
 * is measured here and nothing is stored. The chips are rendered once (npm run story-chips) and
 * saved as files, so no page calls Earth Engine when it loads.
 */
import ee from '@google/earthengine';
import type { LakeGeometry } from '@sachet/shared';
import { thumbnailPng } from './earthEngine.service.js';
import type { Evaluator } from './s2/measureS2.js';
import { CS_PLUS, CS_PLUS_COLLECTION, PARAMS, S2_COLLECTION } from './s2/params.js';

const LONG = 280_000;
/** A chip is created, then downloaded; the download is where Earth Engine computes it. */
const CHIP_TIMEOUT_MS = 90_000;

/** A rectangle in a UTM zone, so every pixel of the chip is a true square on the ground. */
export interface StoryFrame {
  /** [lon, lat] of the frame centre. */
  center: [number, number];
  halfWidthM: number;
  halfHeightM: number;
  /** e.g. EPSG:32645 */
  crs: string;
}

function frameRegion(f: StoryFrame) {
  const c = ee.Geometry.Point(f.center).transform(f.crs, 0.1).coordinates();
  const x = ee.Number(c.get(0)), y = ee.Number(c.get(1));
  return ee.Geometry.Rectangle([x.subtract(f.halfWidthM), y.subtract(f.halfHeightM), x.add(f.halfWidthM), y.add(f.halfHeightM)], f.crs, false);
}

/** Bands and stretch (reflectance × 10⁴), the same for every chip of a set so dates compare directly. */
export interface StoryVis {
  bands: string[];
  min: number;
  max: number;
  gamma: number;
}

export interface StoryChipRequest {
  frame: StoryFrame;
  vis: StoryVis;
  /** The granules of one date (system:index), mosaicked and not masked. */
  sceneIds: string[];
  /** Outlines drawn on top (hex colours without '#'); none for an image-only chip. */
  outlines: { geometry: LakeGeometry; color: string }[];
  casingColor: string;
  lineWidthPx: number;
  widthPx: number;
  heightPx: number;
}

/** The granules in the given bands and stretch, with each outline painted over a casing. */
export function storyChipPng(r: StoryChipRequest): Promise<Buffer> {
  return thumbnailPng(() => {
    const region = frameRegion(r.frame);
    let image = ee.ImageCollection(S2_COLLECTION).filter(ee.Filter.inList('system:index', r.sceneIds)).mosaic().visualize({ bands: r.vis.bands, min: r.vis.min, max: r.vis.max, gamma: r.vis.gamma });
    const fcs = r.outlines.map((o) => ee.FeatureCollection([ee.Feature(ee.Geometry(o.geometry))]));
    // every casing first, then every line, so one outline's casing never covers another's line
    for (const fc of fcs) image = image.blend(ee.Image().byte().paint(fc, 1, r.lineWidthPx + 2).visualize({ palette: [r.casingColor] }));
    fcs.forEach((fc, i) => { image = image.blend(ee.Image().byte().paint(fc, 1, r.lineWidthPx).visualize({ palette: [r.outlines[i]!.color] })); });
    return { image, params: { region, dimensions: `${r.widthPx}x${r.heightPx}`, crs: r.frame.crs, format: 'png' } };
  }, CHIP_TIMEOUT_MS);
}

/**
 * Runs two functions that each make exactly one Earth Engine request as ONE request: each is given
 * an evaluator that only collects what it would have asked for; the two are then evaluated
 * together and each function gets its own part back. The functions themselves are used unchanged
 * (the discovery scan's own, for instance).
 */
export async function evaluateTogether<A, B>(evaluate: Evaluator, first: (ev: Evaluator) => Promise<A>, second: (ev: Evaluator) => Promise<B>): Promise<[A, B]> {
  const asked: { build: () => unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
  const collect: Evaluator = <T>(build: () => unknown) => new Promise<T>((resolve, reject) => { asked.push({ build, resolve: resolve as (v: unknown) => void, reject }); });
  const a = first(collect), b = second(collect);
  if (asked.length !== 2) throw new Error(`evaluateTogether: expected 2 Earth Engine requests to combine, got ${asked.length}`);
  evaluate<{ first: unknown; second: unknown }>(() => ee.Dictionary({ first: asked[0]!.build(), second: asked[1]!.build() }), LONG).then(
    (r) => { asked[0]!.resolve(r.first); asked[1]!.resolve(r.second); },
    (e: unknown) => { for (const x of asked) x.reject(e); },
  );
  return Promise.all([a, b]);
}

export interface FrameClearShare {
  sceneId: string;
  date: string;
  acquiredAt: string;
  /** Share of the frame's 10 m pixels that have data and a Cloud Score+ value at or above the method's clear threshold. */
  clearShare: number;
}

/**
 * Every Level-2A granule over a frame between two dates (end exclusive) with the share of the
 * frame that is clear by the method's own cloud test (Cloud Score+). A pixel with no data or no
 * Cloud Score+ value counts as not clear.
 */
export async function frameClearShares(evaluate: Evaluator, frame: StoryFrame, start: string, end: string): Promise<FrameClearShare[]> {
  const rows = await evaluate<[string, number, number][]>(() => {
    const region = frameRegion(frame);
    const perImage = ee.ImageCollection(S2_COLLECTION).filterBounds(region).filterDate(start, end).map((i: unknown) => {
      const img = ee.Image(i);
      const cs = img.linkCollection(ee.ImageCollection(CS_PLUS_COLLECTION), [CS_PLUS.band]).select(CS_PLUS.band);
      const clear = cs.gte(CS_PLUS.clearMin).and(img.select('B3').mask().gt(0)).unmask(0).rename('clear');
      const share = clear.reduceRegion({ reducer: ee.Reducer.mean(), geometry: region, crs: frame.crs, scale: PARAMS.resolutionM, maxPixels: 1e8 }).get('clear');
      return ee.Feature(null, { id: img.get('system:index'), t: img.get('system:time_start'), clear: share });
    });
    return ee.FeatureCollection(perImage).reduceColumns(ee.Reducer.toList(3), ['id', 't', 'clear']).get('list');
  }, LONG);
  return rows
    .map(([sceneId, t, clearShare]) => ({ sceneId, date: new Date(t).toISOString().slice(0, 10), acquiredAt: new Date(t).toISOString(), clearShare }))
    .sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt) || a.sceneId.localeCompare(b.sceneId));
}
