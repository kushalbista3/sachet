import { Component, ElementRef, OnDestroy, afterNextRender, effect, input, viewChild } from '@angular/core';
import * as L from 'leaflet';
import type { LakeGeometry } from '@sachet/shared';

export interface EvidenceOutline {
  geometry: LakeGeometry;
  /** CSS colour token, e.g. '--water'. */
  token: string;
  dashed?: boolean;
  weight?: number;
}

const TERRAIN_URL = 'https://tiles.maps.eox.at/wmts/1.0.0/terrain-light_3857/default/g/{z}/{y}/{x}.jpg';
const TERRAIN_ATTRIBUTION = 'Terrain Light { Data &copy; OpenStreetMap contributors and others, Rendering &copy; EOX }';

/** A small, fixed-frame map for evidence panels: one scene's imagery (or terrain) and outlines. */
@Component({
  selector: 'app-evidence-map',
  template: `<div #map class="map"></div>`,
  styles: `
    :host { display: block; }
    .map { height: 250px; width: 100%; border-radius: var(--radius-sm); background: var(--ink); }
    :host ::ng-deep .leaflet-control-attribution { font: 9px/1.3 var(--font-text); max-width: 100%; white-space: normal; }
  `,
})
export class EvidenceMap implements OnDestroy {
  /** XYZ tile URL of the scene. */
  readonly imagery = input<string | null>(null);
  /** Use the terrain basemap (reference panel); otherwise nothing is drawn until imagery arrives. */
  readonly terrain = input(false);
  readonly imageryAttribution = input<string>('');
  readonly outlines = input<EvidenceOutline[]>([]);
  /** Geometries the view is framed on (the same for every panel, so panels compare). */
  readonly frame = input<LakeGeometry[]>([]);

  private readonly el = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private layers: L.Layer[] = [];

  constructor() {
    afterNextRender(() => {
      this.map = L.map(this.el().nativeElement, { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
      this.redraw();
    });
    effect(() => {
      this.imagery();
      this.outlines();
      this.frame();
      if (this.map) this.redraw();
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  private redraw(): void {
    const map = this.map!;
    for (const l of this.layers) map.removeLayer(l);
    this.layers = [];
    const css = getComputedStyle(document.documentElement);
    const img = this.imagery();
    const base = img ? L.tileLayer(img, { attribution: this.imageryAttribution(), maxZoom: 18 }) : this.terrain() ? L.tileLayer(TERRAIN_URL, { attribution: TERRAIN_ATTRIBUTION, maxZoom: 16 }) : null;
    if (base) {
      base.addTo(map);
      this.layers.push(base);
    }
    for (const o of this.outlines()) {
      const color = css.getPropertyValue(o.token).trim();
      const layer = L.geoJSON(o.geometry as GeoJSON.Geometry, { style: { color, weight: o.weight ?? 2, dashArray: o.dashed ? '5 4' : undefined, fill: !o.dashed, fillColor: color, fillOpacity: o.dashed ? 0 : 0.12 } }).addTo(map);
      this.layers.push(layer);
    }
    const frame = this.frame();
    if (frame.length) {
      const b = L.geoJSON({ type: 'GeometryCollection', geometries: frame } as unknown as GeoJSON.GeometryCollection).getBounds();
      map.fitBounds(b.pad(0.25), { animate: false });
    }
  }
}
