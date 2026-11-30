<script lang="ts">
  import { offline } from '../stores/wines';
</script>

{#if $offline}
  <p class="glass banner" role="status">Ei yhteyttä – näytetään viimeksi haetut tiedot</p>
{/if}

<style>
  .banner {
    position: fixed;
    left: calc(1rem + var(--safe-left));
    right: calc(1rem + var(--safe-right));
    top: calc(0.5rem + var(--safe-top));
    z-index: 5;
    margin: 0;
    padding: 0.5rem 0.875rem;
    border-radius: var(--r-pill);
    font-size: 0.8125rem;
    font-weight: 600;
    text-align: center;
    color: var(--fg2);
  }
</style>
