<script module lang="ts">
  /** Whether the list keeps following new content: its end is at most `threshold` px below the view. */
  export function shouldFollow(scrollTop: number, scrollHeight: number, clientHeight: number, threshold: number): boolean {
    return scrollHeight - clientHeight - scrollTop <= threshold;
  }
</script>

<script lang="ts">
  import { cubicBezier } from 'motion';
  import { onMount, tick } from 'svelte';
  import { watchKeyboard } from '../lib/keyboard';
  import { SvelteSet } from 'svelte/reactivity';
  import type { TransitionConfig } from 'svelte/transition';
  import PairingCard from '../components/PairingCard.svelte';
  import { errorText } from '../lib/errors';
  import { wantsFocus } from '../lib/askOpen';
  import { QUESTIONS } from '../lib/pairingWords';
  import { prefersReducedMotion } from '../lib/gestures';
  import { chatPhoto } from '../lib/image';
  import { fade } from '../lib/transitions';
  import { back } from '../stores/nav';
  import { MAX_QUESTION, pairing, type Turn } from '../stores/pairing';
  import { offline } from '../stores/wines';

  // Everything from the server (answer, labels, reasons, names, follow-ups) is rendered as plain text only.

  /** "Yritä uudelleen" only where trying again can help; the limits are final. */
  const RETRYABLE: ReadonlySet<Turn['error']> = new Set(['chat_cut', 'chat_failed']);

  const chat = pairing.chat;
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  const blocked = $derived($offline || !online);

  let draft = $state('');
  let field = $state<HTMLTextAreaElement>();
  let heading = $state<HTMLHeadingElement>();
  let list = $state<HTMLDivElement>();

  const turns = $derived($chat.turns);
  const last = $derived(turns.at(-1));
  const followUps = $derived(last && !last.busy && !last.error && !blocked ? last.followUps : []);
  // The photo for the next message, prepared (small JPEG) as soon as it is chosen, so sending is instant. Its
  // preview URL is the screen's own: let go of when the photo is removed, replaced or sent, and on close.
  let photo = $state<Blob | null>(null);
  let previewUrl = $state<string | null>(null);
  let photoError = $state(false);
  /** A chosen photo is being prepared: its place is shown at once, and nothing is sent until it is ready. */
  let preparing = $state(false);
  /** The four-photo line above the row: shown when a fifth photo is tried, gone with the next step in the field. */
  let fullShown = $state(false);
  let picker = $state<HTMLInputElement>();
  /** Counts choices, so a photo still being prepared when another is chosen (or the chat starts over) is dropped. */
  let choice = 0;
  const photosFull = $derived($chat.photosLeft <= 0);
  $effect(() => {
    if (!photo) {
      previewUrl = null;
      return;
    }
    const url = URL.createObjectURL(photo);
    previewUrl = url;
    return () => URL.revokeObjectURL(url);
  });

  const canSend = $derived((draft.trim() !== '' || photo !== null) && !preparing && !$chat.busy && !blocked);
  const placeholder = $derived(
    blocked ? errorText('chat_offline') : photo ? 'Kysymys kuvasta (ei pakollinen)' : turns.length === 0 ? 'Mitä on ruokana?' : 'Kysy lisää',
  );

  function ask(text: string, withPhoto: Blob | null = null): void {
    if (blocked || $chat.busy) return;
    void (withPhoto ? pairing.send(text, withPhoto) : pairing.send(text));
    void tick().then(toEnd); // sending always goes to the end, wherever the member had scrolled
  }

  /** Says `text` once through the polite region, even when it is the same as the last thing said. */
  async function announce(text: string): Promise<void> {
    spoken = '';
    await tick();
    spoken = text;
  }

  /**
   * Shows why no more photos fit, and says it: the line appears with its text already in it, which many
   * screen readers do not read, so it goes through the polite region (again on every tap).
   */
  function showFull(): void {
    fullShown = true;
    void announce(errorText('chat_photos_full'));
  }

  function choosePhoto(): void {
    if (photosFull) {
      showFull();
      return;
    }
    picker?.click();
  }

  async function photoChosen(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = ''; // the same photo can be chosen again
    if (!file) return;
    const mine = ++choice;
    preparing = true;
    try {
      const prepared = await chatPhoto(file);
      if (mine !== choice) return;
      photo = prepared;
      photoError = false;
      preparing = false;
      void announce('Kuva lisätty');
    } catch {
      if (mine !== choice) return;
      photoError = true; // a photo attached earlier stays
      preparing = false;
    }
  }

  function removePhoto(): void {
    choice++; // a photo still being prepared is dropped too
    preparing = false;
    photo = null;
    photoError = false;
    field?.focus();
    void announce('Kuva poistettu');
  }

  function retry(): void {
    void pairing.retry();
    void tick().then(toEnd); // like a send
  }

  function submit(): void {
    if (!canSend) return;
    if (photo && photosFull) {
      showFull(); // the photo stays, so it is not lost
      return;
    }
    const text = draft;
    const withPhoto = photo;
    draft = '';
    photo = null;
    photoError = false;
    fullShown = false;
    ask(text, withPhoto);
  }

  function onkeydown(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    submit();
  }

  async function startOver(): Promise<void> {
    pairing.reset();
    draft = '';
    photo = null;
    photoError = false;
    preparing = false;
    fullShown = false;
    choice++;
    await tick();
    heading?.focus(); // the button that had focus is gone
  }

  // Motion (spec "The wait and the answer"): entrances on the ease-out curve, transform and opacity only;
  // with reduced motion everything still fades but nothing moves.
  const easeOut = cubicBezier(0.23, 1, 0.32, 1);
  /** How long the bubble has before the wait (status line and placeholders) fades in under it. */
  const AFTER_BUBBLE = 250;
  /** Placeholders for this many cards are shown while the answer is on its way. */
  const PLACEHOLDERS = 3;

  // The chat layer is created each time the chat opens, with the conversation still there: what was already
  // on screen does not enter again. Entrances count from the first update after the screen has rendered.
  let opened = false;
  onMount(() => void tick().then(() => (opened = true)));
  // Opened from the Tänään field: the focus (and the keyboard it raised inside the tap) moves into the composer.
  onMount(() => {
    if (wantsFocus()) takeFocus();
  });

  // With the keyboard up, the field sits close above it instead of keeping its resting gap and the space
  // for the home indicator. The visible area says so only once the keyboard has risen, so on a touch screen
  // a tap on the field counts at once: the layout is already tight while the keyboard slides in.
  let covered = $state(false);
  let typing = $state(false);
  const touch = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const keyboard = $derived(covered || typing);
  onMount(() => watchKeyboard((up, visible) => {
    covered = up;
    visibleTop = visible.top;
    visibleHeight = visible.height;
  }));

  // iOS lays the page out behind the keyboard and scrolls it to show a tapped field. Under the chat that scrolls
  // Tänään: a strip of it shows above the keyboard, and it jumps back when the chat closes. A field that takes the
  // focus over while the keyboard is already rising (opened from Tänään) it does not show at all. So the chat takes
  // the focus itself, without any scrolling, and until it is lost fills only what the keyboard leaves visible. A
  // field focused any other way is left to the browser: it reports its own move late, and both at once would throw
  // the field about.
  let ownFocus = $state(false);
  function takeFocus(): void {
    field?.focus({ preventScroll: true });
    ownFocus = true;
  }
  /** A tap on the field, before the browser focuses it. Once it has the focus, a tap places the cursor as usual. */
  function tapped(e: MouseEvent): void {
    if (!touch() || document.activeElement === field) return;
    e.preventDefault();
    takeFocus();
  }
  let visibleTop = $state(0);
  let visibleHeight = $state(0);
  const fit = $derived(ownFocus && covered);
  // The field glides to its new place from where it is seen, also in the middle of the flood from Tänään.
  let composer = $state<HTMLDivElement>();
  let seenAt = 0;
  const place = () => [fit, fit && visibleTop, fit && visibleHeight];
  $effect.pre(() => {
    place();
    if (composer) seenAt = composer.getBoundingClientRect().top;
  });
  let placed = false;
  $effect(() => {
    place();
    if (!placed || !composer) {
      placed = true; // the first run is the screen opening, not a change
      return;
    }
    composer.getAnimations?.().forEach((a) => a.cancel());
    const by = Math.round(seenAt - composer.getBoundingClientRect().top);
    if (by === 0 || prefersReducedMotion()) return;
    composer.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
  });
  type Direction = { direction?: 'in' | 'out' | 'both' };
  const NONE: TransitionConfig = { duration: 0 };
  const alreadyThere = (dir?: Direction) => dir?.direction === 'in' && !opened;

  type Drift = { y?: string; scale?: number; duration?: number; delay?: number };
  /** Fades while moving from `y` below (or above, when negative) and growing from `scale`. */
  function drift(_node: Element, { y = '0rem', scale = 1, duration = 200, delay = 0 }: Drift = {}, dir?: Direction): TransitionConfig {
    if (alreadyThere(dir)) return NONE;
    const still = prefersReducedMotion();
    return {
      duration, delay, easing: easeOut,
      css: (t, u) => (still ? `opacity: ${t}` : `opacity: ${t}; transform: translateY(calc(${y} * ${u})) scale(${scale + (1 - scale) * t})`),
    };
  }
  /** The app's plain fade, optionally after a delay. */
  function fadeAfter(node: Element, { duration = 150, delay = 0 }: { duration?: number; delay?: number } = {}, dir?: Direction): TransitionConfig {
    if (alreadyThere(dir)) return NONE;
    return { ...fade(node, { duration }), delay };
  }
  /** The first words wait for the text placeholder's 150 ms fade, then show (linear, opacity only). */
  function reveal(_node: Element, _p: unknown = {}, dir?: Direction): TransitionConfig {
    if (alreadyThere(dir) || prefersReducedMotion()) return NONE;
    return { delay: 150, duration: 150, css: (t) => `opacity: ${t}` };
  }
  /**
   * Placeholders a failed wait leaves behind: they step out of the flow where they are and fade there, so the
   * error box takes their place at once under the status line and nothing moves. Otherwise a plain fade in place.
   */
  function fadeAside(node: Element, { aside = false }: { aside?: boolean } = {}): TransitionConfig {
    if (aside && node instanceof HTMLElement) {
      // Measured now, placed once every block leaving in this update has been measured: the text slot stepping
      // out first must not move the cards before they are measured. Still before the next paint.
      const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = node;
      queueMicrotask(() => {
        if (!node.inert) return; // taken back (a quick retry) before it was placed
        Object.assign(node.style, {
          position: 'absolute', margin: '0',
          top: `${offsetTop}px`, left: `${offsetLeft}px`, width: `${offsetWidth}px`, height: `${offsetHeight}px`,
        });
      });
    }
    return fade(node, { duration: 150 });
  }
  const ASIDE = ['position', 'margin', 'top', 'left', 'width', 'height'];
  /** A block taken back while it fades aside (a quick retry) returns to the flow. Nothing to animate. */
  function backInFlow(node: Element): TransitionConfig {
    if (node instanceof HTMLElement) for (const p of ASIDE) node.style.removeProperty(p);
    return NONE;
  }
  /** The status text that is being replaced rises out; screen readers stop hearing it at once. */
  function statusOut(node: Element): TransitionConfig {
    node.setAttribute('aria-hidden', 'true');
    return drift(node, { y: '-0.25rem', duration: 150 });
  }

  const statusKey = (t: Turn) => (t.status ? `${t.status.text}\n${t.status.more}` : '');
  /** Card slots: one per placeholder, or per card if (against the server's limit) more arrived. */
  const slots = (t: Turn) => Array.from({ length: Math.max(PLACEHOLDERS, t.cards?.length ?? 0) }, (_, i) => i);
  /** Card placeholders fade 70 ms apart, with their cards; after "Uusi keskustelu" they go at once. */
  const placeholderOut = (i: number) => (turns.length === 0 ? { duration: 0 } : { delay: i * 70 });
  /** The answer is on its way and no proposals have come yet. */
  const waiting = (t: Turn) => t.busy && t.cards === null;

  // A turn that was written while on screen keeps the text placeholder's height after it is done, so a short
  // answer does not pull its cards up once they have landed.
  const held = new SvelteSet<number>();
  $effect(() => {
    if (last?.busy) held.add(last.id);
  });

  // While an answer is being written the list follows the newest content, unless the member has scrolled up
  // more than 2rem. Where the view was is measured before each update, so a block arriving at once still counts.
  let follow = true;
  const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  function toEnd(): void {
    if (list) list.scrollTop = list.scrollHeight;
  }
  $effect.pre(() => {
    void $chat;
    place(); // the keyboard takes room from the list: what was at its end stays in view
    if (list) follow = shouldFollow(list.scrollTop, list.scrollHeight, list.clientHeight, 2 * remPx());
  });
  $effect(() => {
    place();
    if ($chat.turns.length > 0 && follow) toEnd(); // runs after every update: reading $chat subscribes to all of it
  });

  // The answer grows silently; when the turn ends, the whole of it (and an error, if one stopped it) is read
  // once through a hidden polite region. A turn that was already done when the screen opened is not read.
  let spoken = $state('');
  let awaited: number | null = null;
  $effect(() => {
    const t = last;
    if (!t) {
      awaited = null;
      spoken = '';
    } else if (t.busy) {
      awaited = t.id;
      spoken = '';
    } else if (awaited === t.id) {
      awaited = null;
      spoken = [t.text, t.error ? errorText(t.error) : ''].filter(Boolean).join(' ');
    }
  });

  // The field grows with its text from one line to four (its max-height), then scrolls.
  $effect(() => {
    void draft;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  });
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />

