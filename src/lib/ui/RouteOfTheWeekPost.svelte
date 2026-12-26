<!--
  #1654 FR4 / FR9 — on the session summary of a row on this week's Route of
  the week: post the time to the weekly leaderboard and show its rank.

  Shown only for a signed-in, real row (not demo, guest or start-alongside)
  on a PM5 or FTMS rower that covered the full course during the week the
  course is live. The public name is asked once and remembered on this
  device. The Worker re-times the row from its stream and keeps the
  athlete's best (D7-a), so posting a slower row says the best still stands.
-->
<script lang="ts">
  import { Effect, Either } from 'effect';
  import { entryFromRow, formatRowTime, rankLine, type RowForEntry, type EntryRefusal } from '../domain/routeOfTheWeek';
  import type { RouteOfTheWeekError, RouteOfTheWeekService, RouteOfTheWeekWeek } from '../adapters/routeOfTheWeekService';

  interface Props {
    service: Pick<RouteOfTheWeekService, 'available' | 'current' | 'post'>;
    session: RowForEntry;
    /** The rownative course id of the route rowed, or null for any other route. */
    courseId: string | null;
    isDemo: boolean;
    signedIn: boolean;
    defaultName: string;
    tier: string | null;
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  }

  let { service, session, courseId, isDemo, signedIn, defaultName, tier, storage = globalThis.localStorage ?? null }: Props = $props();

  const NAME_KEY = 'virtualrow:rotw-name';
  let week = $state<RouteOfTheWeekWeek | null>(null);
  let refusal = $state<EntryRefusal | null>(null);
  // svelte-ignore state_referenced_locally
  let name = $state(storage?.getItem(NAME_KEY) ?? defaultName.split(' ')[0] ?? '');
  let posting = $state(false);
  let result = $state<string | null>(null);
  let error = $state<string | null>(null);

  const run = <A,>(effect: Effect.Effect<A, RouteOfTheWeekError>) => Effect.runPromise(Effect.either(effect));

  const REFUSAL_TEXT: Partial<Record<EntryRefusal, string>> = {
    'short-of-course': 'This row stopped short of the full course, so it is not on the Route of the week board.',
    machine: 'Only rows on a PM5 or FTMS rower go on the Route of the week board.',
    'no-strokes': 'This row has no stroke data, so it cannot go on the Route of the week board.',
  };

  $effect(() => {
    if (!signedIn || isDemo || !courseId || !service.available) return;
    void run(service.current()).then((out) => {
      if (Either.isLeft(out) || out.right.current.routeId !== courseId) return;
      week = out.right.current;
      const entry = entryFromRow(session, { weekStart: week.weekStartMs, courseMetres: week.distanceMeters }, { isDemo, displayName: name, tier });
      refusal = entry.ok ? null : entry.reason;
    });
  });

  async function post(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!week) return;
    const entry = entryFromRow(session, { weekStart: week.weekStartMs, courseMetres: week.distanceMeters }, { isDemo, displayName: name, tier });
    if (!entry.ok) {
      refusal = entry.reason;
      return;
    }
    posting = true;
    error = null;
    storage?.setItem(NAME_KEY, name.trim());
    const out = await run(service.post(week.weekStart, entry.body));
    posting = false;
    if (Either.isLeft(out)) {
      const e = out.left;
      error = e._tag === 'RouteOfTheWeekRejected' ? `Not accepted: ${e.reason.replace(/-/g, ' ')}.` : e.message;
      return;
    }
    const { best, improved, total } = out.right;
    if (!best) return;
    result = improved
      ? `Posted ${formatRowTime(best.seconds)}: ${rankLine(best.rank, total)}.`
      : `Your best this week, ${formatRowTime(best.seconds)}, still stands: ${rankLine(best.rank, total)}.`;
  }
</script>

{#if week}
  <section class="rotw-post" data-testid="rotw-post">
    <h3 class="rotw-post__title">Route of the week</h3>
    {#if result}
      <p data-testid="rotw-post-result">{result}</p>
    {:else if refusal}
      {#if REFUSAL_TEXT[refusal]}<p data-testid="rotw-post-refusal">{REFUSAL_TEXT[refusal]}</p>{/if}
    {:else}
      <form class="rotw-post__form" onsubmit={(e) => void post(e)}>
        <label>Public name <input name="rotwName" maxlength="40" required bind:value={name} /></label>
        <button type="submit" data-testid="rotw-post-button" disabled={posting || name.trim().length === 0}>
          {posting ? 'Posting…' : 'Post my time'}
        </button>
      </form>
    {/if}
    {#if error}<p class="rotw-post__error" role="alert">{error}</p>{/if}
  </section>
{/if}

<style>
  .rotw-post {
    border: 1px solid #4a90d9;
    border-radius: 10px;
    padding: 0.75rem 0.9rem;
    margin: 0.75rem 0;
  }
  .rotw-post__title {
    margin: 0 0 0.4rem;
    font-size: 1rem;
  }
  .rotw-post p {
    margin: 0.3rem 0;
  }
  .rotw-post__form {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  .rotw-post__error {
    color: #e39aa9;
  }
</style>
