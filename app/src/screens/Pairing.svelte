<script lang="ts">
  import { tick } from 'svelte';
  import PairingCard from '../components/PairingCard.svelte';
  import { errorText } from '../lib/errors';
  import { back } from '../stores/nav';
  import { MAX_QUESTION, pairing, type Turn } from '../stores/pairing';
  import { offline } from '../stores/wines';

  // Everything from the server (answer, labels, reasons, names, follow-ups) is rendered as plain text only.

  const QUESTIONS = ['Mitä grilliruoalle?', 'Mikä pitäisi juoda pian?', 'Kevyt viini alkuillaksi', 'Jotain juhlavaa lauantaille'];
  /** "Yritä uudelleen" only where trying again can help; the limits are final. */
  const RETRYABLE: ReadonlySet<Turn['error']> = new Set(['chat_cut', 'chat_failed']);

  const chat = pairing.chat;
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  const blocked = $derived($offline || !online);

  let draft = $state('');
  let field = $state<HTMLTextAreaElement>();
  let heading = $state<HTMLHeadingElement>();

  const turns = $derived($chat.turns);
  const last = $derived(turns.at(-1));
  const followUps = $derived(last && !last.busy && !last.error && !blocked ? last.followUps : []);
  const canSend = $derived(draft.trim() !== '' && !$chat.busy && !blocked);
  const placeholder = $derived(blocked ? errorText('chat_offline') : turns.length === 0 ? 'Mitä on ruokana?' : 'Kysy lisää');

  function ask(text: string): void {
    if (blocked || $chat.busy) return;
    void pairing.send(text);
  }

  function submit(): void {
    if (!canSend) return;
    const text = draft;
    draft = '';
    ask(text);
  }

  function onkeydown(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    submit();
  }

  async function startOver(): Promise<void> {
    pairing.reset();
    draft = '';
    await tick();
    heading?.focus(); // the button that had focus is gone
  }

  // The field grows with its text from one line to four (its max-height), then scrolls.
  $effect(() => {
    void draft;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  });
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />

