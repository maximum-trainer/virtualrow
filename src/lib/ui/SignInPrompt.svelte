<!--
  SignInPrompt (#1515, UX-07 FR1). A signed-out page's own sign-in: what the
  feature is in two or three lines, then the header's "Sign in with
  intervals.icu" (same words, same action; it returns to this page, FR2), in
  the standard page card.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    /** Two or three lines on what the feature is. */
    lines: readonly string[];
    testid: string;
    /** The header's sign-in (`auth.login()`), which comes back to this page. */
    onSignIn: () => void;
    /** Anything above the button (an invited race's line, FR3). */
    children?: Snippet | undefined;
    /** Anything after the button (the practice race offer, FR4). */
    after?: Snippet | undefined;
  }

  let { title, lines, testid, onSignIn, children, after }: Props = $props();
</script>

<section class="page-card" data-testid={testid}>
  <h2 class="page-card__title">{title}</h2>
  {#each lines as line (line)}<p class="page-card__hint">{line}</p>{/each}
  {@render children?.()}
  <p>
    <button type="button" class="btn btn-primary" onclick={onSignIn} aria-label="Sign in with intervals.icu" data-testid="{testid}-button">
      <span aria-hidden="true">🔑</span> Sign in with intervals.icu
    </button>
  </p>
  {@render after?.()}
</section>
