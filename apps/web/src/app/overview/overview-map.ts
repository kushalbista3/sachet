import { Component, ElementRef, OnDestroy, afterNextRender, effect, input, output, viewChild } from '@angular/core';
import * as L from 'leaflet';
import type { Candidate } from '@sachet/shared';
import type { LakeCondition, LakeState } from './lake-states';

/** Open terrain basemap, no API key: EOX "Terrain Light" (shaded relief, no country borders drawn). */
export const BASEMAP_URL = 'https://tiles.maps.eox.at/wmts/1.0.0/terrain-light_3857/default/g/{z}/{y}/{x}.jpg';
const BASEMAP_ATTRIBUTION =
  'Terrain Light { Data &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors and others, Rendering &copy; <a href="https://maps.eox.at" target="_blank" rel="noopener">EOX</a> } · Lake outlines: ICIMOD (2020)';

/** Label and marker priority when labels would overlap: flagged first. */
const PRIORITY: Record<LakeCondition, number> = { flagged: 0, not_recent: 1, normal: 2, not_built: 3 };

/**
 * Overview map: every registry lake as its outline plus a status marker (markers keep tiny lakes
 * findable at regional zoom). Candidates are a separate layer, off by default.
 */
@Component({
  selector: 'app-overview-map',
  template: `<div #map class="map" role="region" aria-label="Map of registry lakes"></div>`,
  styles: `
    :host { display: block; }
    .map { height: var(--map-height, clamp(420px, calc(100vh - 330px), 640px)); width: 100%; border-radius: var(--radius-sm); background: var(--paper); }
    :host ::ng-deep .lake-label { background: color-mix(in srgb, var(--surface) 92%, transparent); border: 1px solid var(--line); border-radius: 4px; box-shadow: none; padding: 1px 6px; color: var(--ink); font: 500 11px/1.35 var(--font-text); white-space: nowrap; }
    :host ::ng-deep .lake-label code { font: 400 10px var(--font-mono); color: var(--slate); }
    :host ::ng-deep .lake-label::before { display: none; }
    :host ::ng-deep .lake-marker { background: none; border: none; }
    :host ::ng-deep .lake-cluster { background: none; border: none; }
    :host ::ng-deep .lake-cluster .c { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 50%; background: var(--surface); border: 2px solid var(--slate); color: var(--ink); font: 600 11px/1 var(--font-mono); box-shadow: 0 1px 2px color-mix(in srgb, var(--ink) 20%, transparent); position: relative; }
    :host ::ng-deep .lake-cluster .f { position: absolute; top: -7px; right: -7px; width: 16px; height: 16px; border-radius: 50%; background: var(--review); border: 1.5px solid #fff; display: grid; place-items: center; }
    :host ::ng-deep .leaflet-control-attribution { font: 10px/1.4 var(--font-text); }
  `,
})
export class OverviewMap implements OnDestroy {
  readonly lakes = input.required<LakeState[]>();
  readonly candidates = input<Omit<Candidate, 'observations'>[]>([]);
  readonly selectedId = input<string | null>(null);
  /** Fit the view to these lakes when the filter changes. */
  readonly fitKey = input<string>('');
  /** One neutral marker for every lake (no status, no candidates layer): where the map only shows where the lakes are. */
  readonly plain = input(false);
  readonly select = output<string>();

  private readonly el = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private lakeLayer = L.layerGroup();
  private outlineLayer = L.layerGroup();
  private markerLayer = L.layerGroup();
  /** Below this zoom, markers closer than CLUSTER_PX merge into a count badge. */
  private static readonly CLUSTER_BELOW_ZOOM = 11;
  private static readonly CLUSTER_PX = 26;
  private candidateLayer = L.layerGroup();
  private control?: L.Control.Layers;
  private labels: { marker: L.Marker; html: string; priority: number; mustShow: boolean }[] = [];
  private lastFit = '';

