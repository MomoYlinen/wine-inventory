<script lang="ts">
  import { onMount } from 'svelte';
  import ListRow from '../components/ListRow.svelte';
  import Loading from '../components/Loading.svelte';
  import { fiMonthYear, fiShortDate } from '../lib/format';
  import { rowTitle } from '../lib/names';
  import type { DrunkItem } from '../lib/types';
  import { openWine } from '../stores/nav';
  import { drunk, drunkState } from '../stores/lists';

  let sentinel: HTMLElement | undefined = $state();

  onMount(() => void drunk.ensureLoaded());

  // The end of the list coming into view asks for the next page. The sentinel is armed again only once rows
  // were added (loadMore says so, and a changed row count re-runs this effect); a failed or skipped load
  // leaves it quiet instead of looping.
  $effect(() => {
    const el = sentinel;
    void $drunk.length;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(async (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      if (await drunk.loadMore()) {
        io.unobserve(el);
        io.observe(el); // the end may still be in view after the new rows
      }
    });
    io.observe(el);
    return () => io.disconnect();
  });

  /** Rows grouped by the month they were drunk in (the list arrives newest first). */
  const months = $derived.by(() => {
    const out: { title: string; rows: DrunkItem[] }[] = [];
    for (const r of $drunk) {
      const title = fiMonthYear(r.drunkAt);
      const last = out[out.length - 1];
      if (last && last.title === title) last.rows.push(r);
      else out.push({ title, rows: [r] });
    }
    return out;
  });
</script>

{#if $drunkState.status === 'loading' || $drunkState.status === 'idle'}
  <Loading />
{:else if $drunkState.status === 'error'}
  <div class="card note">
    <p class="note-title">{$drunkState.error}</p>
    <button class="glass pill" onclick={() => void drunk.ensureLoaded()}>Yritä uudelleen</button>
  </div>
{:else if $drunk.length === 0}
  <div class="card note"><p class="muted">Ei vielä juotuja viinejä.</p></div>
{:else}
  {#each months as m (m.title)}
    <h2 class="mhead">{m.title}</h2>
    <div class="list">
      {#each m.rows as r (`${r.kind}:${r.id}`)}
        <ListRow type={r.type} photoUrl={r.photoUrl} photoKind={r.photoKind} title={rowTitle(r)} sub="{fiShortDate(r.drunkAt)} · {r.by}" onopen={() => openWine(r.wineId)}>
          {#snippet meta()}
            {#if r.rating}
              <span class="stars" role="img" aria-label="{r.rating} tähteä">{'★'.repeat(r.rating)}</span>
            {:else}
              <span class="muted">Ei arviota</span>
            {/if}
            <span class="tag">{r.kind === 'cellar' ? 'Kellarista' : 'Muualla'}</span>
          {/snippet}
        </ListRow>
      {/each}
    </div>
  {/each}
  {#if !$drunkState.done}<div class="end" bind:this={sentinel} aria-hidden="true"></div>{/if}
{/if}

<style>
  .mhead { margin: 1.125rem 0.25rem 0.625rem; font-size: 1.1875rem; font-weight: 700; }
  .mhead:first-child { margin-top: 0.25rem; }
  .list { display: flex; flex-direction: column; gap: 0.625rem; }
  .end { height: 1px; }
  .card { background: var(--card); border-radius: var(--r-card); }
  .note { padding: 1.5rem 1.25rem; text-align: center; }
  .note p { margin: 0; }
  .note-title { font-size: 1.0625rem; font-weight: 600; }
  .pill { border-radius: var(--r-pill); min-height: 2.75rem; padding: 0 1rem; font-size: 0.875rem; margin-top: 0.875rem; border: 0; }
  .stars { color: var(--star); letter-spacing: 0.0625rem; white-space: nowrap; }
  .tag {
    margin-left: auto;
    flex-shrink: 0;
    padding: 0.125rem 0.5rem;
    border-radius: var(--r-pill);
    background: var(--sep);
    color: var(--fg2);
    font-size: 0.75rem;
    font-weight: 600;
  }
</style>
