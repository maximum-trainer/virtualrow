<!--
  Root layout: nothing but the outlet. The app shell lives in
  `(app)/+layout.svelte`; the marketing site's frame in `(site)/` (#1258).
-->
<script lang="ts">
  let { children } = $props();
</script>

{@render children()}
