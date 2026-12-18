/**
 * #1574 D1-a / D2-a — what a click on a rownative course does on the Routes
 * map and list. A signed-in athlete imports it as before. A guest imports a
 * course that has a pre-baked bundle, reading its map data from that bundle
 * only; any other course still asks them to sign in.
 */
export type CourseClick = 'import' | 'import-bundle-only' | 'sign-in';

export function courseClickFor(input: { readonly signedIn: boolean; readonly preBaked: boolean }): CourseClick {
  if (input.signedIn) return 'import';
  return input.preBaked ? 'import-bundle-only' : 'sign-in';
}
