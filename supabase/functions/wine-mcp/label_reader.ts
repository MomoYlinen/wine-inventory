// Read a wine-label photo with the Anthropic Messages API (vision + web search for a shop price
// and a page with a bottle photo).
// parseLabelResponse is pure; readLabel does the HTTP calls through an injected fetch.
// Errors are thrown as Error('reader_failed').
import { encodeBase64 } from "@std/encoding/base64";
import { isAllowedUrl } from "./photo_fetch.ts";

export const LABEL_MODEL = "claude-sonnet-5-5";
export const CONFIDENCE_MIN = 0.6;

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2026-10-21";
const TIMEOUT_MS = 45_000;
const MAX_CONTINUATIONS = 2;
const COLORS = [
  "red",
  "white",
  "rosé",
  "sparkling",
  "sweet",
  "orange",
] as const;

export interface WineDraft {
  producer: string;
  name?: string;
  vintage?: number;
  color: (typeof COLORS)[number];
  country?: string;
  region?: string;
  appellation?: string;
  grapes?: { grape: string; percent?: number }[];
  abv?: number;
  style?: string;
  drink_from?: number;
  drink_until?: number;
  pairings?: string[];
  description?: string;
}
export interface RefPriceFields {
  ref_price: number;
  ref_price_currency: "EUR";
  ref_price_source: "alko" | "tallink_silja";
  ref_price_url: string;
  ref_price_checked_at: string;
  /** The vintage the shop's page states; missing when it states none. */
  ref_price_vintage?: number;
}
/** A rectangle as fractions (0–1) of the photo's width and height. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type LabelResult =
  | {
    status: "read";
    wine: WineDraft;
    price: RefPriceFields | null;
    /** A page whose main picture is a clean bottle photo of this wine, when the model found one. */
    photoPageUrl: string | null;
    /** Where the label sits in the member's photo, when the model could tell. */
    labelBox: Box | null;
  }
  | { status: "unreadable" };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (
  v: unknown,
) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (
  v: unknown,
) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** A whole number within [min, max], else undefined (out-of-range values are dropped, not clamped). */
const wholeIn = (v: unknown, min: number, max: number) => {
  const n = num(v);
  return n !== undefined && Number.isInteger(n) && n >= min && n <= max
    ? n
    : undefined;
};
const within = (v: unknown, min: number, max: number) => {
  const n = num(v);
  return n !== undefined && n >= min && n <= max ? n : undefined;
};

function cleanDraft(i: Obj, today: string): WineDraft | null {
  const producer = str(i.producer);
  const color = COLORS.find((c) => c === i.color);
  if (!producer || !color) return null;
  const wine: WineDraft = { producer, color };
  for (
    const k of [
      "name",
      "country",
      "region",
      "appellation",
      "style",
      "description",
    ] as const
  ) {
    const v = str(i[k]);
    if (v !== undefined) wine[k] = v;
  }
  const nextYear = Number(today.slice(0, 4)) + 1;
  const numbers = {
    vintage: wholeIn(i.vintage, 1900, nextYear),
    abv: within(i.abv, 0, 25),
    drink_from: wholeIn(i.drink_from, 1900, 2200),
    drink_until: wholeIn(i.drink_until, 1900, 2200),
  };
  for (const [k, v] of Object.entries(numbers)) {
    if (v !== undefined) wine[k as keyof typeof numbers] = v;
  }
  if (Array.isArray(i.pairings)) {
    const p = i.pairings.map(str).filter((s): s is string => s !== undefined);
    if (p.length) wine.pairings = p;
  }
  if (Array.isArray(i.grapes)) {
    const g: { grape: string; percent?: number }[] = [];
    for (const x of i.grapes) {
      const grape = isObj(x) ? str(x.grape) : undefined;
      if (!grape) continue;
      const percent = within((x as Obj).percent, 0, 100);
      g.push(percent === undefined ? { grape } : { grape, percent });
    }
    if (g.length) wine.grapes = g;
  }
  return wine;
}

/** Exact host or a subdomain of it (never a look-alike such as alko.fi.evil.example). */
const onDomain = (host: string, domain: string) =>
  host === domain || host.endsWith("." + domain);

