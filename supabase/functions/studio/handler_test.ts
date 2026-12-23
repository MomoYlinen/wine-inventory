import { assertEquals } from "@std/assert";
import { decodeImage, encodeWebp } from "./codecs.ts";
import { handleStudio } from "./handler.ts";

const KEY = "service-key";
const post = (body: Uint8Array, key = KEY) =>
  new Request("http://x/studio", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: body.slice().buffer,
  });

/** A dark bottle, 160 × 600, on white. */
async function shopPhoto(): Promise<Uint8Array> {
  const width = 400, height = 700;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 50; y < 650; y++) {
    for (let x = 120; x < 280; x++) {
      data.set([30, 50, 35, 255], (y * width + x) * 4);
    }
  }
  return await encodeWebp({ data, width, height }, 100);
}

Deno.test("answers with the preview and the finished photo", async () => {
  const res = await handleStudio(post(await shopPhoto()), KEY);
  assertEquals(res.status, 200);
  const b = new Uint8Array(await res.arrayBuffer());
  const n = new DataView(b.buffer).getUint32(0);
  const preview = await decodeImage(b.subarray(4, 4 + n));
  const photo = await decodeImage(b.subarray(4 + n));
  assertEquals([preview.width, preview.height], [400, 550]);
  assertEquals([photo.width, photo.height], [800, 1100]);
});

Deno.test("says why a picture can't be used", async () => {
  const res = await handleStudio(post(new Uint8Array(100)), KEY);
  assertEquals([res.status, await res.json()], [422, { error: "unsupported" }]);
  const big = await handleStudio(
    post(new Uint8Array(3 * 1024 * 1024 + 1)),
    KEY,
  );
  assertEquals([big.status, await big.json()], [422, { error: "too_big" }]);
});

Deno.test("only our own functions may call it", async () => {
  const photo = await shopPhoto();
  for (const key of ["", "service-kez", "service-key2", "service"]) {
    assertEquals((await handleStudio(post(photo, key), KEY)).status, 401);
  }
  assertEquals(
    (await handleStudio(post(photo, ""), "")).status,
    401,
    "no key set: closed, not open",
  );
  assertEquals(
    (await handleStudio(new Request("http://x/studio"), KEY)).status,
    405,
  );
});
