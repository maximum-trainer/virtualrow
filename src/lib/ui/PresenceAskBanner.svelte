<!--
  PresenceAskBanner (#1523 UX-15 FR5). The first time a signed-in rower starts
  a row without ever having chosen "Row with others", ask once: "Show me to
  other rowers on my route?" Yes turns it on; Not now records off, so the
  question is never asked again. Same look as CrashReportedBanner (no new
  visual style).
-->
<script lang="ts">
  import type { PresenceOptInStore } from '../adapters/presenceOptInStore';

  interface Props {
    store: Pick<PresenceOptInStore, 'hasChosen' | 'setEnabled'>;
    /** Signed in and on a row: the only time the question makes sense. */
    rowingSignedIn: boolean;
  }

  let { store, rowingSignedIn }: Props = $props();

  let answered = $state(false);
  // svelte-ignore state_referenced_locally
  const askedBefore = store.hasChosen();
  const visible = $derived(rowingSignedIn && !askedBefore && !answered);

  function answer(on: boolean): void {
    store.setEnabled(on);
    answered = true;
  }
</script>

{#if visible}
  <div
    role="status"
    aria-live="polite"
    class="crash-reported-banner presence-ask-banner"
    data-testid="presence-ask-banner"
    style="position:fixed;top:12px;right:12px;z-index:1500;max-width:calc(100vw - 24px);display:flex;align-items:center;gap:12px;padding:8px 12px;background:rgba(26, 26, 46, 0.95);color:#e0e0e0;border:1px solid rgba(224, 224, 224, 0.2);border-radius:6px;font-size:13px;line-height:18px;box-shadow:0 2px 10px rgba(0, 0, 0, 0.3);pointer-events:auto;"
  >
    <span>Show me to other rowers on my route?</span>
    <button
      type="button"
      data-testid="presence-ask-yes"
      onclick={() => answer(true)}
      style="background:none;border:none;padding:0;color:#8bbcff;cursor:pointer;text-decoration:underline;font:inherit;"
    >
      Yes
    </button>
    <button
      type="button"
      data-testid="presence-ask-not-now"
      onclick={() => answer(false)}
      style="background:none;border:none;padding:0;color:#a0a0a0;cursor:pointer;text-decoration:underline;font:inherit;"
    >
      Not now
    </button>
  </div>
{/if}