  constructor() {
    afterNextRender(() => {
      this.map = L.map(this.el().nativeElement, { zoomControl: true, attributionControl: true, minZoom: 5, maxZoom: 16 });
      L.tileLayer(BASEMAP_URL, { attribution: BASEMAP_ATTRIBUTION, maxZoom: 16 }).addTo(this.map);
      this.lakeLayer.addTo(this.map);
      if (!this.plain()) this.control = L.control.layers(undefined, { 'Registry lakes': this.lakeLayer, 'Candidates (unmapped water under review)': this.candidateLayer }, { collapsed: true }).addTo(this.map);
      this.outlineLayer.addTo(this.lakeLayer);
      this.markerLayer.addTo(this.lakeLayer);
      this.map.on('zoomend', () => this.renderMarkers());
      this.map.on('moveend', () => this.declutter());
      this.map.setView([28.3, 85.2], 7);
      this.redraw();
    });
    effect(() => {
      this.lakes();
      this.candidates();
      this.selectedId();
      this.fitKey();
      this.plain();
      if (this.map) this.redraw();
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  private token(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  /** The condition a lake is drawn with: its own, or the neutral one on a plain map. */
  private cond(s: LakeState): LakeCondition {
    return this.plain() ? 'normal' : s.condition;
  }

  private lineStyle(c: LakeCondition, selected: boolean): L.PathOptions {
    const base: Record<LakeCondition, L.PathOptions> = {
      normal: { color: this.token('--water'), weight: 2, fillOpacity: 0.12 },
      flagged: { color: this.token('--review'), weight: 3, fillOpacity: 0.15 },
      not_recent: { color: this.token('--gap'), weight: 2, dashArray: '6 4', fillOpacity: 0.08 },
      not_built: { color: this.token('--slate'), weight: 1.5, dashArray: '1 4', fillOpacity: 0.04 },
    };
    const s = { ...base[c], fillColor: base[c].color };
    return selected ? { ...s, weight: (s.weight ?? 2) + 2, color: this.token('--ink') } : s;
  }

  /** Marker shapes differ by status, so colour never carries the meaning alone. */
  private markerIcon(c: LakeCondition, selected: boolean): L.DivIcon {
    const water = this.token('--water'), review = this.token('--review'), gap = this.token('--gap'), ink = this.token('--ink');
    const ring = selected ? `<circle cx="12" cy="12" r="11" fill="none" stroke="${ink}" stroke-width="2"/>` : '';
    const body: Record<LakeCondition, string> = {
      normal: `<circle cx="12" cy="12" r="6" fill="${water}" stroke="#fff" stroke-width="2"/>`,
      flagged: `<circle cx="12" cy="12" r="9" fill="${review}" stroke="#fff" stroke-width="1.5"/><path d="M9 16V8.5c1-.6 2-.6 3 0s2 .6 3 0v4c-1 .6-2 .6-3 0s-2-.6-3 0" fill="#fff" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>`,
      not_recent: `<circle cx="12" cy="12" r="6" fill="#fff" stroke="${gap}" stroke-width="2.5" stroke-dasharray="3 2"/>`,
      not_built: `<circle cx="12" cy="12" r="5.5" fill="#fff" stroke="${this.token('--slate')}" stroke-width="2.5" stroke-dasharray="1.5 2.2"/>`,
    };
    return L.divIcon({ className: 'lake-marker', html: `<svg width="24" height="24" viewBox="0 0 24 24">${body[c]}${ring}</svg>`, iconSize: [24, 24], iconAnchor: [12, 12] });
  }

  private redraw(): void {
    const map = this.map!;
    this.outlineLayer.clearLayers();
    this.candidateLayer.clearLayers();
    const sel = this.selectedId();
    for (const st of this.ordered()) {
      if (!st.geometry) continue;
      L.geoJSON(st.geometry as GeoJSON.Geometry, { style: this.lineStyle(this.cond(st), st.lake.lakeId === sel) })
        .on('click', () => this.select.emit(st.lake.lakeId))
        .addTo(this.outlineLayer);
    }
    const slate = this.token('--slate');
    for (const c of this.candidates()) {
      L.geoJSON(c.geometry as GeoJSON.Geometry, { style: { color: slate, weight: 2, dashArray: '8 3 2 3', fillOpacity: 0.05 } })
        .bindTooltip(`Candidate · first detected ${c.firstDetectedAt.slice(0, 10)}`, { className: 'lake-label' })
        .addTo(this.candidateLayer);
    }

    const key = this.fitKey();
    if (key !== this.lastFit && this.lakes().length) {
      this.lastFit = key;
      const pts = this.lakes().map((s) => { const [lng, lat] = s.lake.centroid.coordinates as [number, number]; return L.latLng(lat, lng); });
      map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 11, animate: false });
    }
    this.renderMarkers();
  }

  /** Lakes in drawing order: flagged last, so they sit on top. */
  private ordered(): LakeState[] {
    return [...this.lakes()].sort((a, b) => PRIORITY[this.cond(b)] - PRIORITY[this.cond(a)]);
  }

  private latLngOf(s: LakeState): L.LatLng {
    const [lng, lat] = s.lake.centroid.coordinates as [number, number];
    return L.latLng(lat, lng);
  }

  /**
   * Status markers, clustered at regional zoom so no lake is hidden under another. A cluster
   * shows its count (and a flag mark if any member is flagged); its tooltip lists the statuses in words.
   */
  private renderMarkers(): void {
    const map = this.map;
    if (!map) return;
    this.markerLayer.clearLayers();
    this.labels = [];
    const sel = this.selectedId();
    const lakes = this.ordered();
    const cluster = map.getZoom() < OverviewMap.CLUSTER_BELOW_ZOOM;
    // Flagged and selected lakes are never clustered, so they always stay visible on their own.
    const solo = (st: LakeState) => !cluster || this.cond(st) === 'flagged' || st.lake.lakeId === sel;
    type Group = { members: LakeState[]; px: L.Point; solo: boolean };
    const radius = (n: number) => (n === 1 ? 9 : OverviewMap.clusterSize(n) / 2);
    const groups: Group[] = lakes.map((st) => ({ members: [st], px: map.latLngToLayerPoint(this.latLngOf(st)), solo: solo(st) }));
    const meanPx = (members: LakeState[]) =>
      members.reduce((p, m) => p.add(map.latLngToLayerPoint(this.latLngOf(m))), L.point(0, 0)).divideBy(members.length);
    // Repeat until stable: merge any two clusterable groups that would overlap, then push cluster
    // badges clear of single markers (a push can create a new overlap, hence the loop).
    for (let round = 0; round < 8; round++) {
      let merged = false;
      for (;;) {
        let best: [number, number, number] | null = null;
        for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
          if (groups[i]!.solo || groups[j]!.solo) continue;
          const d = groups[i]!.px.distanceTo(groups[j]!.px);
          const need = Math.max(OverviewMap.CLUSTER_PX, radius(groups[i]!.members.length) + radius(groups[j]!.members.length) + 6);
          if (d < need && (!best || d < best[2])) best = [i, j, d];
        }
        if (!best) break;
        const [i, j] = best;
        const members = [...groups[i]!.members, ...groups[j]!.members];
        groups.splice(j, 1);
        groups[i] = { members, px: meanPx(members), solo: false };
        merged = true;
      }
      let pushed = false;
      for (const g of groups) {
        if (g.members.length === 1) continue;
        for (const one of groups) {
          if (one.members.length !== 1) continue;
          const d = g.px.distanceTo(one.px);
          const need = radius(g.members.length) + 14;
          if (d >= need) continue;
          const v = d > 0.5 ? g.px.subtract(one.px).divideBy(d) : L.point(0.7, 0.7);
          g.px = one.px.add(v.multiplyBy(need));
          pushed = true;
        }
      }
      if (!merged && !pushed) break;
    }
    for (const g of groups) {
      if (g.members.length === 1) this.addLakeMarker(g.members[0]!, g.members[0]!.lake.lakeId === sel);
      else this.addCluster(g.members, g.px);
    }
    setTimeout(() => this.declutter());
  }

  private addLakeMarker(s: LakeState, selected: boolean): void {
    const id = s.lake.lakeId;
    const c = this.cond(s);
    const marker = L.marker(this.latLngOf(s), { icon: this.markerIcon(c, selected), keyboard: true, title: s.lake.name ? `${s.lake.name} (${id})` : id, zIndexOffset: selected ? 1000 : (3 - PRIORITY[c]) * 100 });
    marker.on('click', () => this.select.emit(id));
    if (s.lake.name) {
      const html = `${s.lake.name} <code>(${id})</code>`;
      marker.bindTooltip(html, { permanent: true, direction: 'right', offset: [8, 0], className: 'lake-label' });
      this.labels.push({ marker, html, priority: selected ? -1 : PRIORITY[c], mustShow: selected || c === 'flagged' });
    } else {
      marker.bindTooltip(`<code>${id}</code> · No name in the inventory`, { direction: 'right', offset: [8, 0], className: 'lake-label' });
    }
    marker.addTo(this.markerLayer);
  }

  private static clusterSize(n: number): number {
    return n >= 20 ? 38 : n >= 10 ? 34 : 30;
  }

  private addCluster(members: LakeState[], px: L.Point): void {
    const n = members.length;
    const count = (c: LakeCondition) => (this.plain() ? 0 : members.filter((m) => m.condition === c).length);
    // A plain map says only how many lakes the badge stands for, never a status.
    const words = this.plain() ? 'close together' : ([['flagged', 'flagged for review'], ['normal', 'monitored'], ['not_recent', `no clear observation in 60 days`], ['not_built', 'history not built yet']] as const)
      .map(([c, w]) => [count(c), w] as const).filter(([k]) => k > 0).map(([k, w]) => `${k} ${w}`).join(' · ');
    const named = members.filter((m) => m.lake.name).map((m) => m.lake.name!);
    const size = OverviewMap.clusterSize(n);
    const flag = count('flagged') ? `<span class="f"><svg width="9" height="9" viewBox="0 0 24 24"><path d="M5 22V4c2-1.5 5-1.5 7 0s5 1.5 7 0v10c-2 1.5-5 1.5-7 0s-5-1.5-7 0" fill="#fff"/></svg></span>` : '';
    const center = this.map!.layerPointToLatLng(px);
    const marker = L.marker(center, {
      icon: L.divIcon({ className: 'lake-cluster', html: `<div class="c">${n}${flag}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
      title: `${n} lakes: ${words}`, keyboard: true, zIndexOffset: count('flagged') ? 500 : 0,
    });
    marker.bindTooltip(`<b>${n} lakes</b> · ${words}${named.length ? `<br>${named.join(', ')}` : ''}<br><span style="color:var(--slate)">Click to zoom in</span>`, { direction: 'right', offset: [size / 2, 0], className: 'lake-label' });
    marker.on('click', () => this.map!.fitBounds(L.latLngBounds(members.map((m) => this.latLngOf(m))).pad(0.3), { maxZoom: OverviewMap.CLUSTER_BELOW_ZOOM + 1 }));
    marker.addTo(this.markerLayer);
  }

  /**
   * Place permanent labels without covering other labels or markers: try right, left, above,
   * then below the marker; hide a label that fits neither way. Flagged and selected lakes always keep theirs.
   */
  private declutter(): void {
    const overlaps = (r: DOMRect, o: DOMRect) => r.left < o.right + 3 && r.right + 3 > o.left && r.top < o.bottom + 2 && r.bottom + 2 > o.top;
    const icons = [...this.el().nativeElement.querySelectorAll<HTMLElement>('.lake-marker, .lake-cluster')];
    const placed: DOMRect[] = [];
    const OFFSET = { right: [8, 0], left: [-8, 0], top: [0, -8], bottom: [0, 8] } as const;
    for (const l of [...this.labels].sort((a, b) => a.priority - b.priority)) {
      const own = (l.marker as unknown as { _icon?: HTMLElement })._icon;
      const obstacles = icons.filter((i) => i !== own).map((i) => i.getBoundingClientRect());
      let shown = false;
      for (const direction of ['right', 'left', 'top', 'bottom'] as const) {
        l.marker.unbindTooltip();
        l.marker.bindTooltip(l.html, { permanent: true, direction, offset: [...OFFSET[direction]] as [number, number], className: 'lake-label' });
        const el = l.marker.getTooltip()?.getElement();
        if (!el) break;
        el.style.visibility = '';
        const r = el.getBoundingClientRect();
        if (![...placed, ...obstacles].some((o) => overlaps(r, o))) { placed.push(r); shown = true; break; }
      }
      if (!shown) {
        const el = l.marker.getTooltip()?.getElement();
        if (l.mustShow) {
          // Nowhere is free: use the side that covers the least.
          const area = (r: DOMRect) => [...placed, ...obstacles].reduce((t, o) => t + Math.max(0, Math.min(r.right, o.right) - Math.max(r.left, o.left)) * Math.max(0, Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top)), 0);
          let bestDir: keyof typeof OFFSET = 'right';
          let bestArea = Infinity;
          for (const direction of ['right', 'left', 'top', 'bottom'] as const) {
            l.marker.unbindTooltip();
            l.marker.bindTooltip(l.html, { permanent: true, direction, offset: [...OFFSET[direction]] as [number, number], className: 'lake-label' });
            const e = l.marker.getTooltip()?.getElement();
            const a = e ? area(e.getBoundingClientRect()) : Infinity;
            if (a < bestArea) { bestArea = a; bestDir = direction; }
          }
          l.marker.unbindTooltip();
          l.marker.bindTooltip(l.html, { permanent: true, direction: bestDir, offset: [...OFFSET[bestDir]] as [number, number], className: 'lake-label' });
          const e2 = l.marker.getTooltip()?.getElement();
          if (e2) placed.push(e2.getBoundingClientRect());
        } else if (el) {
          el.style.visibility = 'hidden';
        }
      }
    }
  }
}
