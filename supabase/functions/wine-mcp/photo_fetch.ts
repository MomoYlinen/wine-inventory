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

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? "");
  }
  return out;
}

export function findImageUrl(html: string, pageUrl: string): string | null {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]));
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

/** A fetch failure code (see top of file) plus a short human-readable reason, e.g. "HTTP 403 from shop.example". */
export class PhotoError extends Error {
  constructor(code: string, readonly detail?: string) {
    super(code);
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "?";
  }
};

async function get(url: string, fetchFn: typeof fetch): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedUrl(current)) throw new PhotoError("url_not_allowed", hostOf(current));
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
    } catch (e) {
      const why = (e as Error)?.name === "TimeoutError" ? "timed out" : "network error";
      throw new PhotoError("fetch_failed", `${why} at ${hostOf(current)}`);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel();
      if (!loc) throw new PhotoError("fetch_failed", `redirect without target at ${hostOf(current)}`);
      current = new URL(loc, current).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new PhotoError("fetch_failed", `HTTP ${res.status} from ${hostOf(current)}`);
    }
    return res;
  }
  throw new PhotoError("fetch_failed", `too many redirects from ${hostOf(url)}`);
}

async function readLimited(res: Response, limit: number, code: string): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > limit) {
    await res.body?.cancel();
    throw new PhotoError(code, `${Math.round(len / 1048576)} MB`);
  }
  if (!res.body) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new PhotoError(code, `over ${Math.round(limit / 1048576)} MB`);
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

async function asImage(res: Response): Promise<{ bytes: Uint8Array; contentType: string }> {
  const type = mediaType(res);
  if (!type.startsWith("image/") && type !== "application/octet-stream") {
    await res.body?.cancel();
    throw new PhotoError("not_an_image", `${type || "no type"} from ${hostOf(res.url)}`);
  }
  const bytes = await readLimited(res, MAX_BYTES, "image_too_large");
  const real = sniffImageType(bytes);
  if (!real) throw new PhotoError("not_an_image", `${type} that isn't JPEG/PNG/WebP/AVIF from ${hostOf(res.url)}`);
  return { bytes, contentType: real };
}

export async function fetchPhoto(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const res = await get(url, fetchFn);
  const type = mediaType(res);
  if (type === "text/html" || type === "application/xhtml+xml") {
    const html = new TextDecoder().decode(await readLimited(res, MAX_HTML_BYTES, "fetch_failed"));
    const imageUrl = findImageUrl(html, res.url || url);
    if (!imageUrl) throw new PhotoError("no_image_found", `no product image on ${hostOf(res.url || url)}`);
    return asImage(await get(imageUrl, fetchFn));
  }
  return asImage(res);
}
