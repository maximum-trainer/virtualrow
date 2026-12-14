import { OVERPASS_SERVERS } from '../../../src/lib/adapters/overpassEndpoints';

/**
 * #1327 FR4 — every Overpass server the app may ask in its round robin.
 * A spec that answers or blocks Overpass must cover all of them: the next
 * query may start on any one, and the waterway walk rotates too.
 */
const OVERPASS_URLS = OVERPASS_SERVERS.map((server) => new URL(server.url));

/** Whether `url` is a request to one of the app's Overpass servers. */
export const isOverpassUrl = (url: URL | string): boolean => {
  const u = typeof url === 'string' ? new URL(url) : url;
  return OVERPASS_URLS.some((server) => u.hostname === server.hostname && u.pathname.startsWith(server.pathname.replace(/interpreter$/, '')));
};
