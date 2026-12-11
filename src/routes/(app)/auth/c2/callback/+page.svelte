<!--
  Concept2 Logbook OAuth callback (#999 Phase 4). The authorize redirect
  lands here with `?code=…&state=…`; this page completes the exchange
  through the virtualrow-api Worker and then routes the athlete back to
  the Profile page, where they see Connected status.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { getC2AuthService } from '$lib/adapters/c2AuthService';
  import { authService } from '$lib/adapters/authService';

  let status: 'processing' | 'ok' | 'failed' = $state('processing');
  let message = $state<string | null>(null);

  onMount(async () => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const errorParam = params.get('error');

    if (errorParam) {
      status = 'failed';
      message = `Concept2 declined the request: ${errorParam}`;
      return;
    }
    if (!code || !state) {
      status = 'failed';
      message = 'Missing authorization code.';
      return;
    }

    const service = getC2AuthService(() => authService.getAccessToken());
    const user = await service.handleCallback(code, state);
    if (!user) {
      status = 'failed';
      message = 'VirtualRow could not link your Concept2 Logbook. Please retry.';
      return;
    }
    status = 'ok';
    // Strip the query and send them back to the profile page.
    await goto(`${base}/profile/`, { replaceState: true });
  });
</script>

<section class="c2-callback" aria-live="polite">
  {#if status === 'processing'}
    <p>Linking your Concept2 Logbook…</p>
  {:else if status === 'failed'}
    <p role="alert">{message}</p>
    <a href={`${base}/profile/`}>Back to profile</a>
  {:else}
    <p>Linked. Redirecting…</p>
  {/if}
</section>

<style>
  .c2-callback {
    max-width: 48rem;
    margin: 4rem auto;
    padding: 2rem;
    text-align: center;
  }
</style>
