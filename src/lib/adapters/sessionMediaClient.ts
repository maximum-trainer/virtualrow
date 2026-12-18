/**
 * #1578 — upload a row's end-of-row screenshot to the Worker, which keeps it
 * and answers with a public link (`/media/<id>.jpg`). The link is what goes
 * in the Strava activity's description: Strava's API takes no photos.
 *
 * Every failure (no Worker, no sign-in, network, non-2xx) is `null`: a row
 * still posts to Strava without its screenshot.
 */
import { Effect } from 'effect';

export interface SessionMediaClientOptions {
  baseUrl: string | null;
  /** The athlete's intervals.icu bearer; may wait for a token being restored. */
  getToken: () => string | null | Promise<string | null>;
  fetch?: typeof fetch;
}

export interface SessionMediaClient {
  upload(sessionId: string, jpeg: Blob): Effect.Effect<string | null>;
}

function readUrl(text: string): string | null {
  try {
    const body: { url?: unknown } = JSON.parse(text);
    return typeof body.url === 'string' && /^https:\/\//.test(body.url) ? body.url : null;
  } catch {
    return null;
  }
}

export function createSessionMediaClient(options: SessionMediaClientOptions): SessionMediaClient {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  return {
    upload(sessionId, jpeg) {
      const base = options.baseUrl;
      if (!base) return Effect.succeed(null);
      return Effect.tryPromise(() => Promise.resolve(options.getToken())).pipe(
        Effect.flatMap((token) =>
          token
            ? Effect.tryPromise(() =>
                doFetch(`${base.replace(/\/+$/, '')}/api/media/sessions/${encodeURIComponent(sessionId)}`, {
                  method: 'PUT',
                  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' },
                  body: jpeg,
                }),
              ).pipe(
                Effect.flatMap((res) =>
                  res.ok ? Effect.tryPromise(() => res.text()).pipe(Effect.map(readUrl)) : Effect.succeed(null),
                ),
              )
            : Effect.succeed(null),
        ),
        Effect.orElseSucceed(() => null),
      );
    },
  };
}

/**
 * The activity description. Strava shows it as plain text: no images, no
 * markup; a bare https URL is made a link on strava.com and in the app.
 */
export function stravaDescription(screenshotUrl: string | null): string {
  return screenshotUrl ? `Rowed on VirtualRow.\nScreenshot of the finish: ${screenshotUrl}` : 'Rowed on VirtualRow.';
}
