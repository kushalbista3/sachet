# Sachet (सचेत)

Satellite screening of glacial lakes in the Nepal-relevant Himalaya, built on Google Earth Engine.
Sachet tracks lake area over time and flags abnormal growth for human review.

**What it is not**
- It does not forecast outbursts or their timing. Outburst triggers act over hours, and satellite revisit is days.
- It does not detect rock/ice avalanches, landslide dams or slope failures. The August 2026 Rasuwa flood
  was a rock-and-ice avalanche that dammed the Lhende Khola, not a glacial lake outburst. Sachet would not have caught it.
- It is not an alerting authority. It flags candidates for review, and nothing is issued automatically.

## Layout
```
packages/shared   @sachet/shared: TypeScript types shared by API and web
apps/api          Express + TypeScript API; all Earth Engine code lives in src/ee/
apps/web          Angular (standalone components)
```

## Setup
1. `npm install`
2. `cp apps/api/.env.example apps/api/.env` and fill in `MONGODB_URI`, `EE_PROJECT_ID`, `EE_SERVICE_ACCOUNT_KEY_PATH`.
   The service-account key stays outside the repo.
3. `npm run build -w @sachet/shared`
4. `npm run dev:api` (port 3000) and `npm run dev:web` (port 4200, which proxies `/api`)

`GET /api/health` reports MongoDB, Earth Engine reachability and per-dataset access.

## Loading a lake inventory
The `lakes` collection stays empty until a real inventory is loaded:
```
npm run load:inventory -- --file <inventory.geojson> --mapping <mapping.json> \
  --source "<dataset name and version>" --source-date YYYY-MM-DD          # dry run
npm run load:inventory -- ... --commit                                    # write
```
- The input is a GeoJSON FeatureCollection in WGS84 with Polygon or MultiPolygon features.
- `mapping.json` maps fields to the file's property names, for example
  `{"lakeId": "<id property>", "name": "<name property or null>", "basin": null, "country": null, "elevationM": null}`.