function cleanPrice(i: Obj, today: string): RefPriceFields | null {
  const raw = num(i.price_eur);
  if (
    raw === undefined || raw <= 0 || raw > 100000 ||
    typeof i.price_url !== "string"
  ) {
    return null;
  }
  const eur = Math.round(raw * 100) / 100;
  if (eur <= 0) return null;
  let u: URL;
  try {
    u = new URL(i.price_url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  const source = onDomain(host, "alko.fi")
    ? "alko"
    : onDomain(host, "tallink.com") || onDomain(host, "tallinksilja.com")
    ? "tallink_silja"
    : null;
  if (!source) return null;
  const vintage = wholeIn(i.price_vintage, 1900, Number(today.slice(0, 4)) + 1);
  return {
    ref_price: eur,
    ref_price_currency: "EUR",
    ref_price_source: source,
    ref_price_url: u.href,
    ref_price_checked_at: today,
    ...(vintage === undefined ? {} : { ref_price_vintage: vintage }),
  };
}

/** The page to fetch a bottle photo from: https only, no credentials, a public host. */
export function cleanPhotoPageUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return isAllowedUrl(u.href) ? u.href : null;
}

const MIN_BOX_SIDE = 0.05;
/** A "label" covering this much of the photo is the whole photo: cutting to it would keep the surroundings. */
const MAX_BOX_AREA = 0.9;
const BOX_SLACK = 0.02;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** A usable label rectangle, clamped to the image; null when the model's numbers make no sense. */
function cleanBox(v: unknown): Box | null {
  if (!isObj(v)) return null;
  const x = num(v.x), y = num(v.y), w = num(v.w), h = num(v.h);
  if (
    x === undefined || y === undefined || w === undefined || h === undefined
  ) return null;
  if (x < 0 || y < 0 || x >= 1 || y >= 1) return null;
  if (w < MIN_BOX_SIDE || h < MIN_BOX_SIDE) return null;
  if (x + w > 1 + BOX_SLACK || y + h > 1 + BOX_SLACK) return null;
  if (Math.min(w, 1 - x) * Math.min(h, 1 - y) >= MAX_BOX_AREA) return null;
  return {
    x: r4(x),
    y: r4(y),
    w: r4(Math.min(w, 1 - x)),
    h: r4(Math.min(h, 1 - y)),
  };
}

function findRecord(body: unknown): Obj | null {
  if (!isObj(body) || !Array.isArray(body.content)) return null;
  for (const b of body.content) {
    if (
      isObj(b) && b.type === "tool_use" && b.name === "record_wine" &&
      isObj(b.input)
    ) return b.input;
  }
  return null;
}

export function parseLabelResponse(body: unknown, today: string): LabelResult {
  const input = findRecord(body);
  if (!input || input.is_wine_label !== true) return { status: "unreadable" };
  const confidence = num(input.confidence);
  if (confidence === undefined || confidence < CONFIDENCE_MIN) {
    return { status: "unreadable" };
  }
  const wine = cleanDraft(input, today);
  if (!wine) return { status: "unreadable" };
  return {
    status: "read",
    wine,
    price: cleanPrice(input, today),
    photoPageUrl: cleanPhotoPageUrl(input.photo_page_url),
    labelBox: cleanBox(input.label_box),
  };
}

const SYSTEM = [
  "You read wine labels for a home cellar inventory.",
  "Read only what is printed on the label; never invent a producer, name or vintage.",
  "Fill the remaining specs (grapes, region, appellation, style, abv, drinking window, pairings, description) from your wine knowledge.",
  "Write style, pairings, description and country in Finnish. Keep grape, producer and place names in their original form.",
  "Then search the web for the current price on alko.fi or Tallink Silja's shop pages. Use a price only if the page clearly shows this producer, wine and bottle size. Prefer the same vintage; the price of another vintage is fine when no page has this one.",
  "Give price_vintage only when the page states the year in text; a bottle picture does not prove it.",
  "Never guess a price: if you are not sure, leave price_eur and price_url out.",
  "Also look for a web page whose main picture is a clean bottle photo of exactly this producer and wine (the producer's own site or a shop). Give it as photo_page_url; if you did not find one, leave it out.",
  "Give label_box: where the label is in the photo, as fractions (0 to 1) of the photo's width and height, measured from its top left corner.",
  "Finish by calling the record_wine tool exactly once. If the picture is not a wine label, call it with is_wine_label false.",
].join("\n");

const RECORD_WINE_TOOL = {
  name: "record_wine",
  description:
    "Record the wine read from the label, and the shop price if one was found.",
  input_schema: {
    type: "object",
    properties: {
      is_wine_label: {
        type: "boolean",
        description: "True only if the photo shows a wine label.",
      },
      confidence: {
        type: "number",
        description: "0 to 1: how sure you are of producer and wine.",
      },
      producer: { type: "string" },
      name: { type: "string" },
      vintage: { type: "integer" },
      color: { type: "string", enum: [...COLORS] },
      country: { type: "string", description: "In Finnish." },
      region: { type: "string" },
      appellation: { type: "string" },
      grapes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            grape: { type: "string" },
            percent: { type: "number" },
          },
          required: ["grape"],
        },
      },
      abv: { type: "number" },
      style: { type: "string", description: "In Finnish." },
      drink_from: { type: "integer" },
      drink_until: { type: "integer" },
      pairings: {
        type: "array",
        items: { type: "string" },
        description: "In Finnish.",
      },
      description: { type: "string", description: "In Finnish." },
      price_eur: {
        type: "number",
        description: "Shop price in euro; only when a page clearly shows it.",
      },
      price_url: {
        type: "string",
        description: "The shop page showing that price.",
      },
      price_vintage: {
        type: "integer",
        description:
          "The vintage the shop page states for that price. Leave out if it states none.",
      },
      photo_page_url: {
        type: "string",
        description:
          "A page whose main picture is a clean bottle photo of exactly this wine. Leave out if none.",
      },
      label_box: {
        type: "object",
        description:
          "The label's rectangle in the photo, as fractions 0 to 1 of its width and height.",
        properties: {
          x: { type: "number", description: "Left edge." },
          y: { type: "number", description: "Top edge." },
          w: { type: "number", description: "Width." },
          h: { type: "number", description: "Height." },
        },
        required: ["x", "y", "w", "h"],
      },
    },
    required: ["is_wine_label", "confidence"],
  },
};

