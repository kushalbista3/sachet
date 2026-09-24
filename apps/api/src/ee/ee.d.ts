// Minimal typings for the official Earth Engine JS client, which ships none.
// Only the surface used by earthEngine.service.ts is declared; extend here as needed.
declare module '@google/earthengine' {
  type Callback<T> = (result: T, error?: string) => void;

  interface ComputedObject {
    evaluate(callback: Callback<unknown>): void;
  }

  interface EENumberStatic {
    (value: number): ComputedObject;
  }

  interface EEData {
    authenticateViaPrivateKey(
      privateKey: object,
      success?: () => void,
      error?: (error: string) => void,
      extraScopes?: string[] | null,
      suppressDefaultScopes?: boolean,
    ): void;
    getAsset(id: string, callback: Callback<Record<string, unknown> | null>): void;
  }

  interface EE {
    data: EEData;
    Number: EENumberStatic;
    initialize(
      baseUrl: string | null,
      tileUrl: string | null,
      success: () => void,
      error: (error: Error | string) => void,
      xsrfToken?: string | null,
      project?: string | null,
    ): void;
  }

  const ee: EE;
  export default ee;
  export type { ComputedObject };
}
