<script lang="ts">
  // The viewfinder with the frame guide. A viewfinder shot comes with the guide's place in the photo
  // (so the label can be cut out); a picked file comes without one. Without a camera, or when it is
  // refused, the shutter opens the phone's own camera through a file input instead.
  import { onDestroy } from 'svelte';
  import { frameBox } from '../lib/image';
  import type { Box } from '../lib/types';

  let { blocked = false, oncapture, oncancel }: {
    blocked?: boolean;
    oncapture: (photo: Blob, frame: Box | null) => void;
    oncancel: () => void;
  } = $props();

  let video: HTMLVideoElement | undefined = $state();
  let frame: HTMLDivElement | undefined = $state();
  let cameraInput: HTMLInputElement | undefined = $state();
  let galleryInput: HTMLInputElement | undefined = $state();
  let stream: MediaStream | null = null;
  let startToken = 0; // bumped by every start and stop so a late getUserMedia answer can tell it was superseded
  let destroyed = false;
  let cameraReady = $state(false);

  /** The one place the camera is switched off. */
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
      // The screen may have gone, or another start replaced this one, while the permission prompt was open.
      if (my !== startToken || destroyed || blocked) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      cameraReady = true;
    } catch { /* no camera or denied: the shutter opens the file input instead */ }
  }

  $effect(() => {
    if (!blocked) void startCamera();
    else stopCamera();
  });
  $effect(() => {
    if (video && stream && cameraReady) {
      video.srcObject = stream;
      void Promise.resolve(video.play?.()).catch(() => {});
    }
  });
  onDestroy(() => { destroyed = true; stopCamera(); });

  /** The guide as it is drawn (62 % × 70 %, centred), for when it cannot be measured. */
  const DRAWN_GUIDE: Box = { x: 0.19, y: 0.15, w: 0.62, h: 0.7 };

  /**
   * Where the frame guide sits in the video frame. When it cannot be measured the drawn guide is
   * used, so a viewfinder shot is always cut: the whole frame, surroundings and all, is never kept.
   */
  function guideBox(v: HTMLVideoElement): Box {
    if (!frame) return DRAWN_GUIDE;
    const view = v.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    if (view.width <= 0 || view.height <= 0 || f.width <= 0 || f.height <= 0) return DRAWN_GUIDE;
    return frameBox(
      { w: view.width, h: view.height },
      { w: v.videoWidth, h: v.videoHeight },
      { x: f.left - view.left, y: f.top - view.top, w: f.width, h: f.height },
    );
  }

  function shoot() {
    if (blocked) return;
    const v = video;
    if (cameraReady && v && v.videoWidth > 0) {
      const box = guideBox(v);
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext('2d')?.drawImage(v, 0, 0);
      c.toBlob((b) => {
        if (b) { stopCamera(); oncapture(b, box); } else cameraInput?.click();
      }, 'image/jpeg', 0.92);
    } else {
      cameraInput?.click();
    }
  }

  function picked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) { stopCamera(); oncapture(f, null); }
  }

  function cancel() {
    stopCamera();
    oncancel();
  }
</script>

<div class="capture">
  <input class="file" type="file" accept="image/*" capture="environment" bind:this={cameraInput} disabled={blocked} onchange={picked} tabindex="-1" aria-hidden="true" />
  <input class="file" type="file" accept="image/*" bind:this={galleryInput} disabled={blocked} onchange={picked} tabindex="-1" aria-hidden="true" />
  <div class="cam">
    {#if cameraReady}<video bind:this={video} playsinline muted autoplay></video>{/if}
    <div class="frame" bind:this={frame}></div>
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

<style>
  .file { display: none; }
  /* Nothing scrolls here, so the whole screen is the swipe-down grab area. */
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
</style>
