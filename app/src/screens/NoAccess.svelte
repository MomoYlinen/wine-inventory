<script lang="ts">
  import { signOut } from '../stores/session';
</script>

<main class="noaccess">
  <p>Tällä tunnuksella ei ole pääsyä viinikellariin.</p>
  <button class="primary" onclick={() => void signOut()}>Kirjaudu ulos</button>
</main>

<style>
  .noaccess {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 1.5rem;
    padding: var(--safe-top) calc(1.5rem + var(--safe-right)) var(--safe-bottom) calc(1.5rem + var(--safe-left));
    text-align: center;
  }
  p { margin: 0; font-size: 1.0625rem; }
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
</style>
