// Typings for the official Earth Engine JS client, which ships none.
// The client's API surface is large and dynamically generated, so `ee` is typed
// loosely; only code under src/ee/ may import it.
declare module '@google/earthengine' {
  type Callback<T> = (result: T, error?: string) => void;

  interface ComputedObject {
    evaluate(callback: Callback<unknown>): void;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ee: any;
  export default ee;
  export type { Callback, ComputedObject };
}
