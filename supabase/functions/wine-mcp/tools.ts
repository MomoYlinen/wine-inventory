import { z } from "zod";
import { encodeBase64 } from "@std/encoding/base64";
import type { Env } from "./env.ts";
import { friendlyError } from "./errors.ts";
import { fetchPhotos } from "./photo_fetch.ts";
import type { MakeStudio } from "./studio_client.ts";
import { storeLabelPhoto } from "./upload.ts";

type RpcResult = { data: unknown; error: { message: string; details?: string | null } | null };

/** An error code from the database or fetcher, with an optional detail such as a field name. */
class ToolError extends Error {
  constructor(message: string, readonly details?: string | null) {
    super(message);
  }
}

/** The parts of a Supabase client the tools use (kept small so tests can fake it). */
export interface Db {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<RpcResult>;
  storage: {
    from(bucket: string): {
      upload(key: string, body: Uint8Array, opts: { contentType: string; upsert: boolean }): PromiseLike<
        { error: { message: string } | null }
      >;
      remove(keys: string[]): Promise<unknown>;
      createSignedUrl(key: string, expiresIn: number): PromiseLike<
        { data: { signedUrl: string } | null; error: { message: string } | null }
      >;
    };
  };
}

export interface ToolCtx {
  /** Acts as the logged-in member (RLS and membership checks apply). */
  db: Db;
  /** Service role: only for photo storage. */
  admin: Db;
  env: Env;
  fetchFn: typeof fetch;
  studio: MakeStudio;
  /** Starts looking for a studio photo in the background; false when no search began (see studio_job.ts). */
  findPhoto: (wineId: string) => Promise<boolean>;
}

export type ToolOutput = { json: Record<string, unknown>; image?: { bytes: Uint8Array; mimeType: string } };

export interface ToolDef {
  name: string;
  description: string;
  input: z.ZodRawShape;
  /** Render the result with the wine card view (MCP Apps). */
  card?: boolean;
  // deno-lint-ignore no-explicit-any
  run(ctx: ToolCtx, input: any): Promise<ToolOutput>;
}

/** Data for the wine card view. Sent in structuredContent only, so the model doesn't read it twice. */
export type Card = {
  action: string;
  status?: string;
  quantity?: number;
  wine?: Record<string, unknown>;
  in_stock?: number;
  photo_url?: string | null;
  reviews?: unknown[];
  last_event?: unknown;
  matches?: unknown[];
  candidates?: unknown[];
};

