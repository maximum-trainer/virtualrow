// #1257: "How VirtualRow grew", published at /virtualrow/evolution.html.
// Every picture is frozen under docs/evolution/ (FR4).
import { loadSiteData, sized } from '../../../../lib/site/siteData.server';
import type { Shot } from '../../../../lib/site/siteContent';

const local = (s: Shot): Shot => ({ ...s, file: `evolution/${s.file}` });

export function load() {
  const { content, milestones } = loadSiteData();
  return {
    content,
    milestones,
    compare: milestones.compare.shots.map((s) => sized(local(s))),
    eras: milestones.eras.map((e) => ({ ...e, shots: e.shots.map((s) => sized(local(s))) })),
  };
}
