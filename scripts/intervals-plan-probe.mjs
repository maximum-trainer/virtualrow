// #1674 — TEMPORARY probe of intervals.icu's planned-event API for training
// plans: which step text gives which workout_doc targets (cadence, HR zone,
// pace /500m), whether events/bulk?upsert=true matches on external_id, and
// how plan events are deleted. Logs only; removed once the real contract
// leg is written from what it shows.

const VARIANTS = [
  ['rate', '- 10m 20-22rpm'],
  ['hr', '- 10m Z2 HR'],
  ['pace', '- 10m 2:05/500m Pace'],
  ['hr+rate', '- 10m Z2 HR 20-22rpm'],
  ['pace+rate', '- 10m 2:05/500m Pace 20-22rpm'],
  ['pace-band', '- 10m 2:00-2:05/500m Pace'],
  ['hr+pace', '- 10m Z2 HR 2:05/500m Pace'],
  ['hr-band+rate', '- 10m Z2-Z3 HR 20-22rpm'],
  ['dist+pace+rate', '- 2000mtr 2:05/500m Pace 24-26rpm'],
  ['full', 'Warmup\n- 10m Z1 HR 18-20rpm\n\n4x\n- 3m Z3 HR 24rpm\n- Rest 2m 18rpm\n\nCooldown\n- 5m 18rpm'],
];

export async function probeTrainingPlanApi(raw, log) {
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const tag = `vr-probe-${Date.now()}`;
  const events = VARIANTS.map(([name, description], i) => ({
    category: 'WORKOUT',
    type: 'Rowing',
    name: `VirtualRow probe ${name}`,
    description,
    start_date_local: `${day(30 + (i % 7))}T00:00:00`,
    external_id: `${tag}-${i}`,
    tags: ['virtualrow-plan', tag],
  }));
  const list = () => raw('GET', `/events?oldest=${day(29)}&newest=${day(38)}&category=WORKOUT`);
  const mineOf = (r) => (Array.isArray(r?.json) ? r.json : []).filter((e) => String(e.external_id ?? '').startsWith(tag) || (e.tags ?? []).includes(tag));
  try {
    const r1 = await raw('POST', '/events/bulk?upsert=true', events);
    log(`probe bulk create: ${r1.status} ${r1.text.slice(0, 300)}`);
    const created = Array.isArray(r1.json) ? r1.json : [];
    for (const [i, e] of created.entries()) {
      log(`probe variant ${VARIANTS[i]?.[0]}: keys=${Object.keys(e ?? {}).join(',')} external_id=${e?.external_id} tags=${JSON.stringify(e?.tags)}`);
      log(`probe variant ${VARIANTS[i]?.[0]} workout_doc: ${JSON.stringify(e?.workout_doc ?? null)}`);
    }
    const r2 = await raw('POST', '/events/bulk?upsert=true', events.map((e) => ({ ...e, name: `${e.name} v2` })));
    log(`probe bulk upsert: ${r2.status} ids=${JSON.stringify(Array.isArray(r2.json) ? r2.json.map((e) => e.id) : null)} firstIds=${JSON.stringify(created.map((e) => e.id))}`);
    const l1 = await list();
    const mine = mineOf(l1);
    log(`probe list: ${l1.status} mine=${mine.length} names=${JSON.stringify(mine.map((e) => e.name))}`);
    if (mine[0]) log(`probe list item: ${JSON.stringify(mine[0]).slice(0, 1500)}`);
    const del = await raw('PUT', '/events/bulk-delete', events.slice(0, 2).map((e) => ({ external_id: e.external_id })));
    log(`probe bulk-delete by external_id: ${del.status} ${del.text.slice(0, 200)}`);
    log(`probe after bulk-delete: mine=${mineOf(await list()).length}`);
  } catch (err) {
    log(`probe error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    for (const e of mineOf(await list().catch(() => null))) {
      const d = await raw('DELETE', `/events/${encodeURIComponent(String(e.id))}`).catch(() => ({ status: 0 }));
      log(`probe cleanup delete ${e.id}: ${d.status}`);
    }
  }
}
