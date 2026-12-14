<!--
  #1337 (RV-25b) — opt-in rankings on the Progress page.

  Off by default (FR4): until the rower opts in, nothing is sent. Opting in
  asks for a public display name and the category fields (FR2: birth year,
  sex, weight), all entered by the rower and never needed to row. Each PB
  can be submitted with its saved 1 Hz stream; the Worker recomputes it and
  refuses one the stream doesn't back (FR3). Leaving removes every entry.
-->
<script lang="ts">
  import { Effect, Either } from 'effect';
  import { STANDARD_PIECES, type PersonalBest, type PieceId } from '../domain/bestEfforts';
  import {
    RANKING_AGE_BANDS,
    rankingAgeBand,
    rankingWeightClass,
    type RankingAgeBand,
    type RankingError,
    type RankingMembership,
    type RankingSex,
    type RankingTableRow,
    type RankingWeightClass,
    type RankingsService,
  } from '../adapters/rankingsService';
  import { formatPieceResult } from './progressFormat';

  interface Props {
    service: Pick<RankingsService, 'membership' | 'optIn' | 'leave' | 'submit' | 'table'>;
    bests: readonly PersonalBest[];
    loadSamples: (sessionId: string) => Promise<readonly { t: number; distance: number }[] | null>;
    defaultName?: string;
    now?: () => number;
  }

  let { service, bests, loadSamples, defaultName = '', now = () => Date.now() }: Props = $props();

  let status = $state<'loading' | 'out' | 'in' | 'error'>('loading');
  let member = $state<RankingMembership | null>(null);
  let message = $state<string | null>(null);
  // svelte-ignore state_referenced_locally
  let form = $state({ displayName: defaultName, birthYear: '', sex: 'M' as RankingSex, weightKg: '' });
  let submitted = $state<Partial<Record<PieceId, string>>>({});
  let tablePiece = $state<PieceId>('2k');
  let tableAge = $state<RankingAgeBand>('30-39');
  let tableSex = $state<RankingSex>('M');
  let tableClass = $state<RankingWeightClass>('heavyweight');
  let rows = $state<readonly RankingTableRow[] | null>(null);

  const describe = (e: RankingError): string =>
    e._tag === 'RankingRejected' ? `Not accepted: ${e.reason.replace(/-/g, ' ')}.` : e.message;

  const run = <A,>(effect: Effect.Effect<A, RankingError>) => Effect.runPromise(Effect.either(effect));

  async function loadTable(): Promise<void> {
    const out = await run(service.table({ piece: tablePiece, sex: tableSex, age: tableAge, weightClass: tableClass }));
    rows = Either.isRight(out) ? out.right : [];
    if (Either.isLeft(out)) message = describe(out.left);
  }

  function useCategory(m: RankingMembership): void {
    tableSex = m.sex;
    tableAge = rankingAgeBand(m.birthYear, now());
    tableClass = rankingWeightClass(m.sex, m.weightKg);
  }

  $effect(() => {
    void run(service.membership()).then((out) => {
      if (Either.isLeft(out)) {
        status = 'error';
        message = describe(out.left);
        return;
      }
      member = out.right;
      status = member ? 'in' : 'out';
      if (member) useCategory(member);
      void loadTable();
    });
  });

  async function optIn(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    message = null;
    const next: RankingMembership = {
      displayName: form.displayName.trim(),
      birthYear: Number(form.birthYear),
      sex: form.sex,
      weightKg: Number(form.weightKg),
    };
    const out = await run(service.optIn(next));
    if (Either.isLeft(out)) {
      message = describe(out.left);
      return;
    }
    member = out.right;
    status = 'in';
    useCategory(out.right);
    await loadTable();
  }

  async function leave(): Promise<void> {
    const out = await run(service.leave());
    if (Either.isLeft(out)) {
      message = describe(out.left);
      return;
    }
    member = null;
    submitted = {};
    status = 'out';
    message = 'You have left the rankings; every entry was removed.';
    await loadTable();
  }

  async function submit(pb: PersonalBest): Promise<void> {
    submitted = { ...submitted, [pb.pieceId]: 'Checking…' };
    const samples = await loadSamples(pb.sessionId);
    if (!samples || samples.length < 2) {
      submitted = { ...submitted, [pb.pieceId]: 'The row’s samples are not on this device.' };
      return;
    }
    const out = await run(service.submit({ pieceId: pb.pieceId, seconds: pb.seconds, metres: pb.metres, achievedAt: pb.achievedAt }, samples));
    submitted = { ...submitted, [pb.pieceId]: Either.isRight(out) ? 'Ranked' : describe(out.left) };
    if (Either.isRight(out) && pb.pieceId === tablePiece) await loadTable();
  }

  const pieceLabel = (id: PieceId): string => STANDARD_PIECES.find((p) => p.id === id)?.label ?? id;
