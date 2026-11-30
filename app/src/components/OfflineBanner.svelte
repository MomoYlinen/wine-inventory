<script lang="ts">
  import { offline } from '../stores/wines';
</script>

{#if $offline}
  <p class="glass banner" role="status">Ei yhteyttä – näytetään viimeksi haetut tiedot</p>
{/if}

<style>
  /*
   * A centred pill above the tab bar and the wine page's drink bar (both end about 5.75rem up),
   * clear of the safe area. It never takes taps, so nothing under it is out of reach.
   */
  .banner {
    position: fixed;
    left: 50%;
    bottom: calc(6.5rem + var(--safe-bottom));
    transform: translateX(-50%);
    width: max-content;
    max-width: calc(100% - 2rem - var(--safe-left) - var(--safe-right));
    z-index: 6;
    margin: 0;
    padding: 0.5rem 0.875rem;
    border-radius: var(--r-pill);
    font-size: 0.8125rem;
    font-weight: 600;
    text-align: center;
    color: var(--fg2);
    pointer-events: none;
  }
</style>
