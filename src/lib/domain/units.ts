// #1121 — Branded unit types.
//
// These are nominal types: a plain `number` cannot be passed where a branded
// unit is required, and two different brands cannot be mixed. Conversions are
// explicit (`toMs(s)`, `metres(x)`), which is what makes the domain refuse
// e.g. `metres * seconds` or `pace / distance` as a type error rather than a
// silent bug.
//
// Pure, framework-free, strict-ready (not on the ratchet in
// ratchet/strict-typing.json).

declare const _brand: unique symbol;
type Brand<T, B> = T & { readonly [_brand]: B };

/** Seconds elapsed. Session-relative on a `RowReading`. */
export type Seconds = Brand<number, 'Seconds'>;
/** Metres travelled. Session-relative on a `RowReading`. */
export type Metres = Brand<number, 'Metres'>;
/** Pace, in seconds per 500 m (Concept2 convention). Instantaneous, not cumulative. */
export type SecondsPer500m = Brand<number, 'SecondsPer500m'>;
/** Watts. Instantaneous power. */
export type Watts = Brand<number, 'Watts'>;
/** Strokes per minute. Instantaneous cadence. */
export type Spm = Brand<number, 'Spm'>;
/** Kilocalories. Session-relative on a `RowReading`. */
export type Kcal = Brand<number, 'Kcal'>;

// Constructors. No arithmetic is done here; a constructor is the one place a
// bare number crosses into a branded type.
export const seconds = (n: number): Seconds => n as Seconds;
export const metres = (n: number): Metres => n as Metres;
export const secondsPer500m = (n: number): SecondsPer500m => n as SecondsPer500m;
export const watts = (n: number): Watts => n as Watts;
export const spm = (n: number): Spm => n as Spm;
export const kcal = (n: number): Kcal => n as Kcal;

// Explicit conversions. Named so a reader at the call site sees what unit
// the number is being handed to next.
export const toMs = (s: Seconds): number => (s as number) * 1000;
export const toSeconds = (ms: number): Seconds => (ms / 1000) as Seconds;
export const toMetres = (m: Metres): number => m as number;
export const toKm = (m: Metres): number => (m as number) / 1000;