export async function readLabel(
  image: Uint8Array,
  mimeType: string,
  deps: {
    apiKey: string;
    fetchFn: typeof fetch;
    today: string;
    model?: string;
  },
): Promise<LabelResult> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const messages: { role: string; content: unknown }[] = [{
    role: "user",
    content: [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: mimeType,
          data: encodeBase64(image),
        },
      },
      { type: "text", text: "Read this wine label." },
    ],
  }];
  const tools = [
    RECORD_WINE_TOOL,
    {
      type: "web_search_20260209",
      name: "web_search",
      max_uses: 3,
    },
  ];
  const fail = (why: string): never => {
    // One line per failure, for the function logs. Never the key, headers, image or member.
    console.error(`label reader failed: ${why}`);
    throw new Error("reader_failed");
  };
  let body: unknown;
  for (let round = 0; round <= MAX_CONTINUATIONS; round++) {
    let res: Response;
    try {
      res = await deps.fetchFn(API_URL, {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": deps.apiKey,
          "anthropic-version": API_VERSION,
        },
        body: JSON.stringify({
          model: deps.model ?? LABEL_MODEL,
          max_tokens: 8000,
          system: SYSTEM,
          tools,
          messages,
        }),
      });
    } catch (e) {
      return fail(fetchFailure(e));
    }
    if (!res.ok) {
      let detail = "";
      try {
        const err = (await res.json() as Obj).error;
        if (isObj(err)) {
          detail = ` ${String(err.type ?? "")}: ${String(err.message ?? "")}`;
        }
      } catch {
        // Not JSON: the status alone.
      }
      return fail(`HTTP ${res.status}${detail}`);
    }
    try {
      body = await res.json();
    } catch (e) {
      return fail(
        e instanceof SyntaxError ? "response is not JSON" : fetchFailure(e),
      );
    }
    if (findRecord(body)) return parseLabelResponse(body, deps.today);
    // The server-side search loop paused: resend the assistant turn so it resumes.
    if (
      isObj(body) && body.stop_reason === "pause_turn" &&
      Array.isArray(body.content)
    ) {
      messages.push({ role: "assistant", content: body.content });
      continue;
    }
    break;
  }
  return fail(`no record_wine block, stop_reason ${stopReason(body)}`);
}

const stopReason = (body: unknown) =>
  isObj(body) && typeof body.stop_reason === "string"
    ? body.stop_reason
    : "missing";

/** "timeout" for an abort, else the error's name (never its full text, which could echo a request). */
const fetchFailure = (e: unknown) =>
  e instanceof DOMException &&
    (e.name === "TimeoutError" || e.name === "AbortError")
    ? "timeout"
    : `network ${e instanceof Error ? e.name : "error"}`;

/** The calendar date (YYYY-MM-DD) in Europe/Helsinki: the household's "today". */
export function helsinkiDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}
