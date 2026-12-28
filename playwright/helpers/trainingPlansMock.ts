/**
 * #1674 — a signed-in athlete and an in-memory intervals.icu calendar behind
 * the CORS proxy, for the Training tab specs: events/bulk upserts on
 * external_id, events GETs return what was pushed, bulk-delete removes by
 * external_id (the behaviour seen live, contract run 52260944318).
 */
import type { Page } from '@playwright/test';

export const ATHLETE = { id: 'i777001', name: 'Plan Athlete', email: 'plan@virtualrow.test' } as const;

export interface FakeCalendar {
  readonly events: Map<string, Record<string, unknown>>;
  readonly bulkCalls: Record<string, unknown>[][];
  readonly deleteCalls: { external_id: string }[][];
}

export async function signInWithFakeCalendar(page: Page, opts: { zones?: number[] | null } = {}): Promise<FakeCalendar> {
  const cal: FakeCalendar = { events: new Map(), bulkCalls: [], deleteCalls: [] };
  let nextId = 5_000_000;
  await page.addInitScript(({ user }) => {
    sessionStorage.setItem('vr_auth_user', JSON.stringify(user));
    sessionStorage.setItem('vr_auth_refresh_token', 'plan-refresh-token');
  }, { user: ATHLETE });
  await page.route('**/proxy/api/oauth/token**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'plan-access-token', refresh_token: 'plan-refresh-token', expires_in: 3600, token_type: 'Bearer', athlete_id: 777001 }),
    }),
  );
  await page.route('**/mt-intervals-proxy.intervals-login.workers.dev/proxy/api/v1/athlete/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v1\/athlete\/[^/]+/, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/events/bulk' && req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>[];
      cal.bulkCalls.push(body);
      return json(
        body.map((e) => {
          const key = String(e['external_id']);
          const existing = cal.events.get(key);
          const ev = { ...e, id: existing?.['id'] ?? nextId++ };
          cal.events.set(key, ev);
          return ev;
        }),
      );
    }
    if (path === '/events/bulk-delete' && req.method() === 'PUT') {
      const body = req.postDataJSON() as { external_id: string }[];
      cal.deleteCalls.push(body);
      for (const b of body) cal.events.delete(b.external_id);
      return json({ eventsDeleted: body.length });
    }
    if (path === '/events' && req.method() === 'GET') {
      const oldest = url.searchParams.get('oldest') ?? '0000';
      const newest = url.searchParams.get('newest') ?? '9999';
      return json([...cal.events.values()].filter((e) => {
        const d = String(e['start_date_local']).slice(0, 10);
        return d >= oldest && d <= newest;
      }));
    }
    if (path === '/activities') return json([]);
    if (path === '/sport-settings') {
      return opts.zones ? json([{ types: ['Rowing'], hr_zones: opts.zones }]) : json([]);
    }
    return route.continue();
  });
  return cal;
}
