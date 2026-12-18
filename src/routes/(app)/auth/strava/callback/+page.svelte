<!--
  Strava OAuth callback (#417). Strava's consent page lands here with
  `?code=…&state=…&scope=…`; the exchange runs through the virtualrow-api
  Worker, then the athlete goes back to the Profile page and sees the link.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Either } from 'effect';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { runEither } from '$lib/entry/runEffect';
  import { sharedStravaAuth } from '$lib/ui/sharedStrava';

  let status: 'processing' | 'failed' | 'ok' = $state('processing');
  let message = $state<string | null>(null);

  onMount(async () => {
    const outcome = await runEither(sharedStravaAuth().handleCallback(new URLSearchParams(window.location.search)));
    if (Either.isLeft(outcome)) {
      status = 'failed';
      message = outcome.left.message;
      return;
    }
    status = 'ok';
    await goto(`${base}/profile/`, { replaceState: true });
  });
</script>

<section class="strava-callback" aria-live="polite" data-testid="strava-callback">
  {#if status === 'processing'}
    <p>Linking your Strava account…</p>
  {:else if status === 'failed'}
    <p role="alert">{message}</p>
    <a href={`${base}/profile/`}>Back to profile</a>
  {:else}
    <p>Linked. Redirecting…</p>
  {/if}
</section>

<style>
  .strava-callback {
    max-width: 48rem;
    margin: 4rem auto;
    padding: 2rem;
    text-align: center;
  }
</style>
