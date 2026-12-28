<!--
  #1674 FR12 — the simplified weekly training calendar: one row per plan week
  (Mon–Sun), each day's planned session with its time and a done / missed /
  today / upcoming state, and the week's planned vs done totals. Built from
  intervals.icu data and read only: no edit controls. The live, editable
  calendar is on intervals.icu, linked above the table.
-->
<script lang="ts">
  import type { PlanWeekRow } from '../domain/trainingCalendar';
  import { formatDuration, formatShortDay, WEEKDAY_NAMES } from './trainingPlanText';

  interface Props {
    weeks: readonly PlanWeekRow[];
    intervalsHref: string;
    loading?: boolean;
    error?: string | null;
  }

  let { weeks, intervalsHref, loading = false, error = null }: Props = $props();

  const STATE_WORDS = { done: 'Done', missed: 'Missed', today: 'Today', upcoming: '' } as const;
  const km = (m: number): string => (m / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 });

  let table = $state<HTMLTableElement | null>(null);
  // The current week scrolls into view once the weeks are in (FR12).
  $effect(() => {
    if (weeks.length === 0 || !table) return;
    const row = table.querySelector<HTMLElement>('.training-calendar__week--current');
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  });
</script>

<section class="training-section" aria-labelledby="training-calendar-heading" data-testid="training-calendar">
  <div class="training-calendar__bar">
    <h2 id="training-calendar-heading">Training calendar</h2>
    <a class="training-calendar__link" href={intervalsHref} target="_blank" rel="noopener noreferrer" data-testid="training-calendar-link">Open in intervals.icu ↗</a>
  </div>
  <p class="training-note">A read-only view of your plan from intervals.icu. Move or change sessions there.</p>
  {#if loading}<p class="training-note">Loading your intervals.icu calendar…</p>{/if}
  {#if error}<p class="training-note training-note--warn" data-testid="training-calendar-error">{error}</p>{/if}
  <div class="training-calendar__scroll">
    <table class="training-calendar" bind:this={table}>
      <thead>
        <tr>
          <th scope="col">Week</th>
          {#each WEEKDAY_NAMES as d (d)}<th scope="col">{d}</th>{/each}
          <th scope="col">Planned / done</th>
        </tr>
      </thead>
      <tbody>
        {#each weeks as week (week.week)}
          <tr class:training-calendar__week--current={week.current} aria-current={week.current ? 'date' : undefined} data-testid="training-week-{week.week}">
            <th scope="row">
              {week.week}
              <span class="training-calendar__date">{formatShortDay(week.monday).replace(/^\w+ /, '')}</span>
            </th>
            {#each week.days as day (day.date)}
              <td title={formatShortDay(day.date)}>
                {#each day.sessions as s (s.week * 100 + s.session)}
                  <span class="training-calendar__session training-calendar__session--{s.state}" data-testid="training-session" data-state={s.state}>
                    <span class="training-calendar__title">{s.title}</span>
                    {#if s.seconds > 0}<span>{formatDuration(s.seconds)}</span>{/if}
                    {#if STATE_WORDS[s.state]}<span class="training-calendar__state">{STATE_WORDS[s.state]}</span>{/if}
                  </span>
                {/each}
                {#if day.sessions.length === 0 && day.rowed.length > 0}
                  <span class="training-calendar__extra">Rowed {km(day.rowed.reduce((sum, r) => sum + r.distance, 0))} km</span>
                {/if}
              </td>
            {/each}
            <td class="training-calendar__total" data-testid="training-week-total-{week.week}">
              {week.done.sessions}/{week.planned.sessions} sessions
              <span>{formatDuration(week.planned.seconds)} planned</span>
              {#if week.done.seconds > 0}<span>{formatDuration(week.done.seconds)} · {km(week.done.metres)} km rowed</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>
