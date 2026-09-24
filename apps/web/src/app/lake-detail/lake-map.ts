import { Component, ElementRef, OnDestroy, afterNextRender, effect, input, viewChild } from '@angular/core';
import * as L from 'leaflet';
import type { Lake, Measurement, SceneImagery } from '@sachet/shared';

/**
 * Map for sanity-checking one measurement: the scene's own imagery (no third-party
 * basemap) with the reference outline, analysis regions and the delineated water polygon.
 */
@Component({
  selector: 'app-lake-map',
  template: `<div #map class="map"></div>`,
  styles: `.map { height: 560px; width: 100%; border-radius: 6px; background: #222; }`,
})
export class LakeMap implements OnDestroy {
  readonly lake = input.required<Lake>();
  readonly measurement = input<Measurement | null>(null);
  readonly imagery = input<SceneImagery | null>(null);

  private readonly el = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private control?: L.Control.Layers;
  private layers: L.Layer[] = [];

  constructor() {
    afterNextRender(() => {
      this.map = L.map(this.el().nativeElement, { zoomControl: true, attributionControl: true });
      this.redraw();
    });
    effect(() => {
      // Track inputs, then redraw once the map exists.
      this.lake();
      this.measurement();
      this.imagery();
      if (this.map) this.redraw();
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  private redraw(): void {
    const map = this.map!;
    for (const l of this.layers) map.removeLayer(l);
    this.control?.remove();
    this.layers = [];

    const base: Record<string, L.Layer> = {};
    const overlays: Record<string, L.Layer> = {};
    const img = this.imagery();
    if (img) {
      const attribution = `Copernicus Sentinel-2 L2A, scene ${img.sceneId} (via Google Earth Engine)`;
      base['True colour (B4/B3/B2)'] = L.tileLayer(img.trueColor, { attribution, maxZoom: 18 });
      base['NDWI'] = L.tileLayer(img.ndwi, { attribution, maxZoom: 18 });
      overlays['SCL masked pixels (magenta)'] = L.tileLayer(img.sclMasked, { opacity: 0.5, maxZoom: 18 });
      overlays['Bright in NIR: snow/ice (white)'] = L.tileLayer(img.nirSnowIce, { opacity: 0.6, maxZoom: 18 });
    }

    const regions = (this.measurement()?.method.params['regions'] ?? null) as Record<string, GeoJSON.Geometry> | null;
    if (regions?.['searchRegion']) {
      overlays['Search region'] = L.geoJSON(regions['searchRegion'], { style: { color: '#ffffff', weight: 1, dashArray: '6 4', fill: false } });
    }
    if (regions?.['lakeZone']) {
      overlays['Lake zone (histogram)'] = L.geoJSON(regions['lakeZone'], { style: { color: '#ffd24d', weight: 1, dashArray: '2 4', fill: false } });
    }
    const reference = L.geoJSON(this.lake().referenceGeometry as GeoJSON.Geometry, { style: { color: '#ff7f0e', weight: 2, fill: false } });
    overlays['Reference outline'] = reference;
    const water = this.measurement()?.waterGeometry;
    if (water) {
      overlays['Water polygon (measured)'] = L.geoJSON(water as GeoJSON.Geometry, { style: { color: '#00e5ff', weight: 2, fillOpacity: 0.15 } });
    }
    const others = (this.measurement()?.otherParts ?? []).map((o) => o.waterGeometry).filter((g) => g != null);
    if (others.length) {
      overlays['Water at other outline parts (not in lake area)'] = L.geoJSON(
        { type: 'GeometryCollection', geometries: others } as unknown as GeoJSON.GeometryCollection,
        { style: { color: '#b388ff', weight: 2, dashArray: '4 3', fillOpacity: 0.1 } },
      );
    }

    const defaultBase = Object.values(base)[0];
    if (defaultBase) {
      defaultBase.addTo(map);
      this.layers.push(defaultBase);
    }
    for (const [name, layer] of Object.entries(overlays)) {
      if (name !== 'SCL masked pixels (magenta)' && name !== 'Bright in NIR: snow/ice (white)') {
        layer.addTo(map);
        this.layers.push(layer);
      }
    }
    for (const l of [...Object.values(base), ...Object.values(overlays)]) if (!this.layers.includes(l)) this.layers.push(l);
    this.control = L.control.layers(base, overlays, { collapsed: false }).addTo(map);

    const fit = (overlays['Search region'] as L.GeoJSON | undefined) ?? reference;
    map.fitBounds(fit.getBounds(), { padding: [10, 10] });
  }
}
