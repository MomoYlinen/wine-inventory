import { assert, assertEquals, assertRejects } from "@std/assert";
import { fetchPhoto, fetchPhotos, findImageUrl, findImageUrls, isAllowedUrl } from "./photo_fetch.ts";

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
      "http://localhost./x",
      "http://metadata.google.internal./",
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
const MAGIC: Record<string, number[]> = {
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  "image/avif": [0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
};
const bytesOf = (type: string, size: number) => {
  const b = new Uint8Array(Math.max(size, 16));
  b.set(MAGIC[type] ?? []);
  return b;
};
const img = (type: string, size = 16, extra: Record<string, string> = {}) => () =>
  new Response(bytesOf(type, size), { headers: { "content-type": type, ...extra } });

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

Deno.test("fetchPhoto: a caller can ask for a lower size limit", async () => {
  const f = fakeFetch({
    "https://cdn.example/big.jpg": img("image/jpeg", 4, { "content-length": String(4 * 1024 * 1024) }),
  });
  await assertRejects(
    () => fetchPhoto("https://cdn.example/big.jpg", f as typeof fetch, 3 * 1024 * 1024),
    Error,
    "image_too_large",
  );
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

Deno.test("fetchPhoto: image header but bytes are not an image → not_an_image", async () => {
  const f = fakeFetch({
    "https://cdn.example/fake.jpg": () => new Response(new Uint8Array(32), { headers: { "content-type": "image/jpeg" } }),
  });
  await assertRejects(() => fetchPhoto("https://cdn.example/fake.jpg", f as typeof fetch), Error, "not_an_image");
});

Deno.test("fetchPhoto: the real type comes from the bytes, not the header", async () => {
  const f = fakeFetch({
    "https://cdn.example/mislabelled.jpg": () =>
      new Response(bytesOf("image/png", 32), { headers: { "content-type": "image/jpeg" } }),
  });
  const r = await fetchPhoto("https://cdn.example/mislabelled.jpg", f as typeof fetch);
  assertEquals(r.contentType, "image/png");
});

Deno.test("fetchPhoto does not ask servers for AVIF", async () => {
  let accept = "";
  const f = ((input: string | URL | Request, init?: RequestInit) => {
    accept = new Headers(init?.headers).get("accept") ?? "";
    return Promise.resolve(img("image/jpeg")());
  }) as typeof fetch;
  await fetchPhoto("https://cdn.example/b.jpg", f);
  assertEquals(accept.includes("avif"), false);
});

const ld = (v: unknown) => `<script type="application/ld+json">${JSON.stringify(v)}</script>`;
const PAGE = "https://shop.example/w";

Deno.test("findImageUrls: the product's own picture first, then the page's preview pictures", () => {
  const found = findImageUrls(
    '<meta property="og:image" content="/og.jpg"><meta name="twitter:image" content="/tw.jpg">' +
      ld({ "@type": "Organization", logo: "/logo.png", image: "/office.jpg" }) +
      ld({ "@graph": [{ "@type": "WebPage" }, { "@type": "Product", image: ["/p1.jpg", "/p2.jpg"] }] }),
    PAGE,
  );
  assertEquals(found, ["p1", "p2", "og", "tw"].map((n) => `https://shop.example/${n}.jpg`));
});

Deno.test("findImageUrls reads every way a product names its picture, and survives broken data", () => {
  const image = (v: unknown) => findImageUrls(ld({ "@type": ["Product", "Thing"], image: v }), PAGE);
  assertEquals(image("/a.jpg"), ["https://shop.example/a.jpg"]);
  assertEquals(image({ "@type": "ImageObject", url: "/a.jpg" }), ["https://shop.example/a.jpg"]);
  assertEquals(image([{ contentUrl: "/a.jpg" }]), ["https://shop.example/a.jpg"]);
  assertEquals(image(42), []);
  assertEquals(findImageUrls('<script type="application/ld+json">{oops</script>', PAGE), []);
});

Deno.test("findImageUrls asks for the full-size original before the shrunken version", () => {
  const og = (u: string) => findImageUrls(`<meta property="og:image" content="${u}">`, PAGE);
  assertEquals(og("https://c.example/b.png?optimize=high&amp;fit=bounds&amp;height=265&amp;width=265&amp;v=7"), [
    "https://c.example/b.png?v=7",
    "https://c.example/b.png?optimize=high&fit=bounds&height=265&width=265&v=7",
  ]);
  assertEquals(og("https://c.example/b-600x600.jpg"), ["https://c.example/b.jpg", "https://c.example/b-600x600.jpg"]);
  assertEquals(og("https://c.example/b_600x.jpg"), ["https://c.example/b.jpg", "https://c.example/b_600x.jpg"]);
  assertEquals(og("https://c.example/b.jpg?v=7"), ["https://c.example/b.jpg?v=7"]);
});

Deno.test("findImageUrls gives at most four addresses, each once", () => {
  const found = findImageUrls(
    ld({ "@type": "Product", image: ["/1.jpg", "/1.jpg", "/2.jpg", "/3.jpg", "/4.jpg", "/5.jpg"] }),
    PAGE,
  );
  assertEquals(found.length, 4);
  assertEquals(new Set(found).size, 4);
});

const all = async (f: unknown, url = PAGE) => {
  const out: string[] = [];
  for await (const p of fetchPhotos(url, f as typeof fetch, 1000)) out.push(p.contentType);
  return out;
};

Deno.test("fetchPhotos gives a page's pictures one by one and skips those that fail", async () => {
  const f = fakeFetch({
    [PAGE]: html(ld({ "@type": "Product", image: ["/gone.jpg", "http://10.0.0.1/a.jpg", "/a.png", "/b.jpg"] })),
    "https://shop.example/a.png": img("image/png"),
    "https://shop.example/b.jpg": img("image/jpeg"),
  });
  assertEquals(await all(f), ["image/png", "image/jpeg"]);
});

Deno.test("fetchPhotos: only asks for the next picture when it is wanted", async () => {
  const asked: string[] = [];
  const f = fakeFetch({
    [PAGE]: html(ld({ "@type": "Product", image: ["/a.jpg", "/b.jpg"] })),
    "https://shop.example/a.jpg": img("image/jpeg"),
    "https://shop.example/b.jpg": img("image/jpeg"),
  });
  const seen = ((u: string) => {
    asked.push(u);
    return f(u);
  }) as unknown as typeof fetch;
  for await (const _ of fetchPhotos(PAGE, seen, 1000)) break;
  assertEquals(asked, [PAGE, "https://shop.example/a.jpg"]);
});

Deno.test("fetchPhotos takes a direct picture address, and says why nothing came", async () => {
  assertEquals(await all(fakeFetch({ [PAGE]: img("image/webp") })), ["image/webp"]);
  await assertRejects(() => all(fakeFetch({})), Error, "fetch_failed");
  await assertRejects(() => all(fakeFetch({ [PAGE]: html("<p>hi</p>") })), Error, "no_image_found");
  const big = fakeFetch({
    [PAGE]: html(ld({ "@type": "Product", image: "/a.jpg" })),
    "https://shop.example/a.jpg": img("image/jpeg", 5000),
  });
  await assertRejects(() => all(big), Error, "image_too_large");
});

Deno.test("a page built to be slow is read in one pass: the server has 2 s of computing time", () => {
  const n = 3_000_000; // the largest page that is read
  const product = (image: string[]) =>
    `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", image })}</script>`;
  const pages = {
    "one product with one picture over and over": product(Array(Math.floor(n / 28)).fill("https://x.example/1.jpg")),
    "one product with broken addresses": product(Array(Math.floor(n / 14)).fill("https://[").map((u, i) => u + i)),
    "endless small tags": "<meta a=b>".repeat(n / 10),
    "tags that never end": "<meta property=".repeat(n / 15),
    "script tags that never end": "<script type=application/ld+json ".repeat(n / 33),
    "scripts that never end": '<script type="application/ld+json">'.repeat(n / 35),
    "a tag of one long word": `<meta ${"a".repeat(n)}>`,
    "a tag of spaces": `<meta a${" ".repeat(n)}>`,
    "one product with endless pictures": product(
      Array.from({ length: n / 30 }, (_, i) => `https://x.example/${i}.jpg`),
    ),
  };
  for (const [name, html] of Object.entries(pages)) {
    const began = performance.now();
    assert(findImageUrls(html, "https://x.example/").length <= 4);
    const ms = performance.now() - began;
    assert(ms < 300, `${name}: ${ms.toFixed(0)} ms`);
  }
});

Deno.test("findImageUrls reads tags in any case, over several lines, after a broken one", () => {
  const html = `<META
    content='https://x.example/a.jpg'
    Property="og:image" />
    <SCRIPT type='application/ld+json'>{broken</SCRIPT>
    <script async type="application/ld+json">{"@type":"Product","image":"/b.jpg"}</script>`;
  assertEquals(findImageUrls(html, "https://x.example/w"), ["https://x.example/b.jpg", "https://x.example/a.jpg"]);
});

Deno.test("a site that stalls, hangs up or sends nonsense is just a site that failed", async () => {
  const body = (stream: UnderlyingSource) =>
    new Response(new ReadableStream(stream), { headers: { "content-type": "text/html" } });
  const broken: Record<string, () => Response> = {
    "too slow": () => body({ pull: (c) => c.error(new DOMException("slow", "TimeoutError")) }),
    "cut off": () => body({ pull: (c) => c.error(new TypeError("connection reset")) }),
    "bad redirect": () => new Response(null, { status: 302, headers: { location: "https://[" } }),
  };
  for (const [name, res] of Object.entries(broken)) {
    const f = (() => Promise.resolve(res())) as unknown as typeof fetch;
    const run = async () => {
      for await (const _ of fetchPhotos("https://shop.example/w", f));
    };
    await assertRejects(run, Error, "fetch_failed", name);
  }
});
