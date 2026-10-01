import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { StoryChip, StoryManifest } from '@sachet/shared';
import { type Observable, shareReplay } from 'rxjs';

/** One football pitch, as docs/pitch-numbers.md fixes it. A scale aid for a general audience, not a measurement. */
export const PITCH_M2 = 7140;

/** km² to a fixed number of decimals, rounded half up from whole m² (1,911,500 m² is 1.91, never a float artefact). */
export function km2Text(m2: number, digits = 3): string {
  const unit = 10 ** (6 - digits);
  return (Math.round(m2 / unit) / 10 ** digits).toFixed(digits);
}

/** Whole football pitches (approximate). */
export function wholePitches(m2: number): number {
  return Math.round(m2 / PITCH_M2);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "18 May 2019" from a UTC date "2019-05-18". */
export function longDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** Great-circle distance in metres between two [lon, lat] points. */
export function distanceM(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
}

/** The area a chip quotes, as the pages print it; null for an image with no measurement. */
export function chipArea(chip: StoryChip, digits = 3): { km2: string; sigma: string; pitches: number } | null {
  if (chip.kind === 'image-only') return null;
  return { km2: km2Text(chip.areaM2, digits), sigma: km2Text(chip.sigmaM2, digits), pitches: wholePitches(chip.areaM2) };
}

/**
 * The story pages' image chips, shipped with the viewer (public/story): saved Sentinel-2 images
 * and a manifest with each chip's provenance. Rendered once by `npm run story-chips` in apps/api;
 * nothing here calls Earth Engine.
 */
@Injectable({ providedIn: 'root' })
export class StoryData {
  private readonly http = inject(HttpClient);
  private manifest$?: Observable<StoryManifest>;

  manifest(): Observable<StoryManifest> {
    this.manifest$ ??= this.http.get<StoryManifest>('/story/manifest.json').pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.manifest$;
  }

  /** Forget a failed load so the next manifest() asks again. */
  reset(): void {
    this.manifest$ = undefined;
  }

  src(chip: StoryChip): string {
    return `/story/${chip.file}`;
  }
}
