// Checks and cleans the proposals the model sends before a person sees them,
// and reads the answer text out of a tool call's JSON while it is still arriving.

import type { CellarRow } from "./pairing_cellar.ts";

export const LIMITS = {
  cards: 3,
  label: 24,
  reason: 240,
  followUps: 3,
  followUp: 28,
  answer: 1200,
};

export interface Card {
  wine_id: string;
  label: string;
  reason: string;
  producer: string;
  name: string;
  vintage: number | null;
  color: string;
  region: string | null;
  in_stock: number;
  photo_path: string | null;
  photo_kind: "web" | "own" | null;
}

const MARKUP: [RegExp, string][] = [
  [/^[ \t]*#{1,6}[ \t]*/gm, ""],
  [/\*{1,3}(?=\S)([^*]+?)(?<=\S)\*{1,3}/g, "$1"],
  [
    /(?<![\p{L}\p{N}_])_{1,3}(?=\S)([^_]+?)(?<=\S)_{1,3}(?![\p{L}\p{N}_])/gu,
    "$1",
  ],
  [/\*{2,}|_{2,}|`/g, ""],
];

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  let s = v.replace(MARKUP[0][0], "");
  s = s.replace(/\p{Cc}/gu, (c) => (/[\t\n\r\f\v]/.test(c) ? " " : ""));
  for (const [re, to] of MARKUP.slice(1)) s = s.replace(re, to);
  s = s.replace(/\s+/gu, " ").trim();
  const points = Array.from(s);
  if (points.length <= max) return s;
  return points.slice(0, max - 1).join("").trimEnd() + "…";
}

const ELLIPSIS = "…";

/**
 * Cleans the answer text one code point at a time, so streamed and whole
 * answers come out identical: control characters, `*` and backticks are
 * dropped, whitespace runs become one space that is held back until text
 * follows, and after LIMITS.answer - 1 code points one `…` ends it.
 */
function createAnswerFilter(): (cp: string) => string {
  let pendingSpace = false;
  let count = 0;
  let capped = false;
  const put = (c: string) => {
    if (count >= LIMITS.answer - 1) {
      capped = true;
      return ELLIPSIS;
    }
    count++;
    return c;
  };
  return (cp) => {
    if (capped) return "";
    if (cp.length === 1 && cp >= "\ud800" && cp <= "\udfff") cp = "\uFFFD";
    if (/^\s$/u.test(cp)) {
      pendingSpace = count > 0;
      return "";
    }
    if (/^\p{Cc}$/u.test(cp) || cp === "*" || cp === "`") return "";
    let out = "";
    if (pendingSpace) {
      pendingSpace = false;
      out = put(" ");
      if (capped) return out;
    }
    return out + put(cp);
  };
}

export function cleanAnswer(text: unknown): string {
  if (typeof text !== "string") return "";
  const filter = createAnswerFilter();
  let out = "";
  for (const cp of text) out += filter(cp);
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const firstText = (...vs: (string | null)[]) =>
  vs.find((s) => s && s.trim()) ?? null;

export function cleanProposals(
  input: unknown,
  live: CellarRow[],
  ids: Map<string, string>,
): { answer: string; cards: Card[]; followUps: string[] } {
  const out = { answer: "", cards: [] as Card[], followUps: [] as string[] };
  try {
    if (!isObj(input)) return out;
    out.answer = cleanAnswer(input.answer);

    const byShort = new Map<string, CellarRow>();
    for (const r of live) {
      const s = ids.get(r.wine_id);
      if (s !== undefined && !byShort.has(s)) byShort.set(s, r);
    }
    const seen = new Set<string>();
    if (Array.isArray(input.proposals)) {
      for (const p of input.proposals) {
        if (out.cards.length >= LIMITS.cards) break;
        if (!isObj(p) || typeof p.wine !== "string") continue;
        const r = byShort.get(p.wine.trim());
        if (!r || seen.has(r.wine_id)) continue;
        const label = cleanText(p.label, LIMITS.label);
        const reason = cleanText(p.reason, LIMITS.reason);
        if (!label || !reason) continue;
        seen.add(r.wine_id);
        out.cards.push({
          wine_id: r.wine_id,
          label,
          reason,
          producer: r.producer,
          name: r.name,
          vintage: r.vintage,
          color: r.color,
          region: firstText(r.appellation, r.region, r.country),
          in_stock: r.in_stock,
          photo_path: r.label_photo_path,
          photo_kind: r.label_photo_kind,
        });
      }
    }
    if (Array.isArray(input.follow_ups)) {
      for (const f of input.follow_ups) {
        if (out.followUps.length >= LIMITS.followUps) break;
        const t = cleanText(f, LIMITS.followUp);
        if (t) out.followUps.push(t);
      }
    }
    return out;
  } catch {
    return { answer: "", cards: [], followUps: [] };
  }
}

const SIMPLE: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
const REPLACEMENT = "�";
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/**
 * Scans the fragments of one JSON object character by character and returns
 * the newly completed part of its top-level `answer` string.
 */
export function createAnswerReader(): { push(fragment: string): string } {
  let depth = 0;
  let inString = false;
  let kind: "key" | "answer" | "other" = "other";
  let expectKey = false; // at depth 1, the next string is a key
  let curKey = "";
  let answerNext = false; // the value after an "answer" key is coming
  let finished = false; // the answer string has closed
  const filter = createAnswerFilter();
  let esc = ""; // pending escape text, starting with the backslash
  let high = 0; // pending high surrogate code unit, 0 when none
  let keyBuf = "";
  let out = "";

  // One decoded UTF-16 unit of the current string.
  const unit = (c: number) => {
    if (high) {
      const h = high;
      high = 0;
      if (isLow(c)) {
        sink(String.fromCharCode(h, c));
        return;
      }
      sink(REPLACEMENT);
    }
    if (isHigh(c)) high = c;
    else if (isLow(c)) sink(REPLACEMENT);
    else sink(String.fromCharCode(c));
  };
  const sink = (s: string) => {
    if (kind === "key") keyBuf += s;
    else if (kind === "answer") out += filter(s);
  };

  const escape = (ch: string) => {
    esc += ch;
    if (esc.length === 2 && esc[1] !== "u") {
      const m = SIMPLE[esc[1]];
      esc = "";
      if (m !== undefined) unit(m.charCodeAt(0));
      else sink(REPLACEMENT);
    } else if (esc.length === 6) {
      const hex = esc.slice(2);
      esc = "";
      if (/^[0-9a-fA-F]{4}$/.test(hex)) unit(parseInt(hex, 16));
      else sink(REPLACEMENT);
    }
  };

  const scan = (ch: string) => {
    if (inString) {
      if (esc) escape(ch);
      else if (ch === "\\") esc = "\\";
      else if (ch === '"') {
        if (high) sink(REPLACEMENT);
        high = 0;
        inString = false;
        if (kind === "key") curKey = keyBuf;
        else if (kind === "answer") finished = true;
      } else unit(ch.charCodeAt(0));
      return;
    }
    if (ch === '"') {
      inString = true;
      esc = "";
      high = 0;
      if (depth === 1 && expectKey) {
        kind = "key";
        keyBuf = "";
      } else if (depth === 1 && answerNext) kind = "answer";
      else kind = "other";
      answerNext = false;
      return;
    }
    if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") return;
    if (ch === ":" && depth === 1) {
      expectKey = false;
      answerNext = curKey === "answer";
      return;
    }
    answerNext = false;
    if (ch === "{" || ch === "[") {
      depth++;
      if (ch === "{" && depth === 1) expectKey = true;
    } else if (ch === "}" || ch === "]") depth--;
    else if (ch === "," && depth === 1) expectKey = true;
  };

  return {
    push(fragment: string): string {
      out = "";
      for (let i = 0; i < fragment.length && !finished; i++) scan(fragment[i]);
      return out;
    },
  };
}
