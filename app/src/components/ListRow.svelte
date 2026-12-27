<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { PhotoKind, WineType } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';
  import PlaceholderBottle from './PlaceholderBottle.svelte';

  let { type, photoUrl, photoKind, title, sub, meta, note, onopen }: {
    type: WineType; photoUrl: string | null; photoKind: PhotoKind | null;
    title: string; sub: string; meta: Snippet; /** A warning under the row's last line. */ note?: string; onopen: () => void;
  } = $props();

  let failed = $state(false);
  const photo = $derived(photoUrl && !failed ? photoUrl : null);
</script>

<button class="row" onclick={onopen}>
  <span class="thumb" class:studio={!!photo} style:--tc={TYPES[type].color} aria-hidden="true">
    {#if photo}
      <img class={photoKind === 'web' ? 'web' : 'own'} src={photo} alt="" loading="lazy" onerror={() => (failed = true)} />
    {:else}
      <PlaceholderBottle {type} />
    {/if}
  </span>
  <span class="body">
    <span class="name">{title}</span>
    <span class="sub muted">{sub}</span>
    <span class="meta">{@render meta()}</span>
    {#if note}<span class="note">{note}</span>{/if}
  </span>
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 2.75rem;
    padding: 0.625rem 0.875rem 0.625rem 0.625rem;
    border-radius: var(--r-card);
    background: var(--card);
    border: 0;
    text-align: left;
    color: inherit;
    content-visibility: auto;
    contain-intrinsic-size: auto 5.5rem;
    transition: background-color 150ms ease;
  }
  /* Press: a row highlights at once and fades back (buttons shrink instead, styles/motion.css). */
  .row:active { background-color: color-mix(in srgb, var(--card), var(--fg) 12%); transition-duration: 0s; }
  .thumb {
    position: relative;
    flex-shrink: 0;
    width: 3.625rem;
    height: 4.625rem;
    border-radius: 0.75rem;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(180deg, var(--studio-a), var(--studio-b));
  }
  /* the type colour as a stripe along the foot */
  .thumb::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 0.1875rem; background: var(--tc); }
  .thumb :global(.ph) { height: 3.75rem; width: auto; }
  .thumb img { display: block; }
  .thumb img.web { height: 100%; max-width: 100%; object-fit: contain; mix-blend-mode: multiply; }
  .thumb img.own { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .body { display: flex; flex-direction: column; gap: 0.1875rem; min-width: 0; flex: 1; }
  .name, .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name { font-size: 0.9375rem; font-weight: 600; line-height: 1.25; }
  .sub { font-size: 0.8125rem; }
  .meta { display: flex; align-items: center; gap: 0.5rem; min-width: 0; font-size: 0.8125rem; }
  .note { font-size: 0.6875rem; font-weight: 600; color: var(--warn); }
</style>
