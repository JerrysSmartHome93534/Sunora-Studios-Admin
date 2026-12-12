<script lang="ts">
  import { m } from '#lib/i18n.ts';
  import Button from '../ui/Button.svelte';
</script>

<!-- Shown when any call got 401. Reloading sends the browser back through Cloudflare Access to sign in. -->
<div role="alert" class="flex flex-wrap items-center gap-3 bg-danger px-4 py-2 text-sm text-on-danger">
  <p class="flex-1"><strong>{m.session_ended()}</strong> {m.session_ended_hint()}</p>
  <Button variant="outline" size="sm" class="!text-strong" onclick={() => location.reload()}>{m.sign_in_again()}</Button>
</div>
