/**
 * Review chips for looking at discovery candidates by eye (nothing is stored): a PNG of one
 * date's Sentinel-2 granules (exactly the granules the scan used that date) around a candidate,
 * with Sachet's water outlines for that date painted on top. Outlines have a dark casing so they
 * stay visible on water, snow and rock.
 */
import ee from '@google/earthengine';
import type { LakeGeometry } from '@sachet/shared';
import { thumbnailPng } from '../earthEngine.service.js';
import { S2_COLLECTION } from '../s2/params.js';
import { tileCrs, type Tile } from './scanTile.js';

/** Reflectance × 10⁴ stretch, the same for every chip so dates compare directly. */
export const CHIP_VIS = {
  natural: { bands: ['B4', 'B3', 'B2'], min: 0, max: 3000, gamma: 1.2 },
  false: { bands: ['B12', 'B8', 'B4'], min: 0, max: 3000, gamma: 1.2 },
} as const;
export type ChipComposite = keyof typeof CHIP_VIS;

export interface ChipRequest {
  tile: Tile;
  sceneIds: string[];
  /** [lon, lat] */
  center: [number, number];
  /** Half the chip width, metres (the chip is a square in the tile's UTM zone). */
  halfWidthM: number;
  composite: ChipComposite;
  outlines: { geometry: LakeGeometry; color: string }[];
  casingColor: string;
  lineWidthPx: number;
  dimensions: number;
}

export function reviewChipPng(r: ChipRequest): Promise<Buffer> {
  return thumbnailPng(() => {
    const crs = tileCrs(r.tile);
    const region = ee.Geometry.Point(r.center).buffer(r.halfWidthM, 0.1).bounds(0.1, crs);
    let image = ee.ImageCollection(S2_COLLECTION).filter(ee.Filter.inList('system:index', r.sceneIds)).mosaic().visualize(CHIP_VIS[r.composite]);
    const fcs = r.outlines.map((o) => ee.FeatureCollection([ee.Feature(ee.Geometry(o.geometry))]));
    // every casing first, then every line, so one outline's casing never covers another's line
    for (const fc of fcs) image = image.blend(ee.Image().byte().paint(fc, 1, r.lineWidthPx + 2).visualize({ palette: [r.casingColor] }));
    fcs.forEach((fc, i) => { image = image.blend(ee.Image().byte().paint(fc, 1, r.lineWidthPx).visualize({ palette: [r.outlines[i]!.color] })); });
    return { image, params: { region, dimensions: r.dimensions, crs, format: 'png' } };
  });
}
