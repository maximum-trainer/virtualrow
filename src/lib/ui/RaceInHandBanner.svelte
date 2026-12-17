<!--
  #1510 UX-02 — the race the rower is entered in, on the Row home screen:
  format, distance and course, where the start stands, and the way back to
  the lobby. Gone once the race is over for this crew (FR5).
-->
<script lang="ts">
  import { raceInHand, type RaceInHandInput } from './raceInHand';

  type BannerStore = Omit<RaceInHandInput, 'onWater'> & { tick(): void };

  interface Props {
    store: BannerStore;
    lobbyHref: string;
    onWater?: boolean;
  }

  let { store, lobbyHref, onWater = false }: Props = $props();

  const banner = $derived(
    raceInHand({
      race: store.race,
      state: store.state,
      entered: store.entered,
      myCrewDone: store.myCrewDone,
      started: store.started,
      countdownSeconds: store.countdownSeconds,
      onWater,
    }),
  );

  // The countdown runs on the room's clock.
  $effect(() => {
    if (!banner) return;
    const timer = setInterval(() => store.tick(), 500);
    return () => clearInterval(timer);
  });
</script>

{#if banner}
  <div class="rownative-handoff-banner race-in-hand" role="status" data-testid="race-in-hand">
    <strong>{banner.title}</strong>
    <span data-testid="race-in-hand-status">{banner.status}</span>
    {#if banner.hint}<span data-testid="race-in-hand-hint">{banner.hint}</span>{/if}
    <a class="rownative-handoff-dismiss" href={lobbyHref} data-testid="race-in-hand-lobby">Race lobby</a>
  </div>
{/if}
