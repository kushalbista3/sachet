import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StoryChip, StoryManifest } from '@sachet/shared';
import { apiErrorMessage } from '../core/api.service';
import { Icon } from '../shared/icon';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';
import { ChipCard } from '../story/chip-card';
import { PlaceMap, type MapLine, type MapPlace } from '../story/place-map';
import { PITCH_M2, StoryData, distanceM, km2Text, longDate, wholePitches } from '../story/story-data';
import { TimelineAxis, type AxisMark } from './timeline-axis';

interface RiverFile {
  osmBase: string | null;
  features: { properties: { kind: 'river' | 'place'; osm: string; tags?: string | null; name?: string; 'name:en'?: string }; geometry: { type: 'LineString'; coordinates: [number, number][] } | { type: 'Point'; coordinates: [number, number] } }[];
}

/** The lake site as published (HI-RISK Rapid Hazard Assessment Report CN1): 28.402561° N, 85.646705° E. */
const LAKE_SITE: MapPlace = { name: 'Lake site', lat: 28.402561, lon: 85.646705, shape: 'site' };
/** Published area on 7 July 2025 (HI-RISK report; docs/pitch-numbers.md 6.2). Not Sachet's figure. */
const PUBLISHED_7_JULY_M2 = 638_000;

/**
 * The Purepu case study: what Sachet's stored record holds for the site of the July 2025 lake
 * drainage, and what it does not. Two test runs are kept apart: the look-ahead test (imagery to
 * 1 June 2023), which gives the only flag date shown, and the full record (imagery to July 2025),
 * whose areas are captioned as measured later. Every number is in docs/pitch-numbers.md
 * (sections 5 to 7 and 12); the images are saved files, so nothing here calls Earth Engine.
 */
@Component({
  selector: 'app-purepu',
  imports: [RouterLink, DecimalPipe, ChipCard, TimelineAxis, PlaceMap, EmptyState, ErrorState, Skeleton, Icon],
  templateUrl: './purepu.html',
  styleUrl: './purepu.css',
})
export class Purepu {
  private readonly story = inject(StoryData);
  private readonly http = inject(HttpClient);

  protected readonly manifest = signal<StoryManifest | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly rivers = signal<RiverFile | null>(null);
  protected readonly riversError = signal<string | null>(null);

  protected readonly pitchM2 = PITCH_M2;
  protected readonly published = { km2: km2Text(PUBLISHED_7_JULY_M2), pitches: wholePitches(PUBLISHED_7_JULY_M2) };

  private readonly chips = computed(() => new Map((this.manifest()?.chips ?? []).map((c) => [c.id, c])));
  protected readonly hasChips = computed(() => [...this.chips().keys()].some((id) => id.startsWith('purepu-')));
  /** Width of the image frame in km, from the manifest. */
  protected readonly frameKm = computed(() => (this.manifest()?.frames['purepu']?.widthM ?? 0) / 1000);
  /** Years of the images shown, for the Copernicus credit. */
  protected readonly years = computed(() => [...new Set([...this.chips().values()].filter((c) => c.id.startsWith('purepu-')).map((c) => c.date.slice(0, 4)))].sort());
  protected readonly yearList = computed(() => {
    const y = this.years();
    return y.length > 1 ? `${y.slice(0, -1).join(', ')} and ${y.at(-1)}` : (y[0] ?? '');
  });

  protected readonly lookAhead = computed(() => this.marks((c) => c.kind === 'discovery' && c.record === 'look-ahead'));
  protected readonly full = computed(() => this.marks((c) => c.kind === 'discovery' && c.record === 'full'));
  protected readonly noMeasurement = computed(() => this.marks((c) => c.kind === 'image-only'));

  protected readonly lines = computed<MapLine[]>(() =>
    (this.rivers()?.features ?? []).flatMap((f) => (f.geometry.type === 'LineString' ? [{ name: f.properties['name:en'] ?? f.properties.name ?? null, coordinates: f.geometry.coordinates }] : [])),
  );
  /** Rasuwagadhi as OpenStreetMap places it (the object tagged as a place), beside the published lake site. */
  protected readonly places = computed<MapPlace[]>(() => {
    const p = (this.rivers()?.features ?? []).find((f) => f.geometry.type === 'Point' && (f.properties.tags ?? '').includes('place='));
    return p && p.geometry.type === 'Point' ? [LAKE_SITE, { name: 'Rasuwagadhi', lat: p.geometry.coordinates[1], lon: p.geometry.coordinates[0], shape: 'place' }] : [LAKE_SITE];
  });

  /** The rivers' names as OpenStreetMap gives them (also in text, since a label on the map can be hidden by another). */
  protected readonly riverNames = computed(() => [...new Set(this.lines().map((l) => l.name).filter((n): n is string => !!n))].sort().join(', '));

  /** How far the nearest mapped river line is from the lake site (map data only; nothing is computed along a path). */
  protected readonly nearest = computed(() => {
    let best: { name: string; m: number } | null = null;
    for (const line of this.lines()) for (const p of line.coordinates) {
      const m = distanceM([LAKE_SITE.lon, LAKE_SITE.lat], p);
      if (!best || m < best.m) best = { name: line.name ?? 'unnamed', m };
    }
    return best ? { name: best.name, km: Math.round(best.m / 1000) } : null;
  });

  constructor() {
    this.load();
    this.http.get<RiverFile>('/story/purepu-rivers.geojson').subscribe({ next: (r) => this.rivers.set(r), error: (e: unknown) => this.riversError.set(apiErrorMessage(e)) });
  }

  protected load(): void {
    this.error.set(null);
    this.story.reset();
    this.story.manifest().subscribe({ next: (m) => this.manifest.set(m), error: (e: unknown) => this.error.set(apiErrorMessage(e)) });
  }

  protected chip(id: string): StoryChip | null {
    return this.chips().get(id) ?? null;
  }

  protected alt(c: StoryChip): string {
    const when = longDate(c.date);
    return c.kind === 'image-only'
      ? `Sentinel-2 natural-colour image of the Purepu site on ${when}. No outline: Sachet has no measurement for this date.`
      : `Sentinel-2 natural-colour image of the Purepu site on ${when}, with the water Sachet outlined drawn as a blue line.`;
  }

  private marks(keep: (c: StoryChip) => boolean): AxisMark[] {
    return [...this.chips().values()].filter((c) => c.id.startsWith('purepu-') && keep(c)).map((c) => ({ date: c.date, title: longDate(c.date) }));
  }
}
