<script lang="ts">
  // Form block: draws the referenced form definition. On the site the form posts to ctx.formAction(uuid) (works without
  // JavaScript) and carries the Turnstile widget when ctx.turnstileSiteKey is set; in the admin preview the button does nothing.
  import type { ThemeContext } from '../types.ts';
  let { form_uuid, ctx }: { form_uuid: string; ctx: ThemeContext } = $props();
  const form = $derived(ctx.forms[form_uuid]);
  const uid = $props.id();
  const text = $derived(ctx.locale.startsWith('es') ? { send: 'Enviar', sent: 'Gracias, recibimos tu mensaje.', error: 'No pudimos enviar el formulario. Revisa los datos e inténtalo de nuevo.' } : { send: 'Send', sent: 'Thank you, your message was sent.', error: 'The form could not be sent. Check the fields and try again.' });
  const label = (l: Record<string, string> | undefined, fallback: string) => l?.[ctx.locale] ?? l?.en ?? Object.values(l ?? {})[0] ?? fallback;
</script>

{#if form}
  {#if ctx.formResult === 'sent'}<p class="t-form-result" role="status">{text.sent}</p>{:else if ctx.formResult === 'error'}<p class="t-form-result t-form-error" role="alert">{text.error}</p>{/if}
  <form class="t-form" method="post" action={ctx.formAction ? ctx.formAction(form_uuid) : undefined} data-form={form_uuid} onsubmit={(e) => ctx.preview && e.preventDefault()}>
    {#each form.fields as f (f.name)}
      {@const id = `${uid}-${f.name}`}
      {#if f.type === 'checkbox'}
        <p><label><input type="checkbox" name={f.name} required={f.required} /> {label(f.label_json, f.name)}</label></p>
      {:else}
        <p>
          <label for={id}>{label(f.label_json, f.name)}{f.required ? ' *' : ''}</label>
          {#if f.type === 'textarea'}
            <textarea {id} name={f.name} rows="5" required={f.required}></textarea>
          {:else if f.type === 'select'}
            <select {id} name={f.name} required={f.required}>
              {#each f.options ?? [] as o (o.value)}<option value={o.value}>{label(o.label_json, o.value)}</option>{/each}
            </select>
          {:else}
            <input {id} type={f.type} name={f.name} required={f.required} />
          {/if}
        </p>
      {/if}
    {/each}
    {#if ctx.turnstileSiteKey}<div class="cf-turnstile" data-sitekey={ctx.turnstileSiteKey}></div>{/if}
    <p><button type="submit" class="t-button" data-style="primary">{text.send}</button></p>
  </form>
{/if}
