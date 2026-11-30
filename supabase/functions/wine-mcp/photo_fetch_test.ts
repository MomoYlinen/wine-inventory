import { assertEquals, assertRejects } from "@std/assert";
import { fetchPhoto, findImageUrl, isAllowedUrl } from "./photo_fetch.ts";

Deno.test("isAllowedUrl accepts public https", () => {
  assertEquals(isAllowedUrl("https://shop.example/w"), true);
});

Deno.test("isAllowedUrl rejects local, private and non-http addresses", () => {
  for (
    const u of [
      "http://localhost/x",
      "http://127.0.0.1/",
      "http://10.1.2.3/",
      "http://192.168.1.1/",
      "http://169.254.169.254/",
      "http://[::1]/",
      "ftp://x/",
      "http://100.64.0.1/",
      "http://printer.local/",
      "http://[fd00::1]/",
    ]
  ) assertEquals(isAllowedUrl(u), false, u);
});

Deno.test("findImageUrl resolves a relative og:image", () => {
  assertEquals(
    findImageUrl('<meta property="og:image" content="/img/b.jpg">', "https://shop.example/wine/1"),
    "https://shop.example/img/b.jpg",
  );
});

Deno.test("findImageUrl falls back to twitter:image", () => {
  assertEquals(
    findImageUrl('<meta name="twitter:image" content="https://cdn.example/t.png">', "https://shop.example/"),
    "https://cdn.example/t.png",
  );
});

Deno.test("findImageUrl returns null without image tags", () => {
  assertEquals(findImageUrl("<html><title>x</title></html>", "https://shop.example/"), null);
});

type Route = (url: string) => Response;
const fakeFetch = (routes: Record<string, Route>) => (input: string | URL | Request) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const r = routes[url];
  return Promise.resolve(r ? r(url) : new Response("nope", { status: 404 }));
};
const html = (body: string) => () => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
const img = (type: string, size = 8, extra: Record<string, string> = {}) => () =>
  new Response(new Uint8Array(size), { headers: { "content-type": type, ...extra } });

Deno.test("fetchPhoto follows a page's og:image to a jpeg", async () => {
  const f = fakeFetch({
    "https://shop.example/w": html('<meta property="og:image" content="https://cdn.example/b.jpg">'),
    "https://cdn.example/b.jpg": img("image/jpeg", 16),
  });
  const r = await fetchPhoto("https://shop.example/w", f as typeof fetch);
  assertEquals(r.contentType, "image/jpeg");
  assertEquals(r.bytes.length, 16);
});

Deno.test("fetchPhoto: page without an image → no_image_found", async () => {
  const f = fakeFetch({ "https://shop.example/w": html("<p>hi</p>") });
  await assertRejects(() => fetchPhoto("https://shop.example/w", f as typeof fetch), Error, "no_image_found");
});

Deno.test("fetchPhoto: pdf → not_an_image", async () => {
  const f = fakeFetch({ "https://shop.example/a.pdf": img("application/pdf") });
  await assertRejects(() => fetchPhoto("https://shop.example/a.pdf", f as typeof fetch), Error, "not_an_image");
});

Deno.test("fetchPhoto: 11 MB content-length → image_too_large", async () => {
  const f = fakeFetch({
    "https://cdn.example/big.jpg": img("image/jpeg", 4, { "content-length": String(11 * 1024 * 1024) }),
  });
  await assertRejects(() => fetchPhoto("https://cdn.example/big.jpg", f as typeof fetch), Error, "image_too_large");
});

Deno.test("fetchPhoto: redirect into a private network → url_not_allowed", async () => {
  const f = fakeFetch({
    "https://shop.example/r": () => new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } }),
  });
  await assertRejects(() => fetchPhoto("https://shop.example/r", f as typeof fetch), Error, "url_not_allowed");
});

Deno.test("fetchPhoto: og:image on loopback → url_not_allowed", async () => {
  const f = fakeFetch({
    "https://shop.example/w": html('<meta property="og:image" content="http://127.0.0.1/a.jpg">'),
  });
  await assertRejects(() => fetchPhoto("https://shop.example/w", f as typeof fetch), Error, "url_not_allowed");
});
