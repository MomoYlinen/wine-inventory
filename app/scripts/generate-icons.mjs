// Generates the PNG icons from the bottle mark (same path as the login icon in the prototype).
// Run: npm run icons
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/icons');
await mkdir(out, { recursive: true });

// The mark is drawn in a 22x34 box; `fraction` is the share of the icon's height it fills.
function svg(size, fraction) {
  const h = size * fraction;
  const scale = h / 34;
  const w = 22 * scale;
  const x = (size - w) / 2;
  const y = (size - h) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<rect width="${size}" height="${size}" fill="#1C1C1E"/>
<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
<path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"/>
<path d="M4 20h14"/>
</g></svg>`);
}

const icons = [
  ['icon-192.png', 192, 0.56],
  ['icon-512.png', 512, 0.56],
  ['apple-touch-icon.png', 180, 0.56],
  // Maskable: mark stays inside the central 80% (safe zone), here 60% of the height.
  ['icon-maskable-512.png', 512, 0.6],
];

for (const [name, size, fraction] of icons) {
  await sharp(svg(size, fraction), { density: 300 }).resize(size, size).png().toFile(path.join(out, name));
  console.log('wrote', name);
}
