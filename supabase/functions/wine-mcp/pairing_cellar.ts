// The cellar as the pairing assistant reads it: one line per wine with a
// stable short id, plus a note of what changed since a conversation began.

export interface CellarRow {
  wine_id: string;
  producer: string;
  name: string;
  vintage: number | null;
  color: string;
  country: string | null;
  region: string | null;
  appellation: string | null;
  grapes: { grape: string; percent?: number }[] | null;
  drink_from: number | null;
  drink_until: number | null;
  in_stock: number;
  label_photo_path: string | null;
  label_photo_kind: "web" | "own" | null;
}

export interface Frozen {
  text: string;
  stock: Record<string, number>;
  names: Record<string, string>;
}

const SHORT = 8;

/** wine id -> short id: first 8 characters, or the full id when two ids share them. */
export function shortIds(wineIds: string[]): Map<string, string> {
  const unique = [...new Set(wineIds)];
  const counts = new Map<string, number>();
  for (const id of unique) {
    const p = id.slice(0, SHORT);
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return new Map(
    unique.map((
      id,
    ) => [id, counts.get(id.slice(0, SHORT)) === 1 ? id.slice(0, SHORT) : id]),
  );
}

export function displayName(r: CellarRow): string {
  return `${r.producer} ${r.name}`.trim();
}

const bottles = (n: number) => `${n} ${n === 1 ? "bottle" : "bottles"}`;
const idOf = (ids: Map<string, string>, wineId: string) =>
  ids.get(wineId) ?? wineId.slice(0, SHORT);

function line(r: CellarRow, ids: Map<string, string>): string {
  const where = [r.appellation, r.region, r.country].filter((s) =>
    s && s.trim()
  ).join(", ");
  const grapes = [...(r.grapes ?? [])]
    .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1))
    .slice(0, 3)
    .map((g) => g.grape)
    .join(", ");
  const from = r.drink_from, until = r.drink_until;
  const drink = from != null && until != null
    ? `drink ${from}-${until}`
    : from != null
    ? `drink from ${from}`
    : until != null
    ? `drink until ${until}`
    : "-";
  return [
    idOf(ids, r.wine_id),
    displayName(r),
    r.vintage ?? "NV",
    r.color,
    where || "-",
    grapes || "-",
    bottles(r.in_stock),
    drink,
  ].join(" | ");
}

const byWineId = (
  a: CellarRow,
  b: CellarRow,
) => (a.wine_id < b.wine_id ? -1 : a.wine_id > b.wine_id ? 1 : 0);

export function cellarText(
  rows: CellarRow[],
  ids: Map<string, string>,
): string {
  return [...rows].sort(byWineId).map((r) => line(r, ids)).join("\n");
}

export function freeze(rows: CellarRow[], ids: Map<string, string>): Frozen {
  const stock: Record<string, number> = {};
  const names: Record<string, string> = {};
  for (const r of rows) {
    const id = idOf(ids, r.wine_id);
    stock[id] = r.in_stock;
    names[id] = displayName(r);
  }
  return { text: cellarText(rows, ids), stock, names };
}

/** What changed in stock since `frozen`, or null when nothing did. */
export function stockNote(
  frozen: Frozen,
  rows: CellarRow[],
  ids: Map<string, string>,
): string | null {
  const sorted = [...rows].sort(byWineId);
  const current = new Map(sorted.map((r) => [idOf(ids, r.wine_id), r]));
  const lines: string[] = [];
  for (const id of Object.keys(frozen.stock)) {
    if (!current.has(id)) {
      lines.push(`finished: ${id} ${frozen.names[id] ?? ""}`.trimEnd());
    }
  }
  for (const [id, r] of current) {
    if (id in frozen.stock && frozen.stock[id] !== r.in_stock) {
      lines.push(
        `now ${bottles(r.in_stock)}: ${id} ${
          frozen.names[id] ?? displayName(r)
        }`,
      );
    }
  }
  for (const [id, r] of current) {
    if (!(id in frozen.stock)) lines.push(`new: ${line(r, ids)}`);
  }
  return lines.length
    ? `Cellar changes since this conversation started:\n${lines.join("\n")}`
    : null;
}
