import { Component, computed, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import type { MeasurementSummary } from '@sachet/shared';
import { CURRENT_METHOD_LABEL, REASON_LABEL, STATUS_LABEL, km2, pct } from '../core/format';
import { measurementBadges, primaryBadge } from '../shared/badges';
import { Icon } from '../shared/icon';
import { StatusBadge } from '../shared/status-badge';

type SortKey = 'date' | 'status' | 'area' | 'shoreline';
const PAGE = 25;
const SENSOR: Record<string, string> = { S2: 'S2 L2A', S1: 'S1 GRD' };

/** Every stored record for the lake, gaps included: sortable, paged; selecting a row shows it on the map. */
@Component({
  selector: 'app-measurements-table',
  imports: [DatePipe, Icon, StatusBadge],
  template: `
    <div class="bar small text-slate">
      <span><span class="num">{{ items().length }}</span> records, including gaps. Select a row to show that scene on the map.</span>
      <span class="pager">
        <button type="button" (click)="page.set(page() - 1)" [disabled]="page() === 0"><sx-icon name="arrow-left" [size]="13" />Previous</button>
        <span class="num">{{ page() + 1 }} / {{ pages() }}</span>
        <button type="button" (click)="page.set(page() + 1)" [disabled]="page() >= pages() - 1">Next<sx-icon name="arrow-left" [size]="13" class="flip" /></button>
      </span>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th><button class="sort" type="button" (click)="sortBy('date')">Date (UTC){{ arrow('date') }}</button></th>
            <th><button class="sort" type="button" (click)="sortBy('status')">Status{{ arrow('status') }}</button></th>
            <th class="num"><button class="sort" type="button" (click)="sortBy('area')">Area ± uncertainty (km²){{ arrow('area') }}</button></th>
            <th>Bound</th>
            <th title="Sentinel-2 Level-2A">Sensor</th>
            <th>Scene ID</th>
            <th>Method</th>
            <th class="num"><button class="sort" type="button" (click)="sortBy('shoreline')">Shoreline masked{{ arrow('shoreline') }}</button></th>
          </tr>
        </thead>
        <tbody>
          @for (m of view(); track m._id) {
            <tr [class.sel]="m._id === selectedId()" [class.gap]="m.areaM2 == null" (click)="select.emit(m._id)" tabindex="0" (keydown.enter)="select.emit(m._id)">
              <td><time>{{ m.acquiredAt | date: 'yyyy-MM-dd' : 'UTC' }}</time></td>
              <td>
                <div class="badges">@for (b of badges(m); track b) { <sx-status-badge [kind]="b" [title]="describe(m)" /> }</div>
                @if (m.invalid) { <div class="note"><sx-icon name="circle-x" [size]="12" />Invalid: {{ m.invalid.reason }}</div> }
              </td>
              <td class="num">{{ m.areaM2 != null ? km2(m.areaM2, 3) + ' ± ' + km2(m.uncertainty?.areaUncertaintyM2, 3) : '—' }}</td>
              <td>{{ m.areaM2 == null ? '—' : m.areaBound === 'lower_bound' ? 'Lower bound' : 'Exact' }}</td>
              <td>{{ SENSOR[m.meta.sensor] ?? m.meta.sensor }}</td>
              <td class="scene-cell"><code class="scene">@for (part of sceneParts(m.sceneId); track $index) {{{ part }}<wbr />}</code></td>
              <td><code [class.old]="m.method.name + '@' + m.method.version !== current">{{ m.method.version }}</code></td>
              <td class="num">{{ m.shoreline ? pct(m.shoreline.maskedShare) : '—' }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <p class="small text-slate">Shoreline masked: the share of the lake's edge hidden by cloud, shadow, no data or snow/ice; above {{ pct(0.1) }} the area becomes a lower bound. Method versions other than {{ current }} are kept for the audit trail but not used in the time series.</p>
  `,
  styles: `
    :host { display: grid; gap: var(--space-2); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
    .pager { display: inline-flex; align-items: center; gap: var(--space-2); }
    .flip { transform: scaleX(-1); }
    th .sort { all: unset; cursor: pointer; font: inherit; letter-spacing: inherit; text-transform: inherit; color: inherit; }
    th .sort:focus-visible { outline: 2px solid var(--water); outline-offset: 2px; }
    tr { cursor: pointer; }
    tr.sel td { background: color-mix(in srgb, var(--water) 9%, var(--surface)); }
    tr.gap td { color: var(--slate); }
    td { white-space: nowrap; }
    .badges { display: flex; flex-wrap: wrap; gap: 4px; }
    .note { display: flex; align-items: center; gap: 4px; margin-top: 4px; font-size: var(--text-xs); color: var(--slate); white-space: normal; }
    .scene { font-size: var(--text-xs); color: var(--slate); }
    td.scene-cell { white-space: normal; }
    code.old { color: var(--gap); }
  `,
})
export class MeasurementsTable {
  readonly items = input.required<MeasurementSummary[]>();
  readonly selectedId = input<string | null>(null);
  readonly select = output<string>();

  protected readonly SENSOR = SENSOR;
  protected readonly current = CURRENT_METHOD_LABEL;
  protected readonly km2 = km2;
  protected readonly pct = pct;
  protected readonly badges = measurementBadges;
  protected readonly sortKey = signal<SortKey>('date');
  protected readonly desc = signal(true);
  protected readonly page = signal(0);

  protected readonly sorted = computed(() => {
    const key = this.sortKey();
    const dir = this.desc() ? -1 : 1;
    const val = (m: MeasurementSummary): string | number => {
      switch (key) {
        case 'date': return m.acquiredAt;
        case 'status': return primaryBadge(m);
        case 'area': return m.areaM2 ?? -1;
        case 'shoreline': return m.shoreline?.maskedShare ?? -1;
      }
    };
    return [...this.items()].sort((a, b) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : a.acquiredAt.localeCompare(b.acquiredAt)) * dir;
    });
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.items().length / PAGE)));
  protected readonly view = computed(() => this.sorted().slice(this.page() * PAGE, (this.page() + 1) * PAGE));

  protected sortBy(key: SortKey): void {
    if (this.sortKey() === key) this.desc.set(!this.desc());
    else { this.sortKey.set(key); this.desc.set(key !== 'status'); }
    this.page.set(0);
  }

  protected arrow(key: SortKey): string {
    return this.sortKey() === key ? (this.desc() ? ' ↓' : ' ↑') : '';
  }

  /** Scene ID split after each underscore, so it wraps only there. */
  protected sceneParts(id: string): string[] {
    return id.split(/(?<=_)/);
  }

  protected describe(m: MeasurementSummary): string {
    return STATUS_LABEL[m.status] + (m.reason ? ': ' + REASON_LABEL[m.reason] : '');
  }
}