<div class="chat">
  <div class="bar">
    <button class="glass back" onclick={back}>
      <svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2 2 8l6 6"></path></svg>Tänään
    </button>
    {#if turns.length > 0}
      <button class="glass new" aria-label="Uusi keskustelu" onclick={() => void startOver()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6"></path><path d="m18.5 3.5 2 2L12 14l-3 1 1-3z"></path></svg>
      </button>
    {/if}
  </div>

  <div class="body">
    {#if turns.length === 0}
      <h1 bind:this={heading} tabindex="-1">Mitä avataan tänään?</h1>
      <p class="help">Kerro, mitä on ruokana tai millainen ilta on tulossa. Ehdotan pulloja omasta kellaristanne.</p>
      {#each QUESTIONS as q (q)}
        <button class="idea" disabled={blocked} onclick={() => ask(q)}>
          {q}<svg class="go" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1 6 6-6 6"></path></svg>
        </button>
      {/each}
    {:else}
      {#each turns as turn (turn.id)}
        <div class="me">{turn.question}</div>
        {#if turn.status}
          <div class="status">
            <span class="ico" aria-hidden="true">
              {#if turn.status.done}
                <svg class="chk" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"></path></svg>
              {:else if turn.busy}
                <span class="dot"></span>
              {/if}
            </span>
            <span class="lab"><span class="lt">{turn.status.text}</span>{#if turn.status.more}<span class="mo">{turn.status.more}</span>{/if}</span>
          </div>
        {/if}
        {#if turn.text}<p class="text">{turn.text}</p>{/if}
        {#if turn.cards && turn.cards.length > 0}
          <div class="cards">
            {#each turn.cards as card, i (i)}<PairingCard {card} />{/each}
          </div>
        {/if}
        {#if turn.error}
          <div class="err">
            <span>{errorText(turn.error)}</span>
            {#if turn === last && RETRYABLE.has(turn.error)}
              <button class="retry" disabled={blocked} onclick={() => void pairing.retry()}>Yritä uudelleen</button>
            {/if}
          </div>
        {/if}
      {/each}
    {/if}
  </div>

  {#if followUps.length > 0}
    <div class="chips">
      {#each followUps as f, i (i)}<button class="glass chip" onclick={() => ask(f)}>{f}</button>{/each}
    </div>
  {/if}

  <div class="glass composer">
    <textarea
      bind:this={field}
      bind:value={draft}
      rows="1"
      aria-label="Viesti"
      maxlength={MAX_QUESTION}
      enterkeyhint="send"
      {placeholder}
      disabled={blocked}
      {onkeydown}></textarea>
    <button class="send" aria-label="Lähetä" disabled={!canSend} onclick={submit}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"></path></svg>
    </button>
  </div>
</div>

<style>
  .chat {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    padding: 0 var(--safe-right) 0 var(--safe-left);
  }
  .bar {
    flex: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
    height: 2.75rem;
    margin: calc(0.75rem + var(--safe-top)) 1rem 0;
  }
  .back {
    height: 2.75rem;
    padding: 0 1rem 0 0.75rem;
    border-radius: var(--r-pill);
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--fg);
  }
  .new {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--fg);
  }

  /* The conversation scrolls under a soft bottom edge; nothing in it shrinks. */
  .body {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 0.75rem 1rem 1.25rem;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y pinch-zoom;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
    mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
  }
  .body::-webkit-scrollbar { display: none; }
  .body > * { flex-shrink: 0; }

  h1 {
    margin: 0.5rem 0.25rem 0;
    font-size: 2.125rem;
    line-height: 1.1;
    font-weight: 700;
    letter-spacing: -0.02em;
    outline: none;
  }
  .help { margin: 0 0.25rem 0.625rem; font-size: 1rem; line-height: 1.4; color: var(--fg2); }
  .idea {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    width: 100%;
    min-height: 3.25rem;
    padding: 0 0.875rem 0 1rem;
    border: 0;
    border-radius: 1.125rem;
    background: var(--card);
    color: var(--fg);
    font-size: 1rem;
    font-weight: 500;
    text-align: left;
  }
  .go { flex-shrink: 0; color: var(--fg3); }

  .me {
    align-self: flex-end;
    max-width: 82%;
    padding: 0.625rem 0.875rem;
    border-radius: 1.25rem 1.25rem 0.375rem 1.25rem;
    background: var(--on-bg);
    color: var(--on-fg);
    font-size: 1rem;
    line-height: 1.35;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  /* Information only: not a control. */
  .status {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    height: 1.375rem;
    font-size: 0.84375rem;
    color: var(--fg2);
  }
  .ico { width: 1rem; height: 1rem; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
  .dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--fg); }
  .chk { width: 1rem; height: 1rem; color: var(--ok); }
  .lab { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 0.375rem; white-space: nowrap; }
  .lt { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .mo { flex-shrink: 0; }
  .text { margin: 0; padding: 0 0.125rem; font-size: 1rem; line-height: 1.45; overflow-wrap: anywhere; }
  .cards { display: flex; flex-direction: column; gap: 0.5rem; }
  .err {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1rem;
    border-radius: 1.25rem;
    background: var(--card);
    font-size: 0.9375rem;
    line-height: 1.4;
  }
  .retry {
    align-self: flex-start;
    height: 2.75rem;
    padding: 0 1.125rem;
    border: 0;
    border-radius: var(--r-pill);
    background: var(--on-bg);
    color: var(--on-fg);
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .retry:disabled { opacity: 0.35; }

  /* Follow-up suggestions: one row that swipes sideways under a soft right edge. */
  .chips {
    flex: none;
    display: flex;
    gap: 0.5rem;
    margin-bottom: 0.375rem;
    padding: 0.25rem 2rem 0.375rem 1rem;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 2rem), transparent);
    mask-image: linear-gradient(90deg, #000 calc(100% - 2rem), transparent);
  }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    flex-shrink: 0;
    height: 2.75rem;
    max-width: 17.5rem;
    padding: 0 0.875rem;
    border-radius: var(--r-pill);
    color: var(--fg);
    font-size: 0.875rem;
    font-weight: 500;
    line-height: 2.75rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A smaller shadow than other glass: the row clips anything beyond its padding. */
  @media not (prefers-contrast: more) {
    .chip { box-shadow: inset 0 -0.0625rem 0.0625rem var(--g-inner-lo), 0 0.0625rem 0.1875rem rgba(0, 0, 0, 0.1); }
  }

  .composer {
    flex: none;
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
    min-height: 3.5rem;
    margin: 0 1rem calc(1.625rem + var(--safe-bottom));
    padding: 0.375rem 0.375rem 0.375rem 1.125rem;
    border-radius: 1.75rem;
  }
  /* One line (2.75rem with its padding) growing to four (6.5rem); the height is set from the content. */
  textarea {
    flex: 1;
    min-width: 0;
    height: 2.75rem;
    max-height: 6.5rem;
    padding: 0.75rem 0;
    border: 0;
    background: none;
    outline: none;
    resize: none;
    overflow-y: auto;
    font: inherit;
    font-size: 1rem;
    line-height: 1.25rem;
    color: var(--fg);
  }
  textarea::placeholder { color: var(--fg3); opacity: 1; }
  textarea:disabled::placeholder { color: var(--fg2); }
  .send {
    flex-shrink: 0;
    width: 2.75rem;
    height: 2.75rem;
    border: 0;
    border-radius: 50%;
    background: var(--on-bg);
    color: var(--on-fg);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .send:disabled { opacity: 0.3; }
</style>