<div class="chat" class:keyboard style:top={fit ? `${visibleTop}px` : null} style:height={fit ? `${visibleHeight}px` : null}>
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

  <div class="body" bind:this={list}>
    {#if turns.length === 0}
      <h1 bind:this={heading} tabindex="-1" data-ask-rise>Mitä avataan tänään?</h1>
      <p class="help" data-ask-rise>Kerro, mitä on ruokana tai millainen ilta on tulossa. Ehdotan pulloja omasta kellaristanne.</p>
      {#each QUESTIONS as q (q)}
        <button class="idea" data-ask-rise disabled={blocked} onclick={() => ask(q)}>
          {q}<svg class="go" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1 6 6-6 6"></path></svg>
        </button>
      {/each}
    {:else}
      {#each turns as turn (turn.id)}
        <!-- A photo that loads once the list has followed to the end would push the end out of view. -->
        <div class="me" class:shot={!!turn.photo} in:drift|global={{ y: '0.75rem', scale: 0.96 }}>{#if turn.photo}<img class="pic" src={turn.photo.url} alt="Lähettämäsi kuva" onload={() => follow && toEnd()} />{#if turn.question}<p class="q">{turn.question}</p>{/if}{:else}{turn.question}{/if}</div>
        {#if turn.status || turn.busy}
          <div class="status" role="status" in:fadeAfter|global={{ duration: 200, delay: AFTER_BUBBLE }}>
            <span class="ico" aria-hidden="true">
              {#if turn.status?.done}
                <svg class="chk" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" in:drift={{ scale: 0.8 }}><path d="m3.5 8.5 3 3 6-7"></path></svg>
              {:else if turn.busy}
                <span class="dw" out:fadeAfter><span class="dot"></span></span>
              {/if}
            </span>
            <span class="labels">
              {#key statusKey(turn)}
                <span class="lab" in:drift={{ y: '0.25rem' }} out:statusOut>
                  {#if turn.status}<span class="lt">{turn.status.text}</span>{#if turn.status.more}<span class="mo">{turn.status.more}</span>{/if}{/if}
                </span>
              {/key}
            </span>
          </div>
        {/if}
        {#if turn.text || turn.busy}
          <div class="slot" class:hold={turn.busy || held.has(turn.id)} in:backInFlow out:fadeAside={{ aside: !!turn.error }}>
            {#if turn.busy && !turn.text}
              <div class="ph-text" aria-hidden="true" in:fadeAfter|global={{ duration: 200, delay: AFTER_BUBBLE }} out:fadeAfter>
                <span class="sh ph-line"></span><span class="sh ph-line"></span><span class="sh ph-line"></span>
              </div>
            {/if}
            {#if turn.text}<p class="text" in:reveal>{turn.text}</p>{/if}
          </div>
        {/if}
        <!-- Each card lands in its placeholder's place; placeholders no card needs fade, then their space closes. -->
        {#if waiting(turn) || (turn.cards && turn.cards.length > 0)}
          <div class="cards" in:backInFlow out:fadeAside={{ aside: !!turn.error }}>
            {#each slots(turn) as i (i)}
              {#if turn.cards?.[i] || waiting(turn)}
                <div class="cell">
                  {#if turn.cards?.[i]}
                    <div class="land" in:drift={{ y: '0.5rem', scale: 0.98, duration: 250, delay: 50 + i * 70 }}><PairingCard card={turn.cards[i]} /></div>
                  {/if}
                  {#if waiting(turn)}
                    <div
                      class="ph-card"
                      aria-hidden="true"
                      in:fadeAfter|global={{ duration: 200, delay: AFTER_BUBBLE }}
                      out:fadeAfter|global={placeholderOut(i)}>
                      <span class="sh pt"></span>
                      <span class="pls"><span class="sh p1"></span><span class="sh p2"></span><span class="sh p3"></span><span class="sh p4"></span></span>
                    </div>
                  {/if}
                </div>
              {/if}
            {/each}
          </div>
        {/if}
        {#if turn.error}
          <div class="err" in:fadeAfter={{ duration: 200 }}>
            <span>{errorText(turn.error)}</span>
            {#if turn === last && RETRYABLE.has(turn.error)}
              <button class="retry" disabled={blocked} onclick={retry}>Yritä uudelleen</button>
            {:else if turn === last && turn.error === 'chat_too_long'}
              <button class="retry" onclick={() => void startOver()}>Aloita uusi keskustelu</button>
            {/if}
          </div>
        {/if}
      {/each}
    {/if}
  </div>

  {#if followUps.length > 0}
    <div class="chips">
      {#each followUps as f, i (i)}<button class="glass chip" onclick={() => ask(f)} in:drift|global={{ y: '0.375rem', delay: i * 40 }}>{f}</button>{/each}
    </div>
  {/if}

  <div class="glass composer" data-ask-composer bind:this={composer}>
    {#if preparing || photo}
      <div class="attached" in:drift={{ y: '0.375rem' }}>
        {#if previewUrl && !preparing}<img src={previewUrl} alt="Lisätty kuva" />{:else}<span class="sh" aria-hidden="true"></span>{/if}
        <button class="drop" aria-label="Poista kuva" onclick={removePhoto}>
          <span class="x" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m2 2 6 6M8 2 2 8"></path></svg></span>
        </button>
      </div>
    {/if}
    {#if photoError}<p class="photo-error" role="alert">{errorText('chat_photo')}</p>{/if}
    {#if fullShown}<p class="photo-error photo-full">{errorText('chat_photos_full')}</p>{/if}
    <div class="row">
      <input bind:this={picker} class="pick" type="file" accept="image/*" hidden onchange={photoChosen} />
      <button class="photo" aria-label="Lisää kuva" aria-disabled={photosFull ? 'true' : undefined} disabled={blocked} onclick={choosePhoto}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3.5"></rect><circle cx="9" cy="9.75" r="1.75"></circle><path d="m20.5 15.5-4.25-4.25L7.5 20"></path></svg>
      </button>
      <textarea
        bind:this={field}
        bind:value={draft}
        rows="1"
        aria-label="Viesti"
        maxlength={MAX_QUESTION}
        enterkeyhint="send"
        {placeholder}
        disabled={blocked}
        onfocus={() => (typing = touch())}
        onmousedown={tapped}
        onblur={() => { typing = false; ownFocus = false; }}
        oninput={() => (fullShown = false)}
        {onkeydown}></textarea>
      <button class="send" aria-label="Lähetä" disabled={!canSend} onclick={submit}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"></path></svg>
      </button>
    </div>
  </div>

  <div class="sr" aria-live="polite">{spoken}</div>
</div>

<style>
  .chat {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    padding: 0 var(--safe-right) 0 var(--safe-left);
    /* placeholder grey, and the lighter band that sweeps over it (together they reach the mockup's --sk2) */
    --sk: rgba(120, 120, 128, 0.14);
    --sk-hi: rgba(120, 120, 128, 0.14);
  }
  @media (prefers-color-scheme: dark) {
    .chat {
      --sk: rgba(120, 120, 128, 0.26);
      --sk-hi: rgba(120, 120, 128, 0.24);
    }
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

  /* The conversation scrolls under a soft bottom edge; nothing in it shrinks. It is the positioning parent of
     placeholders that step out of the flow (fadeAside). */
  .body {
    position: relative;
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
    font-family: var(--font-display);
    font-size: 2.125rem;
    line-height: 1.15;
    font-weight: 400;
    letter-spacing: 0;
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

  /* It rises from the send button's corner. */
  .me {
    transform-origin: 100% 100%;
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
  /* With a photo the bubble is as wide as the photo (the question wraps under it, never narrower than 9rem). */
  .me.shot { width: min-content; padding: 0.25rem; }
  /* The minimum gives cover something to crop: a very narrow or very wide photo is not drawn as a sliver. */
  .pic { display: block; min-width: 6rem; min-height: 6rem; max-width: 13rem; max-height: 16rem; margin: 0 auto; object-fit: cover; border-radius: 0.875rem; }
  /* A photo sent alone ends at the bubble's tail corner: concentric with it (0.375rem less the 0.25rem frame). */
  .pic:last-child { border-bottom-right-radius: 0.125rem; }
  .q { min-width: 9rem; margin: 0; padding: 0.375rem 0.625rem; }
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
  /* The dot and the tick share the icon slot; the old and the new text share the label line while they cross. */
  .ico { position: relative; width: 1rem; height: 1rem; flex-shrink: 0; }
  .dw, .chk { position: absolute; inset: 0; }
  .dw { display: flex; align-items: center; justify-content: center; }
  .dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--fg); animation: breathe 1.2s ease-in-out infinite; }
  @keyframes breathe {
    0%, 100% { opacity: 0.35; transform: scale(0.8); }
    50% { opacity: 1; transform: scale(1); }
  }
  .chk { width: 1rem; height: 1rem; color: var(--ok); }
  .labels { position: relative; flex: 1 1 0; min-width: 0; height: 1.25rem; }
  .lab { position: absolute; inset: 0 0 auto; display: flex; align-items: center; gap: 0.375rem; line-height: 1.25rem; white-space: nowrap; }
  .lt { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .mo { flex-shrink: 0; }

  /* The answer lands where its three placeholder lines were; while it is being written it keeps their height. */
  .slot { position: relative; }
  .slot.hold { min-height: 4.375rem; }
  .ph-text { position: absolute; top: 0; left: 0.125rem; right: 0.125rem; display: flex; flex-direction: column; }
  .ph-line { height: 0.75rem; margin: 0.35rem 0; border-radius: 0.375rem; }
  .ph-line:nth-child(2) { width: 94%; }
  .ph-line:nth-child(3) { width: 58%; }
  .text { margin: 0; padding: 0 0.125rem; font-size: 1rem; line-height: 1.45; overflow-wrap: anywhere; }

  /* A card and its placeholder share one cell, so the card lands exactly where the placeholder was. */
  .cards { display: flex; flex-direction: column; gap: 0.5rem; }
  .cell { display: grid; }
  .cell > * { grid-area: 1 / 1; min-width: 0; }
  /* The same box as a card (PairingCard .card). */
  .ph-card {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 7.5rem;
    padding: 0.625rem;
    border-radius: 1.25rem;
    background: var(--card);
  }
  .pt { width: 3.5rem; height: 4.75rem; border-radius: 0.75rem; flex-shrink: 0; }
  .pls { flex: 1; display: flex; flex-direction: column; gap: 0.5rem; }
  .p1 { width: 5.25rem; height: 1.125rem; border-radius: var(--r-pill); }
  .p2 { width: 72%; height: 0.875rem; }
  .p3 { width: 48%; height: 0.6875rem; }
  .p4 { width: 90%; height: 0.6875rem; }
  /* Shimmer: a lighter band sweeps left to right (linear, 1.4 s), moved by transform only. */
  .sh { position: relative; display: block; overflow: hidden; border-radius: 0.5rem; background: var(--sk); }
  .sh::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 300%;
    background: linear-gradient(90deg, transparent 0%, var(--sk-hi) 40%, transparent 80%);
    animation: shimmer 1.4s linear infinite;
  }
  @keyframes shimmer {
    from { transform: translateX(-66.6667%); }
    to { transform: none; }
  }
  /* Positioned, so it is drawn over placeholders that fade beside the flow. */
  .err {
    position: relative;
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

  /* The photo waiting to be sent and its error sit above the row of controls. */
  .composer {
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 3.5rem;
    margin: 0 1rem calc(1.625rem + var(--safe-bottom));
    padding: 0.375rem;
    border-radius: 1.75rem;
  }
  /* Keyboard up: close above it. The home indicator is under the keyboard then, so its space is not kept. */
  .chat.keyboard .composer { margin-bottom: 0.5rem; }
  /* The photo and send buttons sit close to the text; send keeps its 0.5rem from it. */
  .row { display: flex; align-items: flex-end; gap: 0.25rem; }
  /* Room above for the remove button, which overhangs the corner. */
  .attached { position: relative; align-self: flex-start; width: 3.5rem; height: 3.5rem; margin: 0.375rem 0 0.375rem 0.375rem; }
  /* The photo, or the shimmer in its place while it is being prepared. */
  .attached img, .attached .sh { display: block; width: 100%; height: 100%; border-radius: 0.75rem; }
  .attached img { object-fit: cover; }
  /* A 1.5rem circle on the corner, inside a full-size touch target. */
  .drop {
    position: absolute;
    top: -1rem;
    right: -1rem;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: 0;
    background: none;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .x {
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    background: var(--on-bg);
    color: var(--on-fg);
    box-shadow: 0 0 0 0.125rem var(--card);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .photo-error { margin: 0.125rem 0.75rem 0.25rem; font-size: 0.84375rem; line-height: 1.3; color: var(--err); }
  .photo {
    flex-shrink: 0;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--fg2);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  /* Offline, or the conversation has its four photos (then it still takes focus and says why). */
  .photo:disabled, .photo[aria-disabled='true'] { opacity: 0.4; }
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
    /* Chromium draws the placeholder's ellipsis from the field's own text-overflow; typed text wraps, so it is
       not affected. */
    text-overflow: ellipsis;
  }
  /* One line: a placeholder longer than the field (narrow phones, larger text) ends in an ellipsis. */
  textarea::placeholder { color: var(--fg3); opacity: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  textarea:disabled::placeholder { color: var(--fg2); }
  .send {
    flex-shrink: 0;
    margin-left: 0.25rem;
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

  /* Press feedback: 140 ms on the press, transform only (cards press in PairingCard). */
  .idea, .back, .new, .send, .photo, .x, .retry, .chip { transition: transform 140ms var(--ease-out); }
  .idea:not(:disabled):active { transform: scale(0.98); }
  .back:active, .new:active, .chip:active, .send:not(:disabled):active, .photo:not(:disabled):active, .retry:not(:disabled):active { transform: scale(0.96); }
  .drop:active .x { transform: scale(0.9); }

  /* Reduced motion: nothing moves and nothing shimmers; states still fade (the transitions check it too). */
  @media (prefers-reduced-motion: reduce) {
    .sh::after { display: none; }
    .dot { animation: none; }
    .idea, .back, .new, .send, .photo, .x, .retry, .chip { transition: none; }
    .idea:active, .back:active, .new:active, .chip:active, .send:active, .photo:active, .drop:active .x, .retry:active { transform: none; }
  }
</style>
