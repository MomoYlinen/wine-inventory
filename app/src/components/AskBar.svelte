<script lang="ts">
  import { startAsk } from '../lib/askOpen';
  import { QUESTIONS } from '../lib/pairingWords';
  import { openChat } from '../stores/nav';
  import { pairing } from '../stores/pairing';

  /**
   * Viiniapuri on Tänään (home shelf design), drawn like the chat's own composer: the field opens the chat with
   * the cursor in it; a ready-made question starts a new conversation with that question.
   */
  let field = $state<HTMLButtonElement>();

  function ask() {
    if (field) startAsk(field, { focus: true });
    openChat();
  }

  function askThis(q: string) {
    if (field) startAsk(field, { focus: false });
    pairing.reset();
    openChat();
    void pairing.send(q);
  }
</script>

<div class="ask">
  <div class="head">
    <span class="badge" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h10l-.6 6.2A4.4 4.4 0 0 1 12 13.2a4.4 4.4 0 0 1-4.4-4L7 3z"></path><path d="M12 13.2V20M8.5 21h7"></path></svg>
    </span>
    <span class="title">Mitä avataan tänään?</span>
  </div>
  <button class="glass field" bind:this={field} aria-label="Kysy Viiniapurilta" onclick={ask}>
    <span class="placeholder">Mitä on ruokana?</span>
    <span class="send" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"></path></svg>
    </span>
  </button>
  <div class="chips">
    {#each QUESTIONS.slice(0, 3) as q (q)}
      <button class="glass chip" onclick={() => askThis(q)}>{q}</button>
    {/each}
  </div>
  <!-- iOS raises the keyboard only for a focus inside the tap: this stand-in takes it, the chat's composer takes it over. -->
  <textarea id="ask-proxy" class="proxy" tabindex="-1" aria-hidden="true"></textarea>
</div>

<style>
  .head { display: flex; align-items: center; gap: 0.625rem; padding: 0 0.25rem; }
  .badge {
    position: relative;
    width: 1.875rem;
    height: 1.875rem;
    border-radius: 50%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #ffe3ea;
    background: radial-gradient(circle at 35% 30%, #c23a5c, #8e1d3a 55%, #4f0c1f);
  }
  .badge::after {
    content: '';
    position: absolute;
    inset: -0.25rem;
    border-radius: 50%;
    box-shadow: 0 0 0 0.125rem rgba(194, 58, 92, 0.45), 0 0 0.875rem rgba(194, 58, 92, 0.5);
    opacity: 0;
    animation: breathe 3.2s ease-in-out 1.2s infinite;
  }
  @keyframes breathe { 0%, 100% { opacity: 0; } 50% { opacity: 1; } }
  .title { font-family: var(--font-display); font-size: 1.5rem; line-height: 1.25; }
  .field {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    margin-top: 0.75rem;
    min-height: 3.5rem;
    padding: 0.375rem 0.375rem 0.375rem 1.125rem;
    border: 0;
    border-radius: 1.75rem;
    text-align: left;
  }
  .placeholder { flex: 1; min-width: 0; font-size: 1rem; line-height: 2.75rem; color: var(--fg3); }
  .send {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--on-bg);
    color: var(--on-fg);
  }
  .chips {
    display: flex;
    gap: 0.5rem;
    margin: 0.625rem -1rem 0;
    padding: 0.125rem 2rem 0.375rem 1rem;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 2rem), transparent);
    mask-image: linear-gradient(90deg, #000 calc(100% - 2rem), transparent);
  }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    flex-shrink: 0;
    min-height: 2.75rem;
    padding: 0 0.875rem;
    border: 0;
    border-radius: var(--r-pill);
    font-size: 0.875rem;
    font-weight: 500;
    white-space: nowrap;
  }
  /* A smaller shadow than other glass, as in the chat: the row clips anything beyond its padding. */
  @media not (prefers-contrast: more) {
    .chip { box-shadow: inset 0 -0.0625rem 0.0625rem var(--g-inner-lo), 0 0.0625rem 0.1875rem rgba(0, 0, 0, 0.1); }
  }
  /* Focusable but invisible: not display:none (that cannot take focus), 16 px so iOS does not zoom. */
  .proxy { position: fixed; left: 0; bottom: 0; width: 1px; height: 1px; opacity: 0; border: 0; padding: 0; font-size: 16px; pointer-events: none; }
  @media (prefers-reduced-motion: reduce) { .badge::after { animation: none; } }
</style>
