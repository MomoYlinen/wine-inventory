// Fetch a bottle photo from a web page or direct image link, with safety limits.
// Errors are thrown as Error(<code>): url_not_allowed, no_image_found, not_an_image,
// image_too_large, fetch_failed.

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;
/** Identify an image by its first bytes; the server's content-type header is not trusted. */
export function sniffImageType(b: Uint8Array): string | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (at(4, 0x66, 0x74, 0x79, 0x70) && (at(8, 0x61, 0x76, 0x69, 0x66) || at(8, 0x61, 0x76, 0x69, 0x73))) {
    return "image/avif";
  }
  return null;
}

function isPrivateIPv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127);
}

export function isAllowedUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return false;
  if (host === "localhost" || /\.(localhost|local|internal|lan|home|arpa)$/.test(host)) return false;
  if (host.includes(":")) {
    // IPv6 literal: allow only global unicast (2000::/3), and never IPv4-mapped.
    return /^[23][0-9a-f]{0,3}:/.test(host) && !host.includes("::ffff:");
  }
  if (/^\d+(\.\d+){3}$/.test(host)) return !isPrivateIPv4(host);
  return host.includes(".");
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * The `<name …>` tags of a page, each with the position after it. Goes through the page once whatever is on
 * it: a pattern like /<meta[^>]*>/g starts over at every tag that never ends, which takes seconds on a big page.
 */
function* tags(html: string, name: string): Generator<{ tag: string; end: number }> {
  const open = new RegExp(`<${name}\\b`, "gi");
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const close = html.indexOf(">", open.lastIndex);
    if (close < 0) return;
    open.lastIndex = close + 1;
    yield { tag: html.slice(m.index, close + 1), end: close + 1 };
  }
}
/** The attributes of a page's first tags of one kind; real pages have far fewer than this. */
function tagAttrs(html: string, name: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const { tag } of tags(html, name)) {
    if (out.push(attrs(tag)) >= 500) break;
  }
  return out;
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  // the lookbehind keeps a long word from being tried again from each of its letters
  for (const m of tag.matchAll(/(?<![a-zA-Z:-])([a-zA-Z:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? "");
  }
  return out;
}

export function findImageUrl(html: string, pageUrl: string): string | null {
  const metas = tagAttrs(html, "meta");
  const links = tagAttrs(html, "link");
  const meta = (key: string) =>
    metas.find((a) => (a.property ?? a.name ?? "").toLowerCase() === key && a.content)?.content;
  const candidate = meta("og:image") ?? meta("og:image:secure_url") ?? meta("og:image:url") ??
    meta("twitter:image") ?? meta("twitter:image:src") ??
    links.find((a) => (a.rel ?? "").toLowerCase() === "image_src" && a.href)?.href;
  if (!candidate) return null;
  try {
    return new URL(candidate.trim(), pageUrl).href;
  } catch {
    return null;
  }
}

/** At most this many picture addresses are tried per page. */
const MAX_PICTURES = 4;
const SIZE_PARAM = /^(w|h|width|height|size|resize|canvas|sw|sh|wid|hei|imwidth|imheight)$/i;
const SHRINK_PARAM = /^(fit|crop|quality|q|optimize|format|fm|auto|dpr|scale)$/i;

/** The address of the full-size picture behind a shrunken one, or null when it doesn't look shrunken. */
function fullSize(url: string): string | null {
  const u = new URL(url);
  const names = [...new Set(u.searchParams.keys())];
  if (names.some((n) => SIZE_PARAM.test(n))) {
    for (const n of names) if (SIZE_PARAM.test(n) || SHRINK_PARAM.test(n)) u.searchParams.delete(n);
  }
  // WordPress "-600x600.jpg", Shopify "_600x600.jpg" and "_600x.jpg"
  u.pathname = u.pathname.replace(/(-\d{2,4}x\d{2,4}|_\d{2,4}x(\d{2,4})?)(\.[a-z]+)$/i, "$3");
  return u.href === new URL(url).href ? null : u.href;
}

/** The first pictures a page's structured data gives for a product, each once. */
function productImages(html: string): Set<string> {
  const out = new Set<string>();
  const enough = () => out.size >= 20;
  const take = (v: unknown): void => {
    if (enough()) return;
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) v.forEach(take);
    else if (typeof v === "object" && v !== null) {
      const o = v as Record<string, unknown>;
      take(typeof o.contentUrl === "string" ? o.contentUrl : typeof o.url === "string" ? o.url : undefined);
    }
  };
  const walk = (v: unknown, depth: number): void => {
    if (enough() || depth > 6 || typeof v !== "object" || v === null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Record<string, unknown>;
    if ([o["@type"]].flat().includes("Product")) take(o.image);
    for (const [k, x] of Object.entries(o)) if (k !== "image") walk(x, depth + 1);
  };
  const close = /<\/script/gi;
  for (const { tag, end } of tags(html, "script")) {
    if (enough()) break;
    if (end < close.lastIndex || !/application\/ld\+json/i.test(tag)) continue;
    close.lastIndex = end;
    const m = close.exec(html);
    if (!m) break;
    try {
      walk(JSON.parse(html.slice(end, m.index)), 0);
    } catch { /* broken data on the page */ }
  }
  return out;
}

/**
 * The addresses to try for a page's bottle photo, best first: the product's own pictures, then the ones
 * meant for link previews; for each, the full-size original before a shrunken version.
 */
export function findImageUrls(html: string, pageUrl: string): string[] {
  const metas = tagAttrs(html, "meta");
  const meta = (key: string) =>
    metas.find((a) => (a.property ?? a.name ?? "").toLowerCase() === key && a.content)?.content;
  const out: string[] = [];
  for (const raw of [...productImages(html), findImageUrl(html, pageUrl), meta("twitter:image")]) {
    if (out.length >= MAX_PICTURES) break;
    if (!raw) continue;
    let url: string;
    try {
      url = new URL(raw.trim(), pageUrl).href;
    } catch {
      continue;
    }
    for (const u of [fullSize(url), url]) if (u && !out.includes(u)) out.push(u);
  }
  return out.slice(0, MAX_PICTURES);
}

async function get(url: string, fetchFn: typeof fetch): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedUrl(current)) throw new Error("url_not_allowed");
    let res: Response;
    try {
      res = await fetchFn(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; WineInventory/1.0)",
          accept: "text/html,application/xhtml+xml,image/jpeg,image/png,image/webp;q=0.9,*/*;q=0.5",
        },
      });
    } catch {
      throw new Error("fetch_failed");
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc || !URL.canParse(loc, current)) throw new Error("fetch_failed");
      current = new URL(loc, current).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error("fetch_failed");
    }
    return res;
  }
  throw new Error("fetch_failed");
}

