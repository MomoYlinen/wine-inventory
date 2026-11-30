<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import Chip from '../components/Chip.svelte';
  import { canSave, createAddFlow } from '../lib/addFlow';
  import { fade } from '../lib/transitions';
  import { bottles } from '../lib/format';
  import { api } from '../lib/supabase';
  import { TYPES, TYPE_ORDER, typeToDb } from '../lib/wineTypes';
  import { closeAdd } from '../stores/nav';
  import { show } from '../stores/toast';
  import { offline, wines } from '../stores/wines';

  const reload = () => void wines.refresh();
  const flow = createAddFlow({ api, toast: { show } }, { onSaved: () => { closeAdd(); reload(); }, onUndone: reload, onUncertain: reload });

  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  const blocked = $derived($offline || !online);
  const step = $derived($flow.step);
  // A save in flight keeps showing the screen it started from.
  const shown = $derived(step === 'saving' ? $flow.savingFrom : step);
  const saving = $derived(step === 'saving');
  const q = $derived(bottles($flow.quantity));
  const candidate = $derived($flow.candidates[0]);

  let dialog: HTMLDivElement | undefined = $state();
  let video: HTMLVideoElement | undefined = $state();
  let cameraInput: HTMLInputElement | undefined = $state();
  let galleryInput: HTMLInputElement | undefined = $state();
  let stream: MediaStream | null = null;
  let startToken = 0; // bumped by every start and stop so a late getUserMedia answer can tell it was superseded
  let destroyed = false;
  let cameraReady = $state(false);
  let previewUrl = $state<string | null>(null);

  function stopCamera() {
    startToken++;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    cameraReady = false;
  }

  async function startCamera() {
    if (stream || destroyed || !navigator.mediaDevices?.getUserMedia) return;
    const my = ++startToken;
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      // The screen may have moved on, or another start replaced this one, while the permission prompt was open.
      if (my !== startToken || destroyed || shown !== 'capture' || blocked) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      cameraReady = true;
    } catch { /* no camera or denied: the shutter opens the file input instead */ }
  }

  // The camera runs on the capture screen only.
  $effect(() => {
    if (shown === 'capture' && !blocked) void startCamera();
    else stopCamera();
  });
  $effect(() => {
    if (video && stream && cameraReady) {
      video.srcObject = stream;
      void Promise.resolve(video.play?.()).catch(() => {});
    }
  });
  onDestroy(() => { destroyed = true; stopCamera(); });

  // The preview of the captured photo; the URL is revoked when replaced and on destroy.
  $effect(() => {
    const p = $flow.photo;
    if (!p || typeof URL.createObjectURL !== 'function') { previewUrl = null; return; }
    const u = URL.createObjectURL(p);
    previewUrl = u;
    return () => URL.revokeObjectURL(u);
  });

  // Focus follows the step so keyboard and screen-reader users land in the new screen.
  $effect(() => {
    void shown;
    void tick().then(() => dialog?.focus());
  });

  /** False while a save is in flight: it finishes on its own and closing is blocked until then. */
  export function canCancel(): boolean {
    return !saving;
  }

  export function cancel() {
    if (saving) return;
    flow.cancel();
    stopCamera();
    closeAdd();
  }

  /**
   * Whether a downward swipe may start here: anywhere on the capture screen (it does not scroll), otherwise
   * only from the top 4 rem (below the notch) while the screen is scrolled to the top, so it never fights the form's scrolling.
   */
  export function canSwipe(e: PointerEvent): boolean {
    if (saving || !dialog) return false;
    if (shown === 'capture') return true;
    if (dialog.scrollTop > 0) return false;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const safeTop = parseFloat(getComputedStyle(dialog).paddingTop) || 0;
    return e.clientY - dialog.getBoundingClientRect().top <= safeTop + 4 * rem;
  }

  function shoot() {
    if (blocked) return;
    if (cameraReady && video && video.videoWidth > 0) {
      const c = document.createElement('canvas');
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      c.getContext('2d')?.drawImage(video, 0, 0);
      c.toBlob((b) => {
        if (b) { stopCamera(); void flow.capture(b); } else cameraInput?.click();
      }, 'image/jpeg', 0.92);
    } else {
      cameraInput?.click();
    }
  }

  function picked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) { stopCamera(); void flow.capture(f); }
  }

  const note = $derived.by(() => {
    const d = $flow.draft;
    if ($flow.manual) return '';
    const parts: string[] = [];
    if (d.grapes && d.grapes.length > 0) parts.push('rypäleet');
    if (d.style) parts.push('tyylin');
    if (d.drink_from || d.drink_until) parts.push('juomaikkunan');
    if (parts.length === 0) return '';
    const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ja ${parts[parts.length - 1]}` : parts[0];
    return `Claude täydensi myös ${text}.`;
  });
  const chosen = $derived(TYPE_ORDER.find((t) => typeToDb(t) === $flow.draft.color));
  const dupTitle = $derived(candidate ? [candidate.producer, candidate.name, candidate.vintage].filter(Boolean).join(' ') : '');
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} onkeydown={(e) => e.key === 'Escape' && cancel()} />

{#snippet bottle(w: number, h: number)}
  <svg width={w} height={h} viewBox="0 0 22 34" fill="rgba(255,255,255,.16)" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path><path d="M4 20h14"></path></svg>
{/snippet}

{#snippet thumb(cls: string)}
  <div class="thumb {cls}" style:--tc={chosen ? TYPES[chosen].color : undefined} style:--toc={chosen ? TYPES[chosen].onColor : undefined}>
    {#if previewUrl}<img src={previewUrl} alt="" />{:else}{@render bottle(cls === 'big' ? 44 : 22, cls === 'big' ? 72 : 36)}{/if}
  </div>
{/snippet}

<div class="add" class:dark={shown === 'capture'} role="dialog" aria-modal="true" aria-labelledby="add-h" tabindex="-1" bind:this={dialog}>
  <input class="file" type="file" accept="image/*" capture="environment" bind:this={cameraInput} disabled={blocked} onchange={picked} tabindex="-1" aria-hidden="true" />
  <input class="file" type="file" accept="image/*" bind:this={galleryInput} disabled={blocked} onchange={picked} tabindex="-1" aria-hidden="true" />

  {#if shown === 'capture'}
    <div class="step capture" in:fade>
      <h1 id="add-h" class="sr">Lisää viini</h1>
      <div class="cam">
        {#if cameraReady}<video bind:this={video} playsinline muted autoplay></video>{/if}
        <div class="frame"></div>
        <p class="hint">{blocked ? 'Lisääminen vaatii yhteyden.' : 'Rajaa etiketti kehykseen'}</p>
      </div>
      <div class="controls">
        <button class="glass glass-smoked pick" onclick={() => galleryInput?.click()} disabled={blocked} aria-label="Valitse kuvista">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="m3 16 5-5 5 5 3-3 5 5"></path></svg>
        </button>
        <button class="shutter" onclick={shoot} disabled={blocked} aria-label="Ota kuva"><span></span></button>
        <span class="spacer"></span>
      </div>
      <button class="glass glass-smoked floating cancel" onclick={cancel}>Peruuta</button>
    </div>
  {:else if shown === 'reading'}
    <div class="step center" in:fade>
      {@render thumb('big reading-photo sweep')}
      <div>
        <h1 id="add-h" class="title">Claude lukee etikettiä…</h1>
        <p class="muted body">Tunnistetaan viini ja haetaan tiedot. Tämä kestää muutaman sekunnin.</p>
      </div>
    </div>
  {:else if shown === 'failed'}
    <div class="step end" in:fade>
      <div class="mid">
        <div class="warnicon"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v6M12 16.5v.5"></path></svg></div>
        {#if $flow.error === null}
          <h1 id="add-h" class="title big-title">Etikettiä ei tunnistettu</h1>
          <p class="muted body">Kuva voi olla epätarkka tai etiketti heijastaa valoa. Kokeile toisesta kulmasta.</p>
        {:else}
          <h1 id="add-h" class="title big-title">Lukeminen ei onnistunut</h1>
          <p class="muted body">{$flow.error}</p>
        {/if}
      </div>
      <button class="primary" onclick={flow.retake}>Ota uusi kuva</button>
      <button class="secondary" onclick={flow.fillManually}>Täytä tiedot itse</button>
      <button class="quiet" onclick={cancel}>Peruuta</button>
    </div>
  {:else if shown === 'duplicate'}
    <div class="step end" in:fade>
      <div class="mid">
        {@render thumb('big')}
        <div>
          <h1 id="add-h" class="title big-title">Tämä viini on jo kellarissa</h1>
          <p class="muted body">{dupTitle} · nyt {bottles(candidate?.in_stock ?? 0)}</p>
          {#if $flow.error}<p class="err" role="alert">{$flow.error}</p>{/if}
        </div>
      </div>
      <button class="primary" onclick={flow.addToExisting} disabled={saving}>Lisää 1 pullo samaan viiniin</button>
      <button class="secondary" onclick={flow.notSame} disabled={saving}>Se on eri viini</button>
      <button class="quiet" onclick={cancel} disabled={saving}>Peruuta</button>
    </div>
  {:else}
    <div class="step form" in:fade>
      <div class="bar">
        <button class="glass pillbtn" onclick={cancel} disabled={saving}>Peruuta</button>
        <h1 id="add-h" class="bar-title">Uusi viini</h1>
        <button class="glass pillbtn" onclick={flow.retake} disabled={saving}>Uusi kuva</button>
      </div>
      <div class="head">
        {@render thumb('small')}
        <div class="headtext">
          {#if !$flow.manual}
            <span class="pill b-ok">Claude tunnisti etiketin</span>
            <p class="muted small">Tarkista tiedot ja korjaa tarvittaessa.</p>
          {:else}
            <p class="strong">Täytä tiedot itse</p>
          {/if}
        </div>
      </div>
      <div class="card fields">
        <label><span class="muted lab">Tuottaja</span>
          <input value={$flow.draft.producer} oninput={(e) => flow.setField('producer', e.currentTarget.value)} autocomplete="off" /></label>
        <label><span class="muted lab">Viinin nimi</span>
          <input value={$flow.draft.name ?? ''} oninput={(e) => flow.setField('name', e.currentTarget.value)} placeholder="Ei erillistä nimeä" autocomplete="off" /></label>
        <label><span class="muted lab">Vuosikerta</span>
          <input value={$flow.vintageText} oninput={(e) => flow.setVintage(e.currentTarget.value)} inputmode="numeric" placeholder="Ei vuosikertaa" autocomplete="off"
            aria-invalid={$flow.vintageError} aria-describedby={$flow.vintageError ? 'vintage-err' : undefined} /></label>
        {#if $flow.vintageError}<p id="vintage-err" class="err field-err">Tarkista vuosikerta.</p>{/if}
        <label><span class="muted lab">Alue</span>
          <input value={$flow.draft.region ?? ''} oninput={(e) => flow.setField('region', e.currentTarget.value)} autocomplete="off" /></label>
      </div>
      <p class="muted group" id="type-label">Tyyppi</p>
      <div class="chips" role="group" aria-labelledby="type-label">
        {#each TYPE_ORDER as t (t)}
          <Chip label={TYPES[t].short} type={t} pressed={chosen === t} onclick={() => flow.setType(t)} />
        {/each}
      </div>
      <div class="card qty">
        <span class="qty-label">Määrä</span>
        <span class="stepper">
          <button onclick={() => flow.setQuantity($flow.quantity - 1)} disabled={$flow.quantity <= 1} aria-label="Vähemmän">−</button>
          <span class="qty-n" aria-live="polite">{q}</span>
          <button onclick={() => flow.setQuantity($flow.quantity + 1)} disabled={$flow.quantity >= 48} aria-label="Enemmän">+</button>
        </span>
      </div>
      {#if note}<p class="muted foot">{note}</p>{/if}
      {#if $flow.error}<p class="err foot" role="alert">{$flow.error}</p>{/if}
      <div class="savebar">
        <button class="primary" onclick={flow.save} disabled={saving || !canSave($flow)}>Lisää {q} kellariin</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .add {
    position: absolute;
    inset: 0;
    background: var(--bg);
    color: var(--fg);
    outline: none;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
  }
  .add.dark { background: #0b0b0c; color: #fff; overflow: hidden; }
  .file { display: none; }
  .step { min-height: 100%; }
  .sr { position: absolute; width: 0.0625rem; height: 0.0625rem; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .muted { color: var(--fg2); }
  .primary {
    width: 100%; border: 0; border-radius: var(--r-button); padding: 0.9375rem; min-height: 2.75rem;
    font-size: 1.0625rem; font-weight: 600; background: var(--on-bg); color: var(--on-fg);
  }
  .secondary { border-radius: var(--r-button); padding: 0.875rem; min-height: 2.75rem; font-size: 1rem; border: 0; background: var(--sep); }
  .quiet { background: none; border: 0; font-size: 0.9375rem; color: var(--fg2); min-height: 2.75rem; }
  button:disabled { opacity: 0.45; cursor: default; }
  .card { background: var(--card); border-radius: var(--r-card); }
  .pill { display: inline-block; border-radius: var(--r-pill); padding: 0.375rem 0.75rem; font-size: 0.8125rem; background: var(--card); margin-bottom: 0.375rem; }
  .b-ok { color: var(--ok); }
  .err { color: var(--err); margin: 0.5rem 0 0; font-size: 0.875rem; }

  /* A1: capture. Nothing scrolls here, so the whole screen is the swipe-down grab area. */
  .capture { position: absolute; inset: 0; display: flex; flex-direction: column; padding-top: var(--safe-top); touch-action: none; }
  .cam {
    flex: 1; margin: 6.25rem 1.5rem 0; border-radius: 1.75rem; position: relative; overflow: hidden;
    display: flex; align-items: center; justify-content: center;
    background: radial-gradient(70% 60% at 50% 45%, #2a2a2e, #121214);
  }
  .cam video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .frame {
    position: relative; width: 62%; height: 70%; border-radius: 1.125rem; border: 0.125rem solid rgba(255, 255, 255, 0.85);
    box-shadow: 0 0 0 62.4375rem rgba(0, 0, 0, 0.25);
  }
  .hint { position: absolute; bottom: 1.125rem; left: 0; right: 0; text-align: center; margin: 0; font-size: 0.875rem; color: rgba(255, 255, 255, 0.8); }
  .controls { height: 12.5rem; display: flex; align-items: center; justify-content: space-around; padding: 0 1.5rem; }
  .pick { width: 3.25rem; height: 3.25rem; border-radius: var(--r-button); display: flex; align-items: center; justify-content: center; }
  .spacer { width: 3.25rem; }
  .shutter { width: 4.875rem; height: 4.875rem; border-radius: 50%; border: 0.25rem solid #fff; background: transparent; padding: 0.25rem; }
  .shutter span { display: block; width: 100%; height: 100%; border-radius: 50%; background: #fff; }
  .cancel { position: absolute; top: calc(var(--safe-top) + 1rem); left: 1rem; z-index: 5; min-height: 2.75rem; padding: 0 1rem; border-radius: var(--r-pill); font-size: 0.9375rem; font-weight: 500; }

  /* A2 / A4 / A5 */
  .center { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.375rem; padding: 0 2rem; text-align: center; }
  .end { display: flex; flex-direction: column; justify-content: flex-end; padding: 0 1rem calc(1.75rem + var(--safe-bottom)); gap: 0.75rem; }
  .mid { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1rem; text-align: center; padding: 0 0.75rem; }
  .title { margin: 0; font-size: 1.25rem; font-weight: 700; }
  .big-title { font-size: 1.375rem; }
  .body { margin: 0.375rem 0 0; font-size: 0.9375rem; }
  .warnicon { width: 4rem; height: 4rem; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--sep); color: var(--warn); }
  .thumb {
    display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; flex-shrink: 0;
    background: var(--tc, #2a2a2e); color: var(--toc, rgba(255, 255, 255, 0.75));
  }
  .thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .thumb.big { width: 9.375rem; height: 13.125rem; border-radius: 1.375rem; box-shadow: 0 1.25rem 2.5rem rgba(0, 0, 0, 0.25); }
  .thumb.small { width: 4rem; height: 5.5rem; border-radius: 0.875rem; box-shadow: none; }
  .mid .thumb.big { width: 7.5rem; height: 10.5rem; border-radius: 1.25rem; }
  /* A light sweep across the photo while Claude reads it: 1.4 s linear loop; stopped under reduced motion. */
  .sweep::after {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, 0.38) 50%, transparent 70%);
    transform: translateX(-100%);
    animation: sweep 1.4s linear infinite;
  }
  @keyframes sweep { to { transform: translateX(100%); } }
  @media (prefers-reduced-motion: reduce) { .sweep::after { animation: none; opacity: 0; } }

  /* A3: check form */
  .form { padding: 0 1rem; position: relative; }
  /* The top bar is the form's swipe-down grab area: the page does not pan from here. */
  .bar { padding: 0.75rem 0 0.5rem; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; touch-action: none; }
  .bar-title { margin: 0; font-size: 1.0625rem; font-weight: 600; }
  .pillbtn { min-height: 2.75rem; padding: 0 1rem; border-radius: var(--r-pill); font-size: 0.9375rem; color: var(--fg); }
  .head { display: flex; gap: 0.875rem; align-items: center; margin: 0.375rem 0 1rem; }
  .headtext { min-width: 0; }
  .headtext p { margin: 0; }
  .small { font-size: 0.875rem; }
  .strong { font-size: 0.9375rem; font-weight: 600; }
  .fields { padding: 0.25rem 1rem; }
  .fields label { display: block; padding: 0.625rem 0; border-bottom: 0.0625rem solid var(--sep); min-height: 2.75rem; }
  .fields label:last-child { border-bottom: 0; }
  .fields .lab { display: block; font-size: 0.75rem; }
  .fields input { all: unset; box-sizing: border-box; width: 100%; font-size: 1rem; color: var(--fg); min-height: 1.5rem; }
  .fields input::placeholder { color: var(--fg3); }
  .fields input:focus-visible { outline: 0.125rem solid var(--fg); outline-offset: 0.125rem; border-radius: 0.25rem; }
  .field-err { margin: 0; padding: 0.375rem 0; border-bottom: 0.0625rem solid var(--sep); }
  .group { margin: 1.125rem 0.25rem 0.5rem; font-size: 0.8125rem; font-weight: 600; }
  .chips { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .qty { margin-top: 1.125rem; padding: 0.75rem 1rem; display: flex; align-items: center; justify-content: space-between; }
  .qty-label { font-size: 1rem; }
  .stepper { display: flex; align-items: center; gap: 0.875rem; }
  .stepper button { width: 2.75rem; height: 2.75rem; border-radius: 50%; border: 0; background: var(--sep); font-size: 1.25rem; }
  .stepper button:disabled { opacity: 0.35; }
  .qty-n { font-size: 1.0625rem; font-weight: 600; min-width: 4.375rem; text-align: center; font-variant-numeric: tabular-nums; }
  .foot { margin: 0.875rem 0.25rem 0; font-size: 0.8125rem; }
  /* Pinned to the bottom of the scrolling form so the primary action stays reachable; the safe area is counted here only. */
  .savebar {
    position: sticky; bottom: 0; z-index: 6; margin: 1rem -1rem 0; padding: 1.25rem 1rem calc(1.25rem + var(--safe-bottom));
    background: linear-gradient(to bottom, transparent, var(--bg) 1.25rem);
  }
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .pillbtn { color: var(--fg) !important; }
  }
</style>
