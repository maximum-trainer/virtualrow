/**
 * #1233 — one reading of an Overpass reply for every caller.
 *
 * Overpass can fail a query and still answer HTTP 200: the body then carries
 * a `remark` such as `runtime error: Query timed out in "query" at line 3
 * after 41 seconds.` with an empty (or truncated) `elements` list. That is a
 * failure, not "nothing here", and must go through the caller's retry and
 * mirror path and never reach a cache. A body that is not JSON at all (the
 * kumi mirror sometimes answers with an XML or HTML error page) fails the
 * same way.
 */
import type { OverpassElement } from './routeEnrichmentService';

/** An Overpass reply that is a failure dressed as a 200. Callers treat it as retryable. */
export class OverpassReplyError extends Error {
  override readonly name = 'OverpassReplyError';
}

/**
 * The failure a remark reports, or null for an informational remark (or
 * none). `runtime error: …` is always a failure; `runtime remark: …` is one
 * when it reports a timeout or running out of memory.
 */
export const overpassFailureRemark = (remark: unknown): string | null => {
  if (typeof remark !== 'string') return null;
  const text = remark.trim();
  if (/^runtime error/i.test(text)) return text;
  if (/^runtime remark/i.test(text) && /timed out|timeout|out of memory/i.test(text)) return text;
  return null;
};

/**
 * The elements of a parsed Overpass body. Throws `OverpassReplyError` for a
 * body that is not an Overpass JSON object, or that carries a failure remark
 * (with or without elements: a truncated set must not pass as complete).
 */
export const overpassElementsOf = (payload: unknown): OverpassElement[] => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new OverpassReplyError('Overpass reply is not a JSON object');
  }
  const body = payload as { elements?: unknown; remark?: unknown };
  const failure = overpassFailureRemark(body.remark);
  if (failure !== null) throw new OverpassReplyError(`Overpass: ${failure}`);
  if (body.elements === undefined) return [];
  if (!Array.isArray(body.elements)) throw new OverpassReplyError('Overpass reply has no elements list');
  return body.elements as OverpassElement[];
};

/** Reads a 200 response's body as Overpass JSON; a non-JSON body is an `OverpassReplyError`. */
export const readOverpassElements = async (response: Pick<Response, 'json'>): Promise<OverpassElement[]> => {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new OverpassReplyError(`Overpass reply is not JSON: ${String(error)}`);
  }
  return overpassElementsOf(payload);
};
