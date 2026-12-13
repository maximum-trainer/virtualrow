// #1258: the landing page, published at /virtualrow/ (index.html).
import { loadSiteData, sized } from '../../../lib/site/siteData.server';

export function load() {
  const { content, facts } = loadSiteData();
  return {
    content,
    facts,
    hero: sized({ file: content.hero.image, alt: content.hero.imageAlt }),
    gallery: content.gallery.shots.map(sized),
  };
}
