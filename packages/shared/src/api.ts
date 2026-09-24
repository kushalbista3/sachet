import type { Lake } from './lake.js';
import type { Measurement } from './measurement.js';

export type LakeSummary = Pick<Lake, 'lakeId' | 'origin' | 'status' | 'name' | 'basin' | 'country' | 'elevationM' | 'centroid'>;

export interface LakeListResponse {
  total: number;
  skip: number;
  limit: number;
  items: LakeSummary[];
}

/** List rows omit waterGeometry and method.params; fetch the full record by id. */
export type MeasurementSummary = Omit<Measurement, 'waterGeometry' | 'method'> & {
  _id: string;
  method: Omit<Measurement['method'], 'params'>;
};

export interface MeasurementListResponse {
  items: MeasurementSummary[];
}

export interface MeasureResponse {
  /** False when this scene was already measured with the same method version. */
  created: boolean;
  measurement: Measurement & { _id: string };
}

export interface SceneImagery {
  measurementId: string;
  sceneId: string;
  sceneAssetId: string;
  /** XYZ tile URL templates ({z}/{x}/{y}); they expire, so request per view. */
  trueColor: string;
  ndwi: string;
  /** Cloud Score+ cloud (incl. shadow). */
  cloudMasked: string;
  /** Snow/ice: bright NIR AND high snow index. */
  snowIce: string;
  vis: Record<string, unknown>;
}

export interface ApiError {
  error: string;
  message: string;
}
