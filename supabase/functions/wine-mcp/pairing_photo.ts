// The photo of a chat message: one base64 JPEG, checked by its text alone (never decoded here).

/** The most JPEG bytes the server takes in one message, after decoding. */
export const MAX_PHOTO_BYTES = 500_000;

/** Base64 characters, at most two `=` at the very end, and the JPEG signature FF D8 FF ("/9j/"). */
const BASE64_JPEG = /^\/9j\/[A-Za-z0-9+/]*={0,2}$/;

/** `null` when no photo was given, the string itself when it is a JPEG of an allowed size, else `undefined`. */
export function checkPhoto(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  if (v.length % 4 !== 0 || !BASE64_JPEG.test(v)) return undefined;
  const padding = v.endsWith("==") ? 2 : v.endsWith("=") ? 1 : 0;
  return (v.length / 4) * 3 - padding <= MAX_PHOTO_BYTES ? v : undefined;
}
