<script lang="ts">
  import { onMount } from 'svelte';
  import PlaceholderBottle from '../components/PlaceholderBottle.svelte';
  import { watchKeyboard, type Visible } from '../lib/keyboard';
  import type { WineType } from '../lib/types';
  import { signIn } from '../stores/session';

  // Five drawn bottles in warm light (home shelf design): the household's photos need a session, so they are drawn.
  const LINEUP: { type: WineType; left: number; w: number; h: number; step: number }[] = [
    { type: 'white', left: 0, w: 52, h: 172, step: 2 },
    { type: 'rose', left: 53, w: 57, h: 190, step: 1 },
    { type: 'red', left: 106, w: 63, h: 210, step: 0 },
    { type: 'spark', left: 165, w: 57, h: 190, step: 1 },
    { type: 'sweet', left: 224, w: 52, h: 172, step: 2 },
  ];

  let email = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  // The keyboard covers the lower half of the screen, and iOS scrolls only far enough to show the field. So the page
  // takes the focus without that scroll and lifts itself until the button, too, is above the keyboard.
  const GAP = 12;
  let form = $state<HTMLFormElement>();
  let visible = $state.raw<Visible | null>(null); // what the keyboard leaves of the screen, null while it is down
  let lift = $state(0);
  onMount(() => watchKeyboard((up, left) => (visible = up ? left : null)));
  $effect(() => {
    void error; // the message makes the form taller
    if (!form || !visible) {
      lift = 0;
      return;
    }
    const top = form.offsetTop - window.scrollY - visible.top; // offsetTop leaves the lift itself out
    const hidden = top + form.offsetHeight + GAP - visible.height;
    lift = Math.max(0, Math.min(hidden, top - GAP)); // on a phone on its side the fields stay, not the button
  });
  /** A tap on a field, before the browser focuses it. Once it has the focus, a tap places the cursor as usual. */
  function tapped(e: MouseEvent & { currentTarget: HTMLInputElement }): void {
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (!touch || document.activeElement === e.currentTarget) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      const result = await signIn(email, password);
      if (result === 'empty') error = 'Syötä sähköposti ja salasana.';
      else if (result === 'invalid') error = 'Väärä sähköposti tai salasana.';
      else if (result === 'offline') error = 'Yhteys katkesi. Yritä uudelleen.';
    } finally {
      busy = false;
    }
  }
</script>

<main class="login" style:transform={lift ? `translateY(${-lift}px)` : null}>
  <div class="brand">
    <div class="stage" aria-hidden="true">
      <div class="glow"></div>
      <div class="floor"></div>
      {#each LINEUP as b (b.type)}
        <span class="bottle s{b.step}" style:left="{b.left}px" style:width="{b.w}px" style:height="{b.h}px">
          <PlaceholderBottle type={b.type} />
        </span>
      {/each}
    </div>
    <h1>Viinikellari</h1>
  </div>
  <form class="form" bind:this={form} onsubmit={submit} novalidate>
    <div class="fields">
      <label for="vk-email" class="sr">Sähköposti</label>
      <input id="vk-email" class="lfield" type="email" placeholder="Sähköposti" autocomplete="username" autocapitalize="none" spellcheck="false" inputmode="email" bind:value={email} oninput={() => (error = '')} onmousedown={tapped} />
      <div class="rule"></div>
      <label for="vk-pass" class="sr">Salasana</label>
      <input id="vk-pass" class="lfield" type="password" placeholder="Salasana" autocomplete="current-password" bind:value={password} oninput={() => (error = '')} onmousedown={tapped} />
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="primary" type="submit" disabled={busy}>Kirjaudu</button>
  </form>
</main>

<style>
  .login {
    overflow-x: clip; /* the warm glow reaches past the screen edge */
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2rem;
    transition: transform 300ms var(--ease-drawer);
    padding: var(--safe-top) calc(1.5rem + var(--safe-right)) calc(5.625rem + var(--safe-bottom)) calc(1.5rem + var(--safe-left));
  }
  .brand { display: flex; flex-direction: column; align-items: center; gap: 0.5rem; }
  .stage { position: relative; width: 17.25rem; height: 13.75rem; }
  .glow {
    position: absolute;
    inset: -5rem -6rem -2rem;
    background:
      radial-gradient(ellipse 50% 50% at 50% 62%, var(--shelf-glow), transparent 72%),
      radial-gradient(ellipse 30% 26% at 50% 38%, var(--shelf-glow2), transparent 72%);
    pointer-events: none;
  }
  .floor {
    position: absolute;
    left: -3rem;
    right: -3rem;
    bottom: -3.25rem;
    height: 3.625rem;
    background: radial-gradient(ellipse 58% 100% at 50% 0, var(--shelf-floor), transparent 72%);
  }
  .bottle { position: absolute; bottom: 0; display: block; filter: drop-shadow(0 0.5rem 0.625rem rgba(0, 0, 0, 0.35)); }
  .bottle :global(svg) { width: 100%; height: 100%; }
  .s2 { opacity: 0.85; }
  h1 { margin: 0.25rem 0 0; font-family: var(--font-display); font-size: 2.625rem; font-weight: 400; line-height: 1.15; }
  /* Arrival: the light, the bottles from the middle outwards, then the name and the form. */
  @keyframes stand { from { opacity: 0; transform: translateY(2.5rem) scale(0.96); } }
  @keyframes light { from { opacity: 0; } }
  @keyframes rise { from { opacity: 0; transform: translateY(0.625rem); } }
  .glow, .floor { animation: light 1.1s ease-out both; }
  .bottle { animation: stand 0.8s cubic-bezier(0.23, 1, 0.32, 1) both; }
  .s0 { animation-delay: 0.16s; }
  .s1 { animation-delay: 0.24s; }
  .s2 { animation-delay: 0.32s; }
  h1 { animation: rise 0.36s cubic-bezier(0.23, 1, 0.32, 1) 0.45s both; }
  .form { animation: rise 0.36s cubic-bezier(0.23, 1, 0.32, 1) 0.52s both; }
  @media (prefers-reduced-motion: reduce) {
    .glow, .floor, .bottle, h1, .form { animation: light 0.2s ease-out both; }
    .login { transition: none; }
  }
  .form { display: flex; flex-direction: column; gap: 0.875rem; }
  .fields { overflow: hidden; border-radius: 1rem; background: var(--card); }
  .rule { height: 0.0625rem; background: var(--sep); margin-left: 1rem; }
  .lfield {
    display: block;
    width: 100%;
    height: 3.375rem;
    padding: 0 1rem;
    font: inherit;
    font-size: 1.0625rem;
    color: var(--fg);
    background: transparent;
    border: 0;
    outline: none;
  }
  .lfield::placeholder { color: var(--fg3); }
  .lfield:focus { background: var(--sep); }
  .error { margin: -0.25rem 0.25rem 0; font-size: 0.875rem; color: var(--err); }
  .primary {
    width: 100%;
    min-height: 2.75rem;
    border: 0;
    border-radius: var(--r-button);
    padding: 0.9375rem;
    font-size: 1.0625rem;
    font-weight: 600;
    background: var(--on-bg);
    color: var(--on-fg);
  }
  .primary:disabled { opacity: 0.6; }
</style>
