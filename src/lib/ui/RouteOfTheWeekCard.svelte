<!--
  #1654 FR8 — the pinned Route of the week card on the Challenges tab.

  It reads VirtualRow's own Worker, not rownative, so it shows even when the
  rownative list is unavailable (#1512). This week's course, the time left
  until Sunday 00:00 UTC, the leader and your best, a Row it button, next
  week's course once revealed (Thursday, D2-a), the leaderboard (FR6) and
  every past week (D9-a). Hidden on a build without the Worker.
-->
<script lang="ts">
  import { Effect, Either } from 'effect';
  import { formatRowTime, rankLine, timeLeft } from '../domain/routeOfTheWeek';
  import type {
    RouteOfTheWeekArchived,
    RouteOfTheWeekBoard,
    RouteOfTheWeekCurrent,
    RouteOfTheWeekError,
    RouteOfTheWeekService,
    RouteOfTheWeekWeek,
  } from '../adapters/routeOfTheWeekService';
  import { formatCourseMetres, formatSplitTenths } from '../utils/formatters';

  interface Props {
    service: Pick<RouteOfTheWeekService, 'available' | 'current' | 'leaderboard' | 'archive'>;
    /** Row this week's course. Resolves false when the course could not be loaded. */
    onRow?: (week: RouteOfTheWeekWeek) => Promise<boolean> | boolean;
    now?: () => number;
  }

  let { service, onRow, now = () => Date.now() }: Props = $props();

  let phase = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let data = $state<RouteOfTheWeekCurrent | null>(null);
  let board = $state<RouteOfTheWeekBoard | null>(null);
  let boardOpen = $state(false);
  let archive = $state<readonly RouteOfTheWeekArchived[] | null>(null);
  let archiveOpen = $state(false);
  let rowMessage = $state<string | null>(null);
  let clock = $state(now());

  const run = <A,>(effect: Effect.Effect<A, RouteOfTheWeekError>) => Effect.runPromise(Effect.either(effect));

  async function loadBoard(weekStart: string): Promise<void> {
    const out = await run(service.leaderboard(weekStart));
    board = Either.isRight(out) ? out.right : null;
  }

  $effect(() => {
    if (!service.available) {
      phase = 'unavailable';
      return;
    }
    void run(service.current()).then((out) => {
      if (Either.isLeft(out)) {
        phase = 'unavailable';
        return;
      }
      data = out.right;
      clock = now();
      phase = 'ready';
      void loadBoard(out.right.current.weekStart);
    });
    const tick = setInterval(() => (clock = now()), 30_000);
    return () => clearInterval(tick);
  });

  async function toggleArchive(): Promise<void> {
    archiveOpen = !archiveOpen;
    if (archiveOpen && archive === null) {
      const out = await run(service.archive());
      archive = Either.isRight(out) ? out.right : [];
    }
  }

  async function showWeek(weekStart: string): Promise<void> {
    boardOpen = true;
    await loadBoard(weekStart);
  }

  async function row(): Promise<void> {
    if (!data || !onRow) return;
    rowMessage = null;
    const ok = await onRow(data.current);
    if (!ok) rowMessage = 'This course could not be loaded. Try again in a moment.';
  }
</script>

{#if phase === 'ready' && data}
  {@const week = data.current}
  <section class="rotw" data-testid="route-of-the-week" aria-labelledby="rotw-title">
    <div class="rotw__top">
      <h2 id="rotw-title" class="rotw__title">Route of the week</h2>
      <span class="rotw__countdown" data-testid="rotw-countdown">{timeLeft(week.endsAtMs, clock)}</span>
    </div>
    <p class="rotw__route" data-testid="rotw-route">
      <strong>{week.routeName}</strong> · {formatCourseMetres(week.distanceMeters)}
    </p>
    <p class="rotw__meta">
      {#if week.leader}
        <span data-testid="rotw-leader">Leader: {week.leader.displayName}, {formatRowTime(week.leader.seconds)}</span>
      {:else}
        <span data-testid="rotw-leader">No times yet this week. Be the first.</span>
      {/if}
      <span>{week.entries} {week.entries === 1 ? 'rower' : 'rowers'}</span>
      {#if board?.mine && board.week.weekStart === week.weekStart}
        <span data-testid="rotw-mine">Your best: {formatRowTime(board.mine.seconds)} ({rankLine(board.mine.rank, board.total)})</span>
      {/if}
    </p>
    <p class="rotw__note">New route every Sunday at 00:00 UTC. Signed-in rows on a PM5 or FTMS rower post your time.</p>
    <div class="rotw__actions">
      {#if onRow}
        <button type="button" class="rotw__row" data-testid="rotw-row" onclick={() => void row()}>Row it</button>
      {/if}
      <button type="button" class="rotw__link" data-testid="rotw-board-toggle" aria-expanded={boardOpen} onclick={() => (boardOpen = !boardOpen)}>
        Leaderboard
      </button>
      <button type="button" class="rotw__link" data-testid="rotw-archive-toggle" aria-expanded={archiveOpen} onclick={() => void toggleArchive()}>
        Past weeks
      </button>
    </div>
    {#if rowMessage}<p class="rotw__error" role="alert">{rowMessage}</p>{/if}
    {#if data.next}
      <p class="rotw__next" data-testid="rotw-next">Next week: {data.next.routeName} · {formatCourseMetres(data.next.distanceMeters)}</p>
    {/if}

    {#if boardOpen}
      {#if board && board.entries.length > 0}
        <p class="rotw__board-title">
          {board.week.routeName}, week of {board.week.weekStart}{board.closed ? ' (final)' : ''}
        </p>
        <div class="rotw__table-wrap">
          <table class="rotw__table" data-testid="rotw-leaderboard">
            <thead>
              <tr><th>#</th><th>Rower</th><th>Time</th><th>/500 m</th><th>Rate</th><th>Watts</th><th>Machine</th></tr>
            </thead>
            <tbody>
              {#each board.entries as e (e.rank)}
                <tr class:rotw__mine={board.mine?.rank === e.rank}>
                  <td>{e.rank}</td>
                  <td>{e.displayName}{e.country ? ` (${e.country})` : ''}</td>
                  <td>{formatRowTime(e.seconds)}</td>
                  <td>{formatSplitTenths(e.avgSplitSeconds)}</td>
                  <td>{e.avgRate ?? '–'}</td>
                  <td>{e.avgWatts ?? '–'}</td>
                  <td>{e.machine === 'pm5' ? 'PM5' : 'FTMS'}{e.dragFactor ? ` · DF ${e.dragFactor}` : ''}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <p class="rotw__empty" data-testid="rotw-board-empty">No times this week.</p>
      {/if}
    {/if}

    {#if archiveOpen}
      {#if archive && archive.length > 0}
        <ul class="rotw__archive" data-testid="rotw-archive">
          {#each archive as w (w.weekStart)}
            <li>
              <button type="button" class="rotw__link" onclick={() => void showWeek(w.weekStart)}>
                {w.weekStart}: {w.routeName}
              </button>
              <span>{w.winner ? `won by ${w.winner.displayName}, ${formatRowTime(w.winner.seconds)}` : 'No times this week'}</span>
            </li>
          {/each}
        </ul>
      {:else if archive}
        <p class="rotw__empty">No past weeks yet.</p>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .rotw {
    border: 1px solid #4a90d9;
    background: #15203a;
    border-radius: 12px;
    padding: 1rem 1.1rem;
    margin-bottom: 1.25rem;
    color: #e8ecf3;
  }
  .rotw__top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .rotw__title {
    margin: 0;
    font-size: 1.2rem;
  }
  .rotw__countdown {
    font-size: 0.8rem;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    background: #163826;
    color: #7ed9a3;
    white-space: nowrap;
  }
  .rotw__route {
    margin: 0.4rem 0;
    font-size: 1.05rem;
  }
  .rotw__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin: 0.35rem 0;
    color: #cfd6e3;
    font-size: 0.92rem;
  }
  .rotw__note,
  .rotw__next,
  .rotw__empty,
  .rotw__board-title {
    margin: 0.4rem 0;
    color: #9aa6b8;
    font-size: 0.88rem;
  }
  .rotw__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.6rem;
  }
  .rotw__row {
    appearance: none;
    border: none;
    border-radius: 8px;
    background: #4a90d9;
    color: #fff;
    font: inherit;
    font-weight: 600;
    padding: 0.5rem 1.1rem;
    cursor: pointer;
  }
  .rotw__link {
    appearance: none;
    background: transparent;
    border: 1px solid #2a3345;
    border-radius: 999px;
    color: #cfd6e3;
    font: inherit;
    padding: 0.4rem 0.9rem;
    cursor: pointer;
  }
  .rotw__error {
    color: #e39aa9;
    margin: 0.4rem 0;
  }
  .rotw__table-wrap {
    overflow-x: auto;
  }
  .rotw__table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
  }
  .rotw__table th,
  .rotw__table td {
    text-align: left;
    padding: 0.3rem 0.45rem;
    border-bottom: 1px solid #2a3345;
    white-space: nowrap;
  }
  .rotw__mine {
    background: #1f2a3f;
    font-weight: 600;
  }
  .rotw__archive {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
    font-size: 0.88rem;
    color: #9aa6b8;
  }
  .rotw__archive li {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
</style>
