<script lang="ts">
  import { signIn } from '../stores/session';

  let email = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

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

<main class="login">
  <div class="brand">
    <div class="mark">
      <svg width="30" height="46" viewBox="0 0 22 34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path><path d="M4 20h14"></path></svg>
    </div>
    <h1>Viinikellari</h1>
  </div>
  <form class="form" onsubmit={submit} novalidate>
    <div class="fields">
      <label for="vk-email" class="sr">Sähköposti</label>
      <input id="vk-email" class="lfield" type="email" placeholder="Sähköposti" autocomplete="username" autocapitalize="none" spellcheck="false" inputmode="email" bind:value={email} oninput={() => (error = '')} />
      <div class="rule"></div>
      <label for="vk-pass" class="sr">Salasana</label>
      <input id="vk-pass" class="lfield" type="password" placeholder="Salasana" autocomplete="current-password" bind:value={password} oninput={() => (error = '')} />
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="primary" type="submit" disabled={busy}>Kirjaudu</button>
  </form>
</main>

<style>
  .login {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2rem;
    padding: var(--safe-top) calc(1.5rem + var(--safe-right)) calc(5.625rem + var(--safe-bottom)) calc(1.5rem + var(--safe-left));
  }
  .brand { display: flex; flex-direction: column; align-items: center; gap: 0.875rem; }
  .mark {
    width: 5.25rem;
    height: 5.25rem;
    border-radius: 1.375rem;
    background: #1c1c1e;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, 0.25), 0 0 0 0.0625rem rgba(255, 255, 255, 0.12), 0 0.75rem 1.875rem rgba(0, 0, 0, 0.25);
  }
  h1 { margin: 0.25rem 0 0; font-size: 2.125rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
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
