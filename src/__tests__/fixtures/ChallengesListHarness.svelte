<!--
  Test harness (#415 Phase 2): installs a stub services bundle via the
  Svelte services context and renders ChallengesList, so a unit test drives
  the view through real context resolution. Lives under src/__tests__
  (coverage-excluded).
-->
<script lang="ts">
  import { setServices } from '../../lib/ui/servicesContext';
  import type { Services } from '../../lib/ports';
  import type { Challenge } from '../../lib/adapters/challengesService';
  import ChallengesList from '../../lib/ui/ChallengesList.svelte';

  import type { ChallengeResult } from '../../lib/adapters/challengesService';

  const props: {
    overrides: Partial<Services>;
    onRowChallenge?: (challenge: Challenge) => void;
    onRaceResult?: (challenge: Challenge, result: ChallengeResult) => void;
    /** #1654 — render a weekly-challenge marker for each tab. */
    withLead?: boolean;
  } = $props();

  // svelte-ignore state_referenced_locally
  setServices(props.overrides);
</script>

{#if props.withLead}
  <ChallengesList onRowChallenge={props.onRowChallenge} onRaceResult={props.onRaceResult}>
    {#snippet lead(view: string)}
      <p data-testid="weekly-lead">weekly:{view}</p>
    {/snippet}
  </ChallengesList>
{:else}
  <ChallengesList
    onRowChallenge={props.onRowChallenge}
    onRaceResult={props.onRaceResult}
  />
{/if}
