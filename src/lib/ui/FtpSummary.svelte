<!--
  #1762 FR4/FR7 — the row's FTP estimate on the session summary, and, for a
  signed-in row linked to intervals.icu, the question "Save N W as your
  rowing FTP?" (D3: asked every time the estimate differs, written only on
  yes). A row with no estimate shows nothing.
-->
<script lang="ts">
  import { Either } from 'effect';
  import { onMount } from 'svelte';
  import { runEither } from '../entry/runEffect';
  import { authService } from '../adapters/authService';
  import {
    intervalsIcuRowingFtpService,
    type IntervalsIcuRowingFtpService,
    type RowingFtpAuth,
  } from '../adapters/intervalsIcuRowingFtpService';
  import type { FtpEstimate, FtpIneligible, FtpResult, RowingFtpSetting } from '../domain/ftpEstimate';
  import { formatPaceTenths } from '../utils/formatters';
  import { ftpMethodLine } from './ftpSummaryFormat';

  interface Props {
    result: FtpResult | FtpIneligible;
    /** True for a signed-in, non-demo, non-guest row: only then is intervals.icu read or written. */
    canSave: boolean;
    athleteId: string | null;
    service?: Pick<IntervalsIcuRowingFtpService, 'fetchRowingFtp' | 'saveRowingFtp'>;
    auth?: RowingFtpAuth;
  }

  let { result, canSave, athleteId, service = intervalsIcuRowingFtpService, auth = authService }: Props = $props();

  type Prompt =
    | { phase: 'none' }
    | { phase: 'ask'; setting: RowingFtpSetting }
    | { phase: 'saving'; setting: RowingFtpSetting }
    | { phase: 'saved' }
    | { phase: 'error'; setting: RowingFtpSetting; message: string };

  let prompt = $state<Prompt>({ phase: 'none' });
  const estimate = $derived<FtpEstimate | null>('ftpWatts' in result ? result : null);

  onMount(() => {
    if (!canSave || estimate === null || athleteId === null) return;
    const watts = estimate.ftpWatts;
    void runEither(service.fetchRowingFtp(auth, athleteId)).then((outcome) => {
      if (Either.isLeft(outcome)) return;
      const setting = outcome.right ?? { id: 'Rowing', ftp: null };
      if (setting.ftp !== watts) prompt = { phase: 'ask', setting };
    });
  });

  async function saveFtp(setting: RowingFtpSetting): Promise<void> {
    if (estimate === null || athleteId === null) return;
    prompt = { phase: 'saving', setting };
    const outcome = await runEither(service.saveRowingFtp(auth, athleteId, setting.id, estimate.ftpWatts));
    prompt = Either.isLeft(outcome) ? { phase: 'error', setting, message: outcome.left.message } : { phase: 'saved' };
  }
</script>

{#if estimate}
  <div class="session-summary-ftp">
    <div class="session-stat" data-testid="session-summary-ftp">
      <span class="session-stat-label">FTP (est.)</span>
      <span class="session-stat-value">{estimate.ftpWatts}<span class="session-stat-unit">W</span></span>
      <span class="session-stat-unit">{formatPaceTenths(estimate.pacePer500)}</span>
    </div>
    <p class="session-summary-ftp-method" data-testid="session-summary-ftp-method">{ftpMethodLine(estimate)}</p>

    {#if prompt.phase === 'ask' || prompt.phase === 'saving' || prompt.phase === 'error'}
      {@const setting = prompt.setting}
      <p class="session-summary-ftp-prompt" data-testid="session-summary-ftp-prompt">
        Save {estimate.ftpWatts} W as your rowing FTP in intervals.icu?{setting.ftp !== null ? ` (now ${setting.ftp} W)` : ''}
        <button
          type="button"
          class="btn-session-retry"
          data-testid="session-summary-ftp-save"
          disabled={prompt.phase === 'saving'}
          onclick={() => saveFtp(setting)}>Save</button
        >
        <button
          type="button"
          class="btn-session-retry"
          data-testid="session-summary-ftp-dismiss"
          disabled={prompt.phase === 'saving'}
          onclick={() => (prompt = { phase: 'none' })}>Not now</button
        >
      </p>
      {#if prompt.phase === 'error'}
        <p class="session-summary-error" role="alert" data-testid="session-summary-ftp-error">
          Couldn't save your rowing FTP: {prompt.message}
        </p>
      {/if}
    {:else if prompt.phase === 'saved'}
      <p class="session-summary-saved" data-testid="session-summary-ftp-saved">
        Rowing FTP in intervals.icu set to {estimate.ftpWatts} W.
      </p>
    {/if}
  </div>
{/if}

<style>
  .session-summary-ftp {
    margin: 0.5rem 0;
  }
  .session-summary-ftp-method,
  .session-summary-ftp-prompt {
    margin: 0.25rem 0;
    font-size: 0.85rem;
    opacity: 0.85;
  }
</style>
