import { Component, ElementRef, OnDestroy, afterNextRender, effect, input, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { BASEMAP_URL } from '../overview/overview-map';

export interface SearchedArea {
  name: string;
  /** west, south, east, north (degrees). */
  bbox: [number, number, number, number];
}

/**
 * Where a discovery scan has looked: each searched tile as its outline with its name, on the
 * terrain basemap. It draws the outlines it is given and nothing else; everything outside them
 * has not been searched.
 */
@Component({
  selector: 'sx-tile-map',
  template: `<div #map class="map" role="region" aria-label="Map of the areas searched for unmapped water"></div>`,
  styles: `
    :host { display: block; }
    .map { height: clamp(260px, 40vh, 360px); width: 100%; border-radius: var(--radius-sm); background: var(--paper); }
    :host ::ng-deep .area-label { background: color-mix(in srgb, var(--surface) 92%, transparent); border: 1px solid var(--line); border-radius: 4px; box-shadow: none; padding: 1px 6px; color: var(--ink); font: 600 11px/1.35 var(--font-text); white-space: nowrap; }
    :host ::ng-deep .area-label::before { display: none; }
    :host ::ng-deep .leaflet-control-attribution { font: 10px/1.4 var(--font-text); }
  `,
})
export class TileMap implements OnDestroy {
  readonly areas = input.required<SearchedArea[]>();

  private readonly el = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private readonly layer = L.layerGroup();

  constructor() {
    afterNextRender(() => {
      this.map = L.map(this.el().nativeElement, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, minZoom: 6, maxZoom: 12 });
      L.tileLayer(BASEMAP_URL, {
        maxZoom: 12,
        attribution: 'Terrain Light { Data &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors and others, Rendering &copy; <a href="https://maps.eox.at" target="_blank" rel="noopener">EOX</a> }',
      }).addTo(this.map);
      this.layer.addTo(this.map);
      this.redraw();
    });
    effect(() => {
      this.areas();
      if (this.map) this.redraw();
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  private redraw(): void {
    const map = this.map!;
    const water = getComputedStyle(document.documentElement).getPropertyValue('--water').trim();
    this.layer.clearLayers();
    const all: L.LatLngBounds[] = [];
    for (const a of this.areas()) {
      const [w, s, e, n] = a.bbox;
      const bounds = L.latLngBounds([s, w], [n, e]);
      all.push(bounds);
      L.rectangle(bounds, { color: water, weight: 2, fillColor: water, fillOpacity: 0.08, interactive: false })
        .bindTooltip(a.name, { permanent: true, direction: 'top', className: 'area-label', offset: [0, -2] })
        .addTo(this.layer);
    }
    if (all.length) map.fitBounds(all.slice(1).reduce((b, x) => b.extend(x), L.latLngBounds(all[0]!.getSouthWest(), all[0]!.getNorthEast())).pad(0.35), { animate: false });
    else map.setView([28.3, 85.2], 7);
  }
}
