<!--
  Root layout: nothing but the outlet. The app shell lives in
  `(app)/+layout.svelte`.
-->
<script lang="ts">
  let { children } = $props();
</script>

{@render children()}