async function readLimited(res: Response, limit: number, code: string): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > limit) {
    await res.body?.cancel().catch(() => {});
    throw new Error(code);
  }
  if (!res.body) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  while (true) {
    // the site may also stop in the middle, or be too slow for the time limit
    const { done, value } = await reader.read().catch(() => {
      throw new Error("fetch_failed");
    });
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error(code);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

const mediaType = (res: Response) => (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

async function asImage(res: Response, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string }> {
  const type = mediaType(res);
  if (!type.startsWith("image/") && type !== "application/octet-stream") {
    await res.body?.cancel().catch(() => {});
    throw new Error("not_an_image");
  }
  const bytes = await readLimited(res, maxBytes, "image_too_large");
  const real = sniffImageType(bytes);
  if (!real) throw new Error("not_an_image");
  return { bytes, contentType: real };
}

export async function fetchPhoto(
  url: string,
  fetchFn: typeof fetch = fetch,
  maxBytes: number = MAX_BYTES,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const res = await get(url, fetchFn);
  const type = mediaType(res);
  if (type === "text/html" || type === "application/xhtml+xml") {
    const html = new TextDecoder().decode(await readLimited(res, MAX_HTML_BYTES, "fetch_failed"));
    const imageUrl = findImageUrl(html, res.url || url);
    if (!imageUrl) throw new Error("no_image_found");
    return asImage(await get(imageUrl, fetchFn), maxBytes);
  }
  return asImage(res, maxBytes);
}

/**
 * The pictures behind a page or a direct link, one at a time, so that the caller can stop at the first good
 * one. A picture that fails is skipped; when none came at all, the last reason is thrown.
 */
export async function* fetchPhotos(
  url: string,
  fetchFn: typeof fetch = fetch,
  maxBytes: number = MAX_BYTES,
): AsyncGenerator<{ bytes: Uint8Array; contentType: string }> {
  const res = await get(url, fetchFn);
  const type = mediaType(res);
  if (type !== "text/html" && type !== "application/xhtml+xml") {
    yield await asImage(res, maxBytes);
    return;
  }
  const html = new TextDecoder().decode(await readLimited(res, MAX_HTML_BYTES, "fetch_failed"));
  let why: unknown = new Error("no_image_found");
  let any = false;
  for (const imageUrl of findImageUrls(html, res.url || url)) {
    let photo: { bytes: Uint8Array; contentType: string };
    try {
      photo = await asImage(await get(imageUrl, fetchFn), maxBytes);
    } catch (e) {
      why = e;
      continue;
    }
    any = true;
    yield photo;
  }
  if (!any) throw why;
}
