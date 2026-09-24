export interface CollectionAccess {
  /** Role in the system, e.g. "sentinel2", "dem:copernicus". */
  key: string;
  assetId: string;
  /** Confirmed by the maintainer for use in processing. */
  confirmed: boolean;
  accessible: boolean;
  /** Asset type reported by Earth Engine when accessible. */
  assetType?: string;
  error?: string;
}

export interface HealthResponse {
  api: 'ok';
  mongo: {
    configured: boolean;
    connected: boolean;
    dbName: string | null;
    error?: string;
  };
  earthEngine: {
    configured: boolean;
    initialized: boolean;
    reachable: boolean;
    project: string | null;
    error?: string;
  };
  collections: CollectionAccess[];
  /** Null when MongoDB is not connected (unknown, not zero). */
  lakeCount: number | null;
  checkedAt: string;
}
