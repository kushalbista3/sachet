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
  styles: `.map { height: clamp(360px, calc(100vh - 400px), 640px); width: 100%; border-radius: var(--radius-sm); background: var(--ink); }`,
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

  /** Colour tokens from styles.css (Leaflet needs literal colours). */
  private token(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  private redraw(): void {
    const map = this.map!;
    const water = this.token('--water');
    const reference = this.token('--reference');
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
      overlays['Cloud, Cloud Score+ (magenta)'] = L.tileLayer(img.cloudMasked, { opacity: 0.5, maxZoom: 18 });
      overlays['Snow/ice (white)'] = L.tileLayer(img.snowIce, { opacity: 0.6, maxZoom: 18 });
    }

    const regions = (this.measurement()?.method.params['regions'] ?? null) as Record<string, GeoJSON.Geometry> | null;
    if (regions?.['searchRegion']) {
      overlays['Search region'] = L.geoJSON(regions['searchRegion'], { style: { color: '#ffffff', weight: 1, dashArray: '6 4', fill: false } });
    }
    if (regions?.['lakeZone']) {
      overlays['Lake zone (histogram)'] = L.geoJSON(regions['lakeZone'], { style: { color: this.token('--gap'), weight: 1, dashArray: '2 4', fill: false } });
    }
    const referenceLayer = L.geoJSON(this.lake().referenceGeometry as GeoJSON.Geometry, { style: { color: reference, weight: 2, fill: false } });
    overlays['Reference outline'] = referenceLayer;
    const waterGeometry = this.measurement()?.waterGeometry;
    if (waterGeometry) {
      overlays['Water polygon (measured)'] = L.geoJSON(waterGeometry as GeoJSON.Geometry, { style: { color: water, weight: 2, fillColor: water, fillOpacity: 0.18 } });
    }
    const others = (this.measurement()?.otherParts ?? []).map((o) => o.waterGeometry).filter((g) => g != null);
    if (others.length) {
      overlays['Water at other outline parts (not in lake area)'] = L.geoJSON(
        { type: 'GeometryCollection', geometries: others } as unknown as GeoJSON.GeometryCollection,
        { style: { color: water, weight: 2, dashArray: '4 3', fillColor: water, fillOpacity: 0.08 } },
      );
    }

    const defaultBase = Object.values(base)[0];
    if (defaultBase) {
      defaultBase.addTo(map);
      this.layers.push(defaultBase);
    }
    // On by default: the outlines a reader needs to judge the measurement. Regions and masks are one click away.
    const onByDefault = new Set(['Reference outline', 'Water polygon (measured)', 'Water at other outline parts (not in lake area)']);
    for (const [name, layer] of Object.entries(overlays)) {
      if (onByDefault.has(name)) {
        layer.addTo(map);
        this.layers.push(layer);
      }
    }
    for (const l of [...Object.values(base), ...Object.values(overlays)]) if (!this.layers.includes(l)) this.layers.push(l);
    this.control = L.control.layers(base, overlays, { collapsed: true }).addTo(map);

    // Frame the lake: reference outline plus the measured water, with a margin of context.
    const bounds = referenceLayer.getBounds();
    const waterLayer = overlays['Water polygon (measured)'] as L.GeoJSON | undefined;
    if (waterLayer) bounds.extend(waterLayer.getBounds());
    map.fitBounds(bounds.pad(0.35));
  }
}
