// #1258 FR2 / D4-a: engineering content, published at /virtualrow/developers.html.
import { loadSiteData } from '../../../../lib/site/siteData.server';

export function load() {
  const { content } = loadSiteData();
  return { content };
}
