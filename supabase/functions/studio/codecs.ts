// Reading and writing pictures (jSquash, WebAssembly). Each codec is started the first time it is needed.
import { decodeBase64 } from "@std/encoding/base64";
import decodeJpeg, { init as initJpeg } from "@jsquash/jpeg/decode.js";
import decodePng, { init as initPng } from "@jsquash/png/decode.js";
import decodeWebp, { init as initWebpDec } from "@jsquash/webp/decode.js";
import encodeWebpRaw, { init as initWebpEnc } from "@jsquash/webp/encode.js";
import { JPEG_DEC, PNG, WEBP_DEC, WEBP_ENC } from "./codecs_wasm.ts";
import { sniffImageType } from "../wine-mcp/photo_fetch.ts";

/** Pixels as RGBA, 8 bits each, colour not multiplied by alpha. */
export interface Img {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const compile = (text: string) => new WebAssembly.Module(decodeBase64(text));

const once = (start: () => Promise<unknown>) => {
  let started: Promise<unknown> | undefined;
  return () => started ??= start();
};
const jpegReady = once(async () => await initJpeg(compile(JPEG_DEC)));
const pngReady = once(async () => await initPng(compile(PNG)));
const webpDecReady = once(async () => await initWebpDec(compile(WEBP_DEC)));
const webpEncReady = once(async () => await initWebpEnc(compile(WEBP_ENC)));

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    // SOF0–SOF15 carry the size; C4, C8 and CC are other segments in the same range.
    if (
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      return {
        height: b[i + 5] << 8 | b[i + 6],
        width: b[i + 7] << 8 | b[i + 8],
      };
    }
    i += 2 + (b[i + 2] << 8 | b[i + 3]);
  }
  return null;
}

function webpSize(b: Uint8Array): { width: number; height: number } | null {
  const form = String.fromCharCode(...b.subarray(12, 16));
  if (form === "VP8X") {
    return {
      width: 1 + (b[24] | b[25] << 8 | b[26] << 16),
      height: 1 + (b[27] | b[28] << 8 | b[29] << 16),
    };
  }
  if (form === "VP8 ") {
    return {
      width: (b[26] | b[27] << 8) & 0x3fff,
      height: (b[28] | b[29] << 8) & 0x3fff,
    };
  }
  if (form === "VP8L") {
    return {
      width: 1 + ((b[22] & 0x3f) << 8 | b[21]),
      height: 1 + ((b[24] & 0x0f) << 10 | b[23] << 2 | b[22] >> 6),
    };
  }
  return null;
}

/** Width and height from the file's header, without decoding it; null when they can't be read. */
export function imageSize(
  b: Uint8Array,
): { width: number; height: number } | null {
  const type = sniffImageType(b);
  if (b.length < 30) return null;
  if (type === "image/png") {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (type === "image/jpeg") return jpegSize(b);
  if (type === "image/webp") return webpSize(b);
  return null;
}

/** Decodes a JPEG, PNG or WebP. Throws for anything else, and for a broken file. */
export async function decodeImage(b: Uint8Array): Promise<Img> {
  const file = b.slice().buffer;
  switch (sniffImageType(b)) {
    case "image/jpeg":
      await jpegReady();
      return await decodeJpeg(file) as Img;
    case "image/png":
      await pngReady();
      return await decodePng(file) as Img;
    case "image/webp":
      await webpDecReady();
      return await decodeWebp(file) as Img;
    default:
      throw new Error("unsupported");
  }
}

/** `method` 0–6: less computing or a smaller file. 2 takes a third less time than the usual 4 for a tenth more bytes. */
export async function encodeWebp(
  img: Img,
  quality = 90,
  method = 2,
): Promise<Uint8Array> {
  await webpEncReady();
  return new Uint8Array(
    await encodeWebpRaw(img as unknown as ImageData, { quality, method }),
  );
}
