import { Component, ElementRef, OnDestroy, afterNextRender, effect, input, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { BASEMAP_URL } from '../overview/overview-map';
import { distanceM } from './story-data';

export interface MapPlace {
  name: string;
  lat: number;
  lon: number;
  /** Marker shape, so colour never carries the meaning alone: a ring for a site, a square for a settlement. */
  shape: 'site' | 'place';
}

export interface MapLine {
  name: string | null;
  /** [lon, lat] vertices, as mapped. */
  coordinates: [number, number][];
}

/**
 * A small context map: named places and mapped lines (rivers) on the terrain basemap. It draws
 * what it is given and nothing else: no line is joined, extended or computed here.
 */
@Component({
  selector: 'sx-place-map',
  template: `<div #map class="map" role="region" [attr.aria-label]="label()"></div>`,
  styles: `
    :host { display: block; }
    .map { height: clamp(300px, 52vh, 440px); width: 100%; border-radius: var(--radius-sm); background: var(--paper); }
    :host ::ng-deep .place-label { background: color-mix(in srgb, var(--surface) 92%, transparent); border: 1px solid var(--line); border-radius: 4px; box-shadow: none; padding: 1px 6px; color: var(--ink); font: 600 11px/1.35 var(--font-text); white-space: nowrap; }
    :host ::ng-deep .place-label.line { font-weight: 500; font-style: italic; color: color-mix(in srgb, var(--water) 70%, var(--ink)); }
    :host ::ng-deep .place-label::before { display: none; }
    :host ::ng-deep .place-marker { background: none; border: none; }
    :host ::ng-deep .leaflet-control-attribution { font: 10px/1.4 var(--font-text); }
  `,
})
export class PlaceMap implements OnDestroy {
  readonly places = input.required<MapPlace[]>();
  readonly lines = input<MapLine[]>([]);
  readonly label = input('Map');
  /** Appended to the basemap credit, e.g. the source of the lines. */
  readonly credit = input('');

  private readonly el = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private readonly layer = L.layerGroup();
  private tiles?: L.TileLayer;
  private lineLabels: { tip: L.Tooltip; spots: L.LatLngTuple[] }[] = [];

  constructor() {
    afterNextRender(() => {
      this.map = L.map(this.el().nativeElement, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, minZoom: 7, maxZoom: 14 });
      this.layer.addTo(this.map);
      this.map.on('zoomend moveend', () => this.declutter());
      this.redraw();
    });
    effect(() => {
      this.places();
      this.lines();
      this.credit();
      if (this.map) this.redraw();
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  private token(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  private redraw(): void {
    const map = this.map!;
    const water = this.token('--water'), ink = this.token('--ink');
    this.tiles?.remove();
    const credit = `Terrain Light { Data &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors and others, Rendering &copy; <a href="https://maps.eox.at" target="_blank" rel="noopener">EOX</a> }${this.credit() ? ' · ' + this.credit() : ''}`;
    this.tiles = L.tileLayer(BASEMAP_URL, { attribution: credit, maxZoom: 14 }).addTo(map);
    this.layer.clearLayers();

    // lines as mapped; each distinct name is written once, at the middle of its longest line
    const named = new Map<string, { longest: MapLine; nearM: number }>();
    const spots = this.places().map((p) => [p.lon, p.lat] as [number, number]);
    for (const line of this.lines()) {
      L.polyline(line.coordinates.map(([lon, lat]) => [lat, lon] as L.LatLngTuple), { color: water, weight: 3, opacity: 0.9, interactive: false }).addTo(this.layer);
      if (!line.name) continue;
      const nearM = Math.min(Infinity, ...line.coordinates.flatMap((c) => spots.map((s) => distanceM(c, s))));
      const seen = named.get(line.name);
      named.set(line.name, { longest: seen && seen.longest.coordinates.length >= line.coordinates.length ? seen.longest : line, nearM: Math.min(seen?.nearM ?? Infinity, nearM) });
    }
    // Labels go on in order of how near the line passes to a marked place (to the nearest 500 m), then by length:
    // when two labels would overlap, the one hidden belongs to the line farther from the places shown.
    const order = [...named].sort((a, b) => Math.round(a[1].nearM / 500) - Math.round(b[1].nearM / 500) || b[1].longest.coordinates.length - a[1].longest.coordinates.length);
    this.lineLabels = [];
    for (const [name, { longest }] of order) {
      const c = longest.coordinates;
      const at = (share: number): L.LatLngTuple => { const [lon, lat] = c[Math.min(c.length - 1, Math.floor(c.length * share))]!; return [lat, lon]; };
      const tip = L.tooltip({ permanent: true, direction: 'center', className: 'place-label line', interactive: false }).setLatLng(at(0.5)).setContent(name).addTo(this.layer);
      // the middle of the line first, then other points along it, should the middle be taken
      this.lineLabels.push({ tip, spots: [at(0.5), at(0.3), at(0.7), at(0.15), at(0.85)] });
    }

    for (const p of this.places()) {
      const body = p.shape === 'site'
        ? `<circle cx="13" cy="13" r="9" fill="#fff" stroke="${water}" stroke-width="3"/><circle cx="13" cy="13" r="3.5" fill="${water}"/>`
        : `<rect x="5.5" y="5.5" width="15" height="15" rx="2" fill="${ink}" stroke="#fff" stroke-width="2"/>`;
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'place-marker', html: `<svg width="26" height="26" viewBox="0 0 26 26">${body}</svg>`, iconSize: [26, 26], iconAnchor: [13, 13] }), title: p.name, keyboard: false, interactive: false })
        .bindTooltip(p.name, { permanent: true, direction: 'top', offset: [0, -12], className: 'place-label' })
        .addTo(this.layer);
    }
    const pts = this.places().map((p) => L.latLng(p.lat, p.lon));
    if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.3), { animate: false });
    setTimeout(() => this.declutter());
  }

  /**
   * Put each line's name at the first of its points where it is inside the map and covers no
   * place, marker or earlier name; hide it if none is free (the names are also given in text
   * beside the map).
   */
  private declutter(): void {
    const root = this.el().nativeElement;
    const box = root.getBoundingClientRect();
    const overlaps = (r: DOMRect, o: DOMRect) => r.left < o.right + 3 && r.right + 3 > o.left && r.top < o.bottom + 2 && r.bottom + 2 > o.top;
    // 24 px at the bottom is the attribution strip
    const inside = (r: DOMRect) => r.left >= box.left + 2 && r.right <= box.right - 2 && r.top >= box.top + 2 && r.bottom <= box.bottom - 24;
    const kept = [...root.querySelectorAll<HTMLElement>('.place-label:not(.line), .place-marker')].map((e) => e.getBoundingClientRect());
    for (const label of this.lineLabels) {
      const el = label.tip.getElement();
      if (!el) continue;
      el.style.visibility = '';
      let placed = false;
      for (const spot of label.spots) {
        label.tip.setLatLng(spot);
        const r = el.getBoundingClientRect();
        if (inside(r) && !kept.some((o) => overlaps(r, o))) { kept.push(r); placed = true; break; }
      }
      if (!placed) el.style.visibility = 'hidden';
    }
  }
}
