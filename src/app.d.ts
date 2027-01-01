// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  namespace App {
    // interface Error {}
    // interface Locals {}
    // interface PageData {}
    interface PageState {
      /** The Routes map's view for this history entry (Back/forward through map zooms). */
      routeMapView?: import('$lib/utils/mapViewHistory').MapHistoryView;
    }
    // interface Platform {}
  }
}

// Vite `?worker` imports — the chunk's default export is a `Worker` constructor.
declare module '*?worker' {
  const WorkerConstructor: {
    new (options?: { name?: string }): Worker;
  };
  export default WorkerConstructor;
}

export {};
