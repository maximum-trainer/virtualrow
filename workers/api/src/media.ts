/**
 * #1578 — end-of-row screenshots for Strava posts.
 *
 *   PUT /api/media/sessions/<sessionId>   (athlete's bearer, body image/jpeg)
 *     Stores the JPEG for that row, replacing an earlier one, and answers
 *     `{ url }`: a public, unguessable link the activity description carries.
 *
 *   GET /media/<id>.jpg                    (public)
 *     Serves it. Immutable, so browsers and Strava's link preview cache it.
 *
 * Strava's API cannot take photos, so a link in the description is the way
 * the screenshot reaches the activity.
 */

export const MAX_MEDIA_BYTES = 400 * 1024;
export const MEDIA_RETENTION_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

export const MEDIA_UPLOAD_ROUTE = /^\/api\/media\/sessions\/([A-Za-z0-9_-]{1,128})$/;
export const MEDIA_GET_ROUTE = /^\/media\/([0-9a-f]{32})\.jpg$/;

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export async function putSessionMedia(
  db: D1Database,
  userId: string,
  sessionId: string,
  request: Request,
  publicBase: string,
  now: number,
): Promise<Response> {
  if ((request.headers.get('Content-Type') ?? '').split(';')[0]?.trim() !== 'image/jpeg') {
    return Response.json({ error: 'expected image/jpeg' }, { status: 415 });
  }
  if (Number(request.headers.get('Content-Length') ?? '0') > MAX_MEDIA_BYTES) {
    return Response.json({ error: 'too-large' }, { status: 413 });
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_MEDIA_BYTES) return Response.json({ error: 'too-large' }, { status: 413 });
  if (!isJpeg(bytes)) return Response.json({ error: 'not-a-jpeg' }, { status: 400 });

  // A fresh id on every upload, so a replaced screenshot never serves stale from a cache.
  const id = randomId();
  await db
    .prepare(
      `INSERT INTO session_media (id, user_id, session_id, content_type, bytes, created_at)
       VALUES (?, ?, ?, 'image/jpeg', ?, ?)
       ON CONFLICT(user_id, session_id) DO UPDATE SET
         id = excluded.id, bytes = excluded.bytes, created_at = excluded.created_at`,
    )
    .bind(id, userId, sessionId, bytes, now)
    .run();
  return Response.json({ url: `${publicBase.replace(/\/+$/, '')}/media/${id}.jpg` }, { status: 201 });
}

export async function getMedia(db: D1Database, id: string): Promise<Response> {
  const row = await db
    .prepare('SELECT bytes, content_type FROM session_media WHERE id = ?')
    .bind(id)
    .first<{ bytes: ArrayBuffer; content_type: string }>();
  if (!row) return new Response('Not Found', { status: 404 });
  return new Response(row.bytes, {
    status: 200,
    headers: {
      'Content-Type': row.content_type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

export async function runMediaRetention(db: D1Database, now: number): Promise<void> {
  await db.prepare('DELETE FROM session_media WHERE created_at < ?').bind(now - MEDIA_RETENTION_DAYS * DAY_MS).run();
}
