import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const SENSOR_LABEL: Record<string, string> = {
  S2: 'Sentinel-2 L2A',
  S1: 'Sentinel-1 GRD',
  L5: 'Landsat 5',
  L7: 'Landsat 7',
  L8: 'Landsat 8',
  L9: 'Landsat 9',
};

/**
 * Where a number came from: sensor · scene ID · acquisition date (UTC) · method.
 * A missing part is shown as "—", never dropped silently.
 */
@Component({
  selector: 'sx-source-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="k">Source</span>
    <span>{{ sensorLabel() }}</span><span class="sep">·</span>
    <span class="id" [title]="sceneId() ?? ''">{{ sceneId() ?? '—' }}</span><span class="sep">·</span>
    <span>{{ dateLabel() }}</span><span class="sep">·</span>
    <span>{{ methodLabel() }}</span>`,
  styles: `
    :host { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; font: 400 var(--text-xs) / 1.5 var(--font-mono); color: var(--slate); min-width: 0; }
    .k { font-family: var(--font-text); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; margin-right: 2px; }
    .sep { color: var(--gap); }
    .id { overflow-wrap: anywhere; }
  `,
})
export class SourceLine {
  readonly sensor = input<string | null>(null);
  readonly sceneId = input<string | null>(null);
  /** ISO date-time; shown as the UTC date. */
  readonly date = input<string | Date | null>(null);
  readonly method = input<{ name: string; version: string } | null>(null);

  protected readonly sensorLabel = computed(() => {
    const s = this.sensor();
    return s ? (SENSOR_LABEL[s] ?? s) : '—';
  });
  protected readonly dateLabel = computed(() => {
    const d = this.date();
    if (!d) return '—';
    const iso = (d instanceof Date ? d : new Date(d)).toISOString();
    return `${iso.slice(0, 10)} UTC`;
  });
  protected readonly methodLabel = computed(() => {
    const m = this.method();
    return m ? `${m.name} ${m.version}` : '—';
  });
}