</script>

<section class="progress-section" aria-labelledby="progress-rankings" data-testid="rankings-panel">
  <h2 id="progress-rankings">Rankings</h2>
  {#if status === 'loading'}
    <p class="progress-note">Loading…</p>
  {:else if status === 'out'}
    <p class="progress-note" data-testid="rankings-off">
      Rankings are off. Opt in to put your best times in tables by age and weight class, under a name you choose. Each time is checked against the row’s own data. Leaving removes every entry.
    </p>
    <form class="rankings-form" onsubmit={optIn} data-testid="rankings-opt-in">
      <label>Public name <input name="displayName" maxlength="40" required bind:value={form.displayName} /></label>
      <label>Birth year <input name="birthYear" type="number" min="1900" max="2020" required bind:value={form.birthYear} /></label>
      <label>Category
        <select name="sex" bind:value={form.sex}><option value="M">Men</option><option value="F">Women</option></select>
      </label>
      <label>Weight (kg) <input name="weightKg" type="number" step="0.1" min="25" max="250" required bind:value={form.weightKg} /></label>
      <button type="submit">Opt in</button>
    </form>
  {:else if status === 'in' && member}
    <p class="progress-note" data-testid="rankings-member">
      Ranked as <strong>{member.displayName}</strong>: {rankingAgeBand(member.birthYear, now())}, {rankingWeightClass(member.sex, member.weightKg)}.
      <button type="button" class="rankings-leave" onclick={leave} data-testid="rankings-leave">Leave rankings</button>
    </p>
    {#if bests.length > 0}
      <ul class="rankings-submit">
        {#each bests as pb (pb.pieceId)}
          <li data-testid="rankings-pb-{pb.pieceId}">
            {pieceLabel(pb.pieceId)} {formatPieceResult(pb)}
            <button type="button" onclick={() => submit(pb)} disabled={submitted[pb.pieceId] === 'Checking…' || submitted[pb.pieceId] === 'Ranked'}>Submit</button>
            {#if submitted[pb.pieceId]}<span class="progress-note" data-testid="rankings-result-{pb.pieceId}">{submitted[pb.pieceId]}</span>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
  {#if message}<p class="progress-note progress-note--warn" data-testid="rankings-message">{message}</p>{/if}

  {#if status !== 'loading' && status !== 'error'}
    <div class="rankings-table-controls">
      <select aria-label="Piece" bind:value={tablePiece} onchange={loadTable}>
        {#each STANDARD_PIECES as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
      </select>
      <select aria-label="Category" bind:value={tableSex} onchange={loadTable}><option value="M">Men</option><option value="F">Women</option></select>
      <select aria-label="Age" bind:value={tableAge} onchange={loadTable}>
        {#each RANKING_AGE_BANDS as a (a)}<option value={a}>{a}</option>{/each}
      </select>
      <select aria-label="Weight class" bind:value={tableClass} onchange={loadTable}>
        <option value="heavyweight">Heavyweight</option><option value="lightweight">Lightweight</option>
      </select>
    </div>
    {#if rows && rows.length > 0}
      <table class="progress-pbs" data-testid="rankings-table">
        <thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Result</th></tr></thead>
        <tbody>
          {#each rows as r (r.rank)}
            <tr><td>{r.rank}</td><td>{r.displayName}</td><td>{formatPieceResult({ pieceId: tablePiece, seconds: r.seconds, metres: r.metres })}</td></tr>
          {/each}
        </tbody>
      </table>
    {:else if rows}
      <p class="progress-note" data-testid="rankings-empty">No ranked times in this table yet.</p>
    {/if}
  {/if}
</section>

<style>
  .rankings-form { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: end; }
  .rankings-form label { display: flex; flex-direction: column; font-size: 0.8rem; gap: 0.2rem; }
  .rankings-submit { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
  .rankings-submit button, .rankings-leave { margin-left: 0.5rem; }
  .rankings-table-controls { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
