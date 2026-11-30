<script module lang="ts">
  import type { WineType } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';

  type Part = { d?: string; x?: number; y?: number; w?: number; h?: number; rx?: number; fill: string; opacity?: number };
  type Shape = { path: string; glass: 'dark' | 'green' | 'clear'; liquid?: { y: number; color: string }; caps: Part[] };

  // One drawn bottle per wine type (home shelf design; canvas Placeholders.dc.html). viewBox 60×200, foot at y 198.
  const SHAPES: Record<WineType, Shape> = {
    red: {
      path: 'M25 4h10v60c0 8 17 12 17 30v98a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6V94c0-18 17-22 17-30z',
      glass: 'dark',
      caps: [{ x: 24, y: 2, w: 12, h: 44, rx: 2, fill: '#8E1D3A' }, { x: 24, y: 40, w: 12, h: 3, fill: '#000', opacity: 0.25 }],
    },
    white: {
      path: 'M26 4h8v44c0 14 14 30 14 52v92a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6v-92c0-22 14-38 14-52z',
      glass: 'green',
      caps: [{ x: 25, y: 2, w: 10, h: 40, rx: 2, fill: '#D2DB8E' }],
    },
    spark: {
      path: 'M24 6h12v36c0 18 20 26 20 50v100a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V92c0-24 20-32 20-50z',
      glass: 'dark',
      caps: [{ d: 'M22 4h16v38c0 10 6 16 9 22H13c3-6 9-12 9-22z', fill: '#D9B25F' }, { x: 21, y: 0, w: 18, h: 9, rx: 4, fill: '#e8c878' }],
    },
    rose: {
      path: 'M25 4h10v44c0 10 17 18 17 40c0 34-4 44-4 64v40a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6v-40c0-20-4-30-4-64c0-22 17-30 17-40z',
      glass: 'clear',
      liquid: { y: 70, color: '#F09A8A' },
      caps: [{ x: 24, y: 2, w: 12, h: 34, rx: 2, fill: '#f6c3b8' }],
    },
    orange: {
      path: 'M25 4h10v40c0 16 18 26 18 48v100a6 6 0 0 1-6 6H13a6 6 0 0 1-6-6V92c0-22 18-32 18-48z',
      glass: 'clear',
      liquid: { y: 62, color: '#D9773A' },
      caps: [{ x: 24, y: 2, w: 12, h: 40, rx: 2, fill: '#3a2418' }],
    },
    sweet: {
      path: 'M26 62h8v34c0 8 12 12 12 26v70a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6v-70c0-14 12-18 12-26z',
      glass: 'clear',
      liquid: { y: 96, color: '#C98A1E' },
      caps: [{ x: 25, y: 60, w: 10, h: 28, rx: 2, fill: '#C98A1E' }, { x: 25, y: 60, w: 10, h: 28, rx: 2, fill: '#fff', opacity: 0.25 }],
    },
  };

  /** Where the label sits on each bottle: x, y, width, height in the 60×200 box. */
  export const LABEL: Record<WineType, [number, number, number, number]> = {
    red: [11, 116, 38, 50],
    white: [14, 120, 32, 46],
    spark: [9, 118, 42, 46],
    rose: [12, 120, 36, 40],
    orange: [10, 118, 40, 48],
    sweet: [16, 136, 28, 36],
  };

  let instances = 0;
</script>

<script lang="ts">
  /** A wine with no studio photo yet: a bottle of its type, its own label photo (or the vintage) on the label. */
  let { type, photo = null, vintage = '' }: { type: WineType; photo?: string | null; vintage?: string } = $props();

  const uid = `ph${++instances}`;
  const shape = $derived(SHAPES[type]);
  const label = $derived(LABEL[type]);
  const body = $derived(shape.glass === 'dark' ? `url(#${uid}-dark)` : shape.glass === 'green' ? `url(#${uid}-green)` : 'rgba(255,255,255,.12)');
</script>

<svg class="ph ph-{type}" viewBox="0 0 60 200" aria-hidden="true">
  <defs>
    {#if shape.glass === 'dark'}
      <linearGradient id="{uid}-dark" x1="0" x2="1"><stop offset="0" stop-color="#0b120d" /><stop offset=".3" stop-color="#2a3d2f" /><stop offset=".55" stop-color="#121b14" /><stop offset="1" stop-color="#060907" /></linearGradient>
    {:else if shape.glass === 'green'}
      <linearGradient id="{uid}-green" x1="0" x2="1"><stop offset="0" stop-color="#3f5320" /><stop offset=".3" stop-color="#8ea65a" /><stop offset=".55" stop-color="#5d7432" /><stop offset="1" stop-color="#2c3a16" /></linearGradient>
    {/if}
    <linearGradient id="{uid}-sheen" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0" /><stop offset=".22" stop-color="#fff" stop-opacity=".35" /><stop offset=".34" stop-color="#fff" stop-opacity="0" /></linearGradient>
    {#if shape.liquid}
      <clipPath id="{uid}-fill"><rect x="0" y={shape.liquid.y} width="60" height={200 - shape.liquid.y} /></clipPath>
    {/if}
  </defs>
  <path d={shape.path} fill={body} stroke={shape.glass === 'clear' ? 'rgba(160,160,170,.55)' : 'none'} stroke-width=".8" />
  {#if shape.liquid}<path d={shape.path} fill={shape.liquid.color} clip-path="url(#{uid}-fill)" />{/if}
  {#each shape.caps as c, i (i)}
    {#if c.d}
      <path d={c.d} fill={c.fill} opacity={c.opacity ?? 1} />
    {:else}
      <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={c.rx ?? 0} fill={c.fill} opacity={c.opacity ?? 1} />
    {/if}
  {/each}
  <path d={shape.path} fill="url(#{uid}-sheen)" />
  <rect x={label[0]} y={label[1]} width={label[2]} height={label[3]} rx="2" fill="#efe7d6" />
  <rect x={label[0]} y={label[1] + 8} width={label[2]} height="3" fill={TYPES[type].color} />
  {#if photo}
    <image href={photo} x={label[0]} y={label[1]} width={label[2]} height={label[3]} preserveAspectRatio="xMidYMid slice" />
  {:else}
    <text x="30" y={label[1] + label[3] / 2 + 6} text-anchor="middle" class="vint">{vintage}</text>
  {/if}
</svg>

<style>
  .ph { display: block; overflow: visible; }
  .vint { font: 700 9px Georgia, serif; fill: #3a2a1a; }
</style>
