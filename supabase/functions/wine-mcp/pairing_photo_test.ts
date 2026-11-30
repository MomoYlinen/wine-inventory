import { assertEquals } from "@std/assert";
import { checkPhoto, MAX_PHOTO_BYTES } from "./pairing_photo.ts";

/** A JPEG-start base64 string that decodes to exactly `bytes` bytes. */
function jpeg(bytes: number): string {
  const full = Math.floor(bytes / 3) * 3;
  const rest = bytes - full;
  const body = "/9j/" + "A".repeat((full / 3) * 4 - 4);
  if (rest === 0) return body;
  return body + (rest === 1 ? "AA==" : "AAA=");
}

Deno.test("no photo given is null", () => {
  assertEquals(checkPhoto(undefined), null);
  assertEquals(checkPhoto(null), null);
});

Deno.test("a JPEG-start base64 string is accepted as it is", () => {
  const s = "/9j/" + "A".repeat(400);
  assertEquals(checkPhoto(s), s);
});

Deno.test("anything else is refused", () => {
  const refused: unknown[] = [
    42,
    {},
    "",
    "iVBORw0KGgo=",
    "data:image/jpeg;base64,/9j/AAAA",
    "/9j/AA AA",
    "/9j/AAAA\nAAAA",
    "/9j/AAA",
    "/9j/AAAAA",
    "/9j/A=AA",
    "/9j/AAA===",
    "/9j/AA-_",
  ];
  for (const v of refused) assertEquals(checkPhoto(v), undefined, String(v));
});

Deno.test("the decoded size decides: 500,000 bytes pass, 500,001 do not", () => {
  assertEquals(MAX_PHOTO_BYTES, 500_000);
  for (const bytes of [499_999, 500_000]) {
    const s = jpeg(bytes);
    assertEquals(checkPhoto(s), s, `${bytes}`);
  }
  for (const bytes of [500_001, 500_002, 600_000]) {
    assertEquals(checkPhoto(jpeg(bytes)), undefined, `${bytes}`);
  }
});
