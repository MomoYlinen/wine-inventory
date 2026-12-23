import { assert, assertEquals, assertRejects } from "@std/assert";
import { decodeImage, encodeWebp, imageSize, type Img } from "./codecs.ts";
import { makeStudio, StudioError } from "./studio.ts";

type Rgb = [number, number, number];
const GLASS: Rgb = [30, 50, 35];
const LABEL: Rgb = [235, 230, 215];

function blank(width: number, height: number, c: Rgb, alpha = 255): Img {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < data.length; p += 4) data.set([...c, alpha], p);
  return { data, width, height };
}
function rect(im: Img, x0: number, y0: number, x1: number, y1: number, c: Rgb) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      im.data.set([...c, 255], (y * im.width + x) * 4);
    }
  }
}
/** A bottle 200 wide and 800 tall, standing at y = 900 in the middle of a 600 × 1000 picture. */
function bottle(im: Img, capsule: Rgb = [120, 20, 30], cx = 300) {
  rect(im, cx - 35, 100, cx + 35, 250, capsule);
  rect(im, cx - 35, 250, cx + 35, 360, GLASS);
  rect(im, cx - 100, 360, cx + 100, 900, GLASS);
  rect(im, cx - 85, 520, cx + 85, 760, LABEL);
}
/** A soft grey shadow on the floor, darkest at the bottle and fading out to white. */
function floorShadow(im: Img) {
  for (let y = 880; y < 940; y++) {
    for (let x = 130; x < 470; x++) {
      const d = Math.hypot((x - 300) / 170, (y - 905) / 34);
      if (d < 1) {
        const v = Math.round(150 + 105 * d);
        im.data.set([v, v, v, 255], (y * im.width + x) * 4);
      }
    }
  }
}
const file = (im: Img) => encodeWebp(im, 100);
const at = (
  im: Img,
  x: number,
  y: number,
) => [...im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4)];
const studio = async (im: Img) =>
  await decodeImage(await (await makeStudio(await file(im))).webp());

/** Where the solid bottle is on the canvas: first and last row and column with full opacity. */
function solid(im: Img) {
  let x0 = im.width, x1 = -1, y0 = im.height, y1 = -1;
  for (let y = 0; y < 1000; y++) {
    for (let x = 0; x < im.width; x++) {
      if (at(im, x, y)[3] < 250) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return { x0, x1, y0, y1 };
}
const near = (a: number, b: number, d: number, what: string) =>
  assert(Math.abs(a - b) <= d, `${what}: ${a}, expected about ${b}`);

/** The bottle fills its place: 900 tall on the floor line, 225 wide in the middle. */
function assertPlaced(im: Img) {
  assertEquals([im.width, im.height], [800, 1100]);
  const s = solid(im);
  near(s.y0, 100, 5, "top");
  near(s.y1, 999, 5, "floor");
  near(s.x0, 288, 5, "left");
  near(s.x1, 512, 5, "right");
}
const code = async (im: Img) => {
  const bytes = await file(im);
  return (await assertRejects(() => makeStudio(bytes), StudioError)).code;
};

Deno.test("a bottle on white is cut out and stands on the floor line, with a soft shadow", async () => {
  const src = blank(600, 1000, [255, 255, 255]);
  bottle(src);
  const out = await studio(src);
  assertPlaced(out);
  for (const [x, y] of [[2, 2], [797, 2], [2, 500]]) {
    assertEquals(at(out, x, y)[3], 0, "the surroundings are transparent");
  }
  const shadow = at(out, 280, 1002)[3];
  assert(
    shadow > 20 && shadow < 200,
    `a soft contact shadow beside the base: ${shadow}`,
  );
  const label = at(out, 400, 700);
  assert(label[0] > 215 && label[3] === 255, "the white label is still there");
});

Deno.test("a picture that is already transparent keeps its own edge", async () => {
  const src = blank(600, 1000, [0, 0, 0], 0);
  bottle(src);
  assertPlaced(await studio(src));
});

Deno.test("a grey shadow the shop put on the floor is removed", async () => {
  const src = blank(600, 1000, [255, 255, 255]);
  floorShadow(src);
  bottle(src);
  assertPlaced(await studio(src));
});

Deno.test("a pale capsule on white is not eaten", async () => {
  const src = blank(600, 1000, [255, 255, 255]);
  bottle(src, [240, 240, 238]);
  assertPlaced(await studio(src));
});

Deno.test("a slightly grey background and a small mark beside the bottle are dropped", async () => {
  const src = blank(600, 1000, [246, 246, 246]);
  bottle(src);
  rect(src, 500, 60, 560, 120, [200, 30, 30]);
  assertPlaced(await studio(src));
});

Deno.test("a big picture is made smaller first", async () => {
  const src = blank(1800, 3000, [255, 255, 255]);
  rect(src, 795, 300, 1005, 1080, GLASS);
  rect(src, 600, 1080, 1200, 2700, GLASS);
  assertPlaced(await studio(src));
});

Deno.test("the preview is a small picture without transparency", async () => {
  const src = blank(600, 1000, [255, 255, 255]);
  bottle(src);
  const p = await decodeImage(
    await (await makeStudio(await file(src))).preview(),
  );
  assertEquals([p.width, p.height], [400, 550]);
  assertEquals(at(p, 2, 2)[3], 255);
});

Deno.test("pictures that can't become a studio photo say why", async () => {
  const wall = blank(600, 1000, [150, 120, 90]);
  bottle(wall);
  assertEquals(await code(wall), "not_plain");

  const small = blank(200, 400, [255, 255, 255]);
  rect(small, 60, 50, 140, 350, GLASS);
  assertEquals(await code(small), "too_small");

  const box = blank(1000, 1000, [255, 255, 255]);
  rect(box, 200, 200, 800, 800, GLASS);
  assertEquals(await code(box), "not_a_bottle");

  assertEquals(await code(blank(600, 1000, [255, 255, 255])), "not_a_bottle");
});

Deno.test("a huge picture is refused from its header, and junk is refused", async () => {
  const png = new Uint8Array(40);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(png.buffer).setUint32(16, 10000);
  new DataView(png.buffer).setUint32(20, 10000);
  assertEquals(imageSize(png), { width: 10000, height: 10000 });
  assertEquals(
    (await assertRejects(() => makeStudio(png), StudioError)).code,
    "too_big",
  );
  new DataView(png.buffer).setUint32(16, 600);
  new DataView(png.buffer).setUint32(20, 1000);
  assertEquals(
    (await assertRejects(() => makeStudio(png), StudioError)).code,
    "unsupported",
    "a broken file",
  );
  assertEquals(
    (await assertRejects(() => makeStudio(new Uint8Array(50)), StudioError))
      .code,
    "unsupported",
  );
});