export type ToolResult = {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const MAX_INLINE_IMAGE = 1024 * 1024;
/** Image types every target assistant can show inline. */
const INLINE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Call an RPC; throw Error(<code>) on failure. Undefined args are left out. */
async function call(db: Db, fn: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  const { data, error } = await db.rpc(fn, clean);
  if (error) throw new ToolError(error.message, error.details);
  return data;
}

/** A wine that was just created gets its studio photo in the background; the answer says so. */
async function photoSearch(ctx: ToolCtx, answer: unknown): Promise<Record<string, unknown>> {
  const json = answer as Record<string, unknown>;
  const isNew = json.status === "created" || json.created_wine === true;
  return isNew && await ctx.findPhoto(json.wine_id as string) ? { ...json, studio_photo: "searching" } : json;
}

async function signedUrl(db: Db, key: string): Promise<string | null> {
  const { data } = await db.storage.from("labels").createSignedUrl(key, 3600);
  return data?.signedUrl ?? null;
}

// ---------------------------------------------------------------- input shapes

const wineId = z.string().min(1).describe("The wine's id (from find_wines or list_inventory).");
const color = z.enum(["red", "white", "rosé", "sparkling", "sweet", "orange"]);
const rating = z.number().int().min(1).max(5).describe("1 (poor) to 5 (excellent).");
const year = z.number().int().min(1900).max(2100);

const wineDetails = z.object({
  producer: z.string().min(1).describe("Producer / château / domaine, as on the label."),
  name: z.string().optional().describe("Cuvée or wine name, if any."),
  vintage: year.optional().describe("Leave out for non-vintage wines."),
  color,
  country: z.string().optional(),
  region: z.string().optional(),
  appellation: z.string().optional(),
  grapes: z.array(z.object({ grape: z.string(), percent: z.number().min(0).max(100).optional() })).optional(),
  abv: z.number().min(0).max(25).optional().describe("Alcohol % by volume."),
  style: z.string().optional().describe('Short, e.g. "medium-bodied, dry".'),
  drink_from: year.optional(),
  drink_until: year.optional(),
  pairings: z.array(z.string()).optional(),
  description: z.string().optional().describe("Short tasting profile."),
  ref_price: z.number().min(0).optional().describe("Current shop price per bottle, from the web."),
  ref_price_currency: z.literal("EUR").optional(),
  ref_price_source: z.enum(["alko", "tallink_silja"]).optional(),
  ref_price_url: z.string().url().optional().describe("Page where the price was seen."),
  ref_price_checked_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Date seen, YYYY-MM-DD."),
}).strict();

// ---------------------------------------------------------------- tools

export const tools: ToolDef[] = [
  {
    name: "find_wines",
    card: true,
    description:
      "Search the inventory by what you read on a label (producer and wine name). Read-only: use it for \"do we have this?\" and before every add. Returns matches with stock.",
    input: {
      query: z.string().min(1).describe("Producer and name as read from the label."),
      vintage: year.optional(),
      limit: z.number().int().min(1).max(25).optional(),
    },
    run: async (ctx, i) => ({
      json: { matches: await call(ctx.db, "find_wines", { p_query: i.query, p_vintage: i.vintage, p_limit: i.limit }) },
    }),
  },
  {
    name: "get_wine",
    card: true,
    description: "Full details of one wine: specs, stock, purchase/drink history, everyone's reviews and edits.",
    input: { wine_id: wineId },
    run: async (ctx, i) => {
      const data = await call(ctx.db, "get_wine", { p_wine_id: i.wine_id }) as Record<string, unknown>;
      const path = (data.wine as Record<string, unknown> | undefined)?.label_photo_path as string | undefined;
      if (path) data.label_photo_url = await signedUrl(ctx.db, path);
      return { json: data };
    },
  },
  {
    name: "list_inventory",
    description:
      "Everything in stock, optionally filtered by color, region, grape, or ready_now (inside its drinking window this year).",
    input: {
      color: color.optional(),
      region: z.string().optional(),
      grape: z.string().optional(),
      ready_now: z.boolean().optional(),
    },
    run: async (ctx, i) => ({
      json: {
        wines: await call(ctx.db, "list_inventory", {
          p_color: i.color,
          p_region: i.region,
          p_grape: i.grape,
          p_ready_now: i.ready_now,
        }),
      },
    }),
  },
  {
    name: "add_bottles",
    card: true,
    description:
      "Record bought bottles. Pass wine_id for a wine already in the inventory, or `wine` with full details for a new one. A new wine that looks like an existing one returns possible_duplicates and saves nothing; ask the user, then repeat with confirm_new only if it really is a different wine.",
    input: {
      quantity: z.number().int().min(1).max(48),
      wine_id: wineId.optional(),
      wine: wineDetails.optional().describe("Details for a new wine (only when find_wines found no match)."),
      confirm_new: z.boolean().optional(),
      price: z.number().min(0).optional().describe("Price per bottle."),
      currency: z.string().length(3).optional().describe("Default EUR."),
      store: z.string().optional(),
    },
    run: async (ctx, i) => ({
      json: await photoSearch(
        ctx,
        await call(ctx.db, "add_bottles", {
          p_quantity: i.quantity,
          p_wine_id: i.wine_id,
          p_wine: i.wine,
          p_confirm_new: i.confirm_new,
          p_price: i.price,
          p_currency: i.currency,
          p_store: i.store,
        }),
      ),
    }),
  },
  {
    name: "drink_bottle",
    card: true,
    description:
      "Record that one bottle was drunk (stock −1). Optionally include the caller's rating and note; otherwise ask \"How was it?\" afterwards and use review_wine.",
    input: { wine_id: wineId, rating: rating.optional(), note: z.string().optional() },
    run: async (ctx, i) => ({
      json: await call(ctx.db, "drink_bottle", { p_wine_id: i.wine_id, p_rating: i.rating, p_note: i.note }) as Record<
        string,
        unknown
      >,
    }),
  },
  {
    name: "review_wine",
    card: true,
    description:
      "Add or update the caller's own review (rating and/or note). Defaults to the most recent bottle drunk of that wine, so each person can review the same bottle.",
    input: {
      wine_id: wineId,
      rating: rating.optional(),
      note: z.string().optional(),
      event_id: z.string().optional().describe("A specific drink event, if not the latest."),
    },
    run: async (ctx, i) => ({
      json: await call(ctx.db, "review_wine", {
        p_wine_id: i.wine_id,
        p_rating: i.rating,
        p_note: i.note,
        p_event_id: i.event_id,
      }) as Record<string, unknown>,
    }),
  },
  {
    name: "update_wine",
    description:
      "Correct a wine's details (specs, vintage, name…). Set specs_verified true once a person has checked them. Every change is logged.",
    input: {
      wine_id: wineId,
      changes: wineDetails.extend({ specs_verified: z.boolean() }).partial().strict().describe(
        "Only the fields to change: producer, name, vintage, color, country, region, appellation, grapes, abv, style, drink_from, drink_until, pairings, description, specs_verified, ref_price, ref_price_currency, ref_price_source, ref_price_url, ref_price_checked_at.",
      ),
    },
    run: async (ctx, i) => ({
      json: await call(ctx.db, "update_wine", { p_wine_id: i.wine_id, p_changes: i.changes }) as Record<string, unknown>,
    }),
  },
  {
    name: "merge_wines",
    description:
      "Fold a duplicate wine into the real one: its history and reviews move over, and the duplicate is hidden (never deleted). Confirm with the user first.",
    input: { duplicate_id: wineId, target_id: wineId },
    run: async (ctx, i) => ({
      json: await call(ctx.db, "merge_wines", { p_duplicate_id: i.duplicate_id, p_target_id: i.target_id }) as Record<
        string,
        unknown
      >,
    }),
  },
  {
    name: "adjust_stock",
    description: "Correct the bottle count after a recount (+ or −), with a short reason.",
    input: {
      wine_id: wineId,
      delta: z.number().int().refine((n) => n !== 0, "delta can't be 0"),
      note: z.string().min(1).describe("Why, e.g. \"recount: 2 on the shelf\"."),
    },
    run: async (ctx, i) => ({
      json: await call(ctx.db, "adjust_stock", { p_wine_id: i.wine_id, p_delta: i.delta, p_note: i.note }) as Record<
        string,
        unknown
      >,
    }),
  },
  {
    name: "undo_last",
    description:
      "Undo the caller's own most recent stock change (a purchase, a drink or a correction). Reviews are not undone this way; change them with review_wine. Always tell the user which wine and event was undone.",
    input: {},
    run: async (ctx) => ({ json: await call(ctx.db, "undo_last") as Record<string, unknown> }),
  },
  {
    name: "set_photo_from_url",
    card: true,
    description:
      "Save a bottle photo for a wine from a web page (producer's site or a wine shop) or a direct image link, replacing the one it has. The bottle is cut out and gets the same studio look as the others; `not_cut_out` in the answer means the picture was saved as it is, so a page with a larger photo on a plain white background would be better. The saved photo is returned so you can check it's the right wine; call again with another page to replace it.",
    input: { wine_id: wineId, url: z.string().url() },
    run: async (ctx, i) => {
      const token = await call(ctx.db, "create_photo_upload_token", { p_wine_id: i.wine_id }) as string;
      let photo: { bytes: Uint8Array; contentType: string } | undefined;
      let notCutOut: string | undefined;
      for await (const p of fetchPhotos(i.url, ctx.fetchFn)) {
        const made = await ctx.studio(p.bytes);
        if (!("error" in made)) {
          photo = { bytes: made.webp, contentType: "image/webp" };
          notCutOut = undefined;
          break;
        }
        notCutOut ??= made.error;
        photo ??= p;
      }
      if (!photo) throw new ToolError("no_image_found");
      const rows = await call(ctx.admin, "consume_photo_upload_token", { p_token: token }) as {
        wine_id: string;
        member_id: string;
      }[];
      const path = await storeLabelPhoto(ctx.admin, rows[0].wine_id, rows[0].member_id, photo.bytes, photo.contentType, "web");
      return {
        json: {
          saved: true,
          studio: notCutOut === undefined,
          ...(notCutOut ? { not_cut_out: notCutOut } : {}),
          path,
          photo_url: await signedUrl(ctx.admin, path),
        },
        image: { bytes: photo.bytes, mimeType: photo.contentType },
      };
    },
  },
  {
    name: "get_photo_upload_link",
    description:
      "Fallback when no photo is online: a one-time link (valid 30 minutes) where the user can upload a label photo from their phone.",
    input: { wine_id: wineId },
    run: async (ctx, i) => {
      const token = await call(ctx.db, "create_photo_upload_token", { p_wine_id: i.wine_id }) as string;
      return { json: { url: `${ctx.env.uploadPageUrl}?t=${token}`, expires_in_minutes: 30 } };
    },
  },
  {
    name: "add_to_wishlist",
    description:
      "Put a wine on the household wishlist (wines we want to buy). Use find_wines first: pass wine_id for a wine already known, or `wine` with details for a new one (never both). A wine already on the list keeps its wish; a new note replaces the old one. Optional note, max 500 characters.",
    input: {
      wine_id: wineId.optional(),
      wine: wineDetails.optional().describe("Details for a new wine (only when find_wines found no match)."),
      note: z.string().optional().describe("Why, e.g. \"for Christmas dinner\"."),
    },
    run: async (ctx, i) => ({
      json: await photoSearch(
        ctx,
        await call(ctx.db, "save_scan", {
          p_kind: "wish",
          p_wine_id: i.wine_id,
          p_wine: i.wine,
          p_note: i.note,
        }),
      ),
    }),
  },
  {
    name: "list_wishlist",
    description: "The open wishlist, newest first, with who added each wine, the note and how many bottles are in stock.",
    input: {},
    run: async (ctx) => ({ json: { wishes: await call(ctx.db, "list_wishes") } }),
  },
  {
    name: "remove_from_wishlist",
    description: "Take a wine off the wishlist (buying it with add_bottles closes its wish by itself).",
    input: { wine_id: wineId },
    run: async (ctx, i) => {
      const wishes = (await call(ctx.db, "list_wishes") as { wish_id: string; wine_id: string }[] | null) ?? [];
      const wish = wishes.find((w) => w.wine_id === i.wine_id);
      if (!wish) throw new ToolError("wish_not_found");
      return { json: await call(ctx.db, "remove_wish", { p_wish_id: wish.wish_id }) as Record<string, unknown> };
    },
  },
  {
    name: "log_tasting",
    description:
      "Record that the caller drank a wine somewhere else (a restaurant, a friend's home). Stock unchanged: use drink_bottle for a bottle from our own cellar. Use find_wines first: pass wine_id for a wine already known, or `wine` with details for a new one (never both). Optional note (max 500 characters), e.g. where it was; add a rating afterwards with review_wine.",
    input: {
      wine_id: wineId.optional(),
      wine: wineDetails.optional().describe("Details for a new wine (only when find_wines found no match)."),
      note: z.string().optional().describe("E.g. where and with whom."),
    },
    run: async (ctx, i) => ({
      json: await photoSearch(
        ctx,
        await call(ctx.db, "save_scan", {
          p_kind: "tasting",
          p_wine_id: i.wine_id,
          p_wine: i.wine,
          p_note: i.note,
        }),
      ),
    }),
  },
  {
    name: "list_drunk",
    description:
      "What the household has drunk, newest first: bottles from the cellar and tastings elsewhere, with who and the rating.",
    input: { limit: z.number().int().min(1).max(100).optional() },
    run: async (ctx, i) => ({ json: { drunk: await call(ctx.db, "list_drunk", { p_limit: i.limit }) } }),
  },
  {
    name: "remove_tasting",
    description: "Undo one of the caller's own tastings (from log_tasting) by its tasting_id. Stock is not involved.",
    input: { tasting_id: z.string().uuid().describe("The tasting_id from log_tasting.") },
    run: async (ctx, i) => ({
      json: await call(ctx.db, "undo_tasting", { p_tasting_id: i.tasting_id }) as Record<string, unknown>,
    }),
  },
];

/** Build the card for a tool result. Never throws: a missing card only means a plainer view. */
async function buildCard(
  ctx: ToolCtx,
  tool: ToolDef,
  // deno-lint-ignore no-explicit-any
  input: any,
  json: Record<string, unknown>,
): Promise<Card | undefined> {
  if (!tool.card) return undefined;
  const base: Card = { action: tool.name, status: json.status as string | undefined, quantity: input.quantity };
  try {
    if (json.status === "possible_duplicates") return { ...base, candidates: json.candidates as unknown[] };
    let wineId = (input.wine_id ?? json.wine_id) as string | undefined;
    let matches: unknown[] | undefined;
    if (tool.name === "find_wines") {
      matches = (json.matches as { wine_id: string }[] | null) ?? [];
      wineId = (matches[0] as { wine_id?: string } | undefined)?.wine_id;
      if (!wineId) return { ...base, matches };
    }
    if (!wineId) return undefined;
    const data = (tool.name === "get_wine" ? json : await call(ctx.db, "get_wine", { p_wine_id: wineId })) as {
      wine: Record<string, unknown>;
      in_stock: number;
      events?: unknown[];
      reviews?: unknown[];
      label_photo_url?: string | null;
    };
    const path = data.wine?.label_photo_path as string | undefined;
    const photo = (json.photo_url as string | undefined) ?? data.label_photo_url ??
      (path ? await signedUrl(ctx.db, path) : null);
    return {
      ...base,
      wine: data.wine,
      in_stock: data.in_stock,
      photo_url: photo,
      reviews: (data.reviews ?? []).slice(0, 5),
      last_event: (data.events ?? [])[0],
      matches,
    };
  } catch {
    return undefined;
  }
}

/** Tools that take either a known wine_id or the details of a new wine. */
const ONE_OF_WINE = ["add_to_wishlist", "log_tasting"];

export async function runTool(ctx: ToolCtx, tool: ToolDef, input: unknown): Promise<ToolResult> {
  const shape = z.object(tool.input);
  const parsed = (ONE_OF_WINE.includes(tool.name)
    ? shape.refine((v) => (v.wine_id === undefined) !== (v.wine === undefined), {
      message: "pass exactly one of wine_id and wine",
    })
    : shape).safeParse(input ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; ");
    return { content: [{ type: "text", text: `Invalid input. ${issues}` }], isError: true };
  }
  try {
    const out = await tool.run(ctx, parsed.data);
    const content: ToolResult["content"] = [{ type: "text", text: JSON.stringify(out.json) }];
    if (out.image) {
      if (out.image.bytes.length <= MAX_INLINE_IMAGE && INLINE_TYPES.includes(out.image.mimeType)) {
        content.push({ type: "image", data: encodeBase64(out.image.bytes), mimeType: out.image.mimeType });
      } else {
        content.push({
          type: "text",
          text: `Photo saved. It can't be shown here; view it at: ${out.json.photo_url ?? "(no link)"}`,
        });
      }
    }
    const card = await buildCard(ctx, tool, parsed.data, out.json);
    return { content, structuredContent: card ? { ...out.json, card } : out.json };
  } catch (e) {
    const err = e as ToolError;
    return { content: [{ type: "text", text: friendlyError(err.message, err.details) }], isError: true };
  }
}
