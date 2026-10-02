import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { StoryChip, StoryManifest, StoryMeasurementChip } from '@sachet/shared';
import { TimeoutError, retry, timeout } from 'rxjs';
import { ApiService, apiErrorMessage } from '../core/api.service';
import { fromOverview, type LakeState } from '../overview/lake-states';
import { OverviewMap } from '../overview/overview-map';
import { Icon } from '../shared/icon';
import { SourceLine } from '../shared/source-line';
import { EmptyState, ErrorState, Skeleton } from '../shared/states';
import { ChipCard } from '../story/chip-card';
import { CompareSlider } from '../story/compare-slider';
import { PITCH_M2, StoryData, chipArea, longDate } from '../story/story-data';

/**
 * The landing page: what Sachet does in plain words, a map of the registry lakes (each one click
 * from its page), Imja Tsho on two dates, three facts and the Purepu case study. The sentences
 * with numbers are quoted from docs/pitch-numbers.md; the map is drawn live from the registry;
 * the images are saved files, so nothing here calls Earth Engine.
 */
@Component({
  selector: 'app-landing',
  imports: [RouterLink, DecimalPipe, OverviewMap, CompareSlider, ChipCard, SourceLine, EmptyState, ErrorState, Skeleton, Icon],
  templateUrl: './landing.html',
  styleUrl: './landing.css',
})
export class Landing {
  private readonly api = inject(ApiService);
  private readonly story = inject(StoryData);
  private readonly router = inject(Router);

  protected readonly pitchM2 = PITCH_M2;
  protected readonly lakes = signal<LakeState[] | null>(null);
  protected readonly lakesError = signal<string | null>(null);
  protected readonly manifest = signal<StoryManifest | null>(null);
  protected readonly manifestError = signal<string | null>(null);

  private readonly chips = computed(() => new Map((this.manifest()?.chips ?? []).map((c) => [c.id, c])));
  /** The two Imja Tsho chips of the slider (stored measurements), when both are in the manifest. */
  protected readonly imja = computed(() => {
    const before = this.side('imja-2019-10-10'), after = this.side('imja-2025-09-05');
    return before && after ? { before, after, width: before.chip.widthPx, height: before.chip.heightPx } : null;
  });
  protected readonly purepuFlag = computed(() => this.chips().get('purepu-2022-05-02') ?? null);
  /** Years of the images shown, for the Copernicus credit. */
  protected readonly yearList = computed(() => {
    const y = [...new Set([this.imja()?.before.chip, this.imja()?.after.chip, this.purepuFlag()].filter((c): c is StoryChip => !!c).map((c) => c.date.slice(0, 4)))].sort();
    return y.length > 1 ? `${y.slice(0, -1).join(', ')} and ${y.at(-1)}` : (y[0] ?? '');
  });

  constructor() {
    this.loadLakes();
    this.loadChips();
  }

  /**
   * One request (GET /api/overview) gives every registry lake with its centre and outline. A
   * request that gets no answer is given up after 20 s and tried once more, so the map ends in
   * an error with Retry instead of a loading state that never finishes.
   */
  protected loadLakes(): void {
    this.lakesError.set(null);
    this.api.overview().pipe(timeout({ first: 20_000 }), retry({ count: 1, delay: 500 })).subscribe({
      // The identified glacial lakes of the inventory only: a candidate confirmed later joins the registry, not this map.
      next: (o) => this.lakes.set(o.lakes.filter((l) => l.origin === 'INVENTORY').map((l) => fromOverview(l, o.recentClearDays))),
      error: (e: unknown) => this.lakesError.set(e instanceof TimeoutError ? 'The API did not answer in time.' : apiErrorMessage(e)),
    });
  }

  protected loadChips(): void {
    this.manifestError.set(null);
    this.story.reset();
    this.story.manifest().subscribe({ next: (m) => this.manifest.set(m), error: (e: unknown) => this.manifestError.set(apiErrorMessage(e)) });
  }

  protected open(lakeId: string): void {
    void this.router.navigate(['/lakes', lakeId]);
  }

  protected toMap(ev: Event): void {
    ev.preventDefault();
    document.getElementById('lakes')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  private side(id: string) {
    const chip = this.chips().get(id);
    if (!chip || chip.kind !== 'measurement') return null;
    const [name, version] = chip.method.split('@');
    const when = longDate(chip.date);
    return {
      chip: chip as StoryMeasurementChip,
      when,
      area: chipArea(chip, 2)!,
      method: name && version ? { name, version } : null,
      image: { src: this.story.src(chip), label: when, alt: `Sentinel-2 natural-colour image of Imja Tsho on ${when}, with the water outline Sachet measured drawn as a blue line.` },
    };
  }
}
