// Error codes from the database RPCs and the photo fetcher, turned into one short
// sentence that tells the assistant what happened and what to do next.
const MESSAGES: Record<string, string> = {
  not_a_member:
    "This login is not a member of the household. Ask the owner to add you.",
  wine_not_found: "No wine with that id. Use find_wines to look it up first.",
  wine_merged:
    "That wine was merged into another one. Use find_wines to get the current wine.",
  out_of_stock:
    "There are no bottles of this wine left in stock. Nothing was changed.",
  invalid_quantity:
    "Quantity must be a whole number of bottles (1–48). Nothing was changed.",
  invalid_rating:
    "A review needs a rating from 1 to 5 or a note. Nothing was saved.",
  invalid_vintage:
    "That vintage year looks wrong. Check the label. Nothing was saved.",
  invalid_color:
    "Color must be one of: red, white, rosé, sparkling, sweet, orange.",
  invalid_value:
    "One of the values has the wrong type or is out of range. Nothing was saved.",
  missing_field: "A new wine needs at least a producer and a color.",
  unknown_field:
    "One of the fields isn't part of a wine's details. Remove it and try again.",
  exact_duplicate:
    "This exact wine (same producer, name and vintage) already exists. Use its wine_id instead.",
  shared_identity:
    "Another household also uses this wine, so its producer, name and vintage can't be changed. Nothing was changed.",
  nothing_to_undo: "You have nothing left to undo.",
  undo_would_go_negative:
    "Can't undo that: those bottles were already drunk. Use adjust_stock with a reason if the count is wrong.",
  stock_would_go_negative:
    "That correction would make the stock negative. Nothing was changed.",
  note_required: "A stock correction needs a short reason in the note.",
  invalid_merge:
    "Those two wines can't be merged (same wine, one is already merged, or your household has neither).",
  invalid_token:
    "This upload link has expired or was already used. Ask for a new one.",
  url_not_allowed:
    "That address isn't allowed. Use a normal public web page or image link.",
  no_image_found:
    "That page has no product photo. Try another page, or offer the upload link.",
  not_an_image:
    "That link isn't a JPEG, PNG, WebP or AVIF image. Try another page.",
  image_too_large: "That image is over 10 MB. Try another page.",
  wish_not_found:
    "That wine is not on the wishlist (or the wish was already removed). Use list_wishlist to check.",
  tasting_not_found:
    "No tasting with that id, or it is not yours or was already removed. Use list_drunk to find it.",
  note_too_long:
    "The note is over 500 characters. Shorten it. Nothing was saved.",
  invalid_kind:
    "Unknown kind of scan; it must be a wish or a tasting. Nothing was saved.",
  fetch_failed:
    "Couldn't load that page. Try another one, or offer the upload link.",
};

export function friendlyError(
  message: string,
  details?: string | null,
): string {
  const code = message.trim();
  const text = MESSAGES[code] ?? `Something went wrong: ${message}`;
  return details ? `${text} (field: ${details})` : text;
}
