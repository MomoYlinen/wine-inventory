# Two shop prices: tap to switch, and a mark for another vintage

Status: approved and built, 2026-12-27, after drawings on the "Viinikellari PWA" canvas (HI-A, HI-B, HI-C). "My call" marks choices made without the user.

## Intent

A wine can cost clearly less on the ship than in Alko (Bottega Ripasso: 24,99 € in Alko, 15,95 € at Tallink
Silja). The app holds one price per wine, so one of the two is lost. The user wants both kept, with a tap to
switch between them, and a mark on a price that is for another vintage than the bottle at home.

### Goals
- The wine page shows one shop's price at a time. A tap on it shows the other shop's.
- A price for another vintage says which vintage. A price whose shop does not tell the vintage says so.
- Saving one shop's price never removes the other's.

### Non-goals
- No price history, no automatic price checks, no third shop.
- The price paid (`Ostohinta`) works as today: it shows when the wine has no shop price.

### Anti-goals
- A price that looks exact when its vintage is different or unknown.
- A button that does nothing: with one price there is no switch sign and nothing to tap.

## Approaches

- **A. Both prices side by side.** The difference shows at once, but the strip gets a fourth column.
- **B. Tap to switch (picked by the user).** The strip keeps its three columns; the difference takes a tap.

Where the price goes, drawn on the canvas:
- **A row of its own under the drinking window.** Most room, but the page gets longer.
- **In the strip, the vintage beside the word Hinta.** Shortest, but "vsk. ?" is a riddle.
- **In the strip, the vintage under the shop (picked by the user, from a screenshot).** With one condition: the
  other columns adapt, so they do not sit high beside a taller price.

Storage:
- **A table with one row per wine and shop (my call).** The database fills it whenever a price is saved, so
  the current ways of saving a price keep working.
- A second set of `ref_price` columns per shop: every function that saves a price would need to know the shop.

## Design

### Wine page

```
Same vintage               Another vintage            Shop does not tell
  Hinta ⇄                    Hinta                      Hinta ⇄
  24,99 €                    27,90 €                    15,95 €
  Alko                       Alko                       Tallink Silja
                             vsk. 2022                  vsk. ei tiedossa
```

- `⇄` shows only when both shops have a price. The whole price cell is then a button, at least 44 px high.
  Its spoken label gives the price, shop and vintage mark, and what a tap does.
- Every column is centred in the strip's height, so Tyyppi and Alkoholi sit level with a price of any height. An
  empty line under a value takes no room.
- The strip keeps its height when the shop changes, so the page below does not move: a wine with a mark on either
  price gets the four-line height for both.
- The mark uses the warning colour (`--warn`) and is always text, never colour alone.
- The phone remembers the last chosen shop and uses it for every wine that has that price. Before the first
  choice it is Alko (my call). If the chosen shop has no price for a wine, the other shop's price shows.
- "hinta tarkistettu 27.12." on the details card follows the price on show.

When the mark shows:

| Wine's vintage | Price's vintage | Mark |
|---|---|---|
| 2023 | 2023 | none |
| 2021 | 2022 | vsk. 2022 |
| 2023 | not told | vsk. ei tiedossa |
| none | 2022 | vsk. 2022 |
| none | not told | none |

### Other places a price shows
- **Wishlist:** one price per row, from the remembered shop when there is one. No switch, because a tap on the
  row opens the wine. The vintage mark is the same as on the wine page, on a line of its own under the price.
  The row does not grow: four lines fit beside the bottle (asked for by the user after the release).
- **Scan result:** same mark under the price.
- **Pairing chat:** keeps using the price saved last.

### Database
- New table `wine_prices`: wine, shop, price, currency, url, date checked, vintage (empty = not told). One row
  per wine and shop. Members can read it; only the database functions write it.
- New field `ref_price_vintage` next to the current `ref_price*` fields, accepted wherever they are.
- A trigger on `wines` copies each saved price to its shop's row. Clearing a price removes that shop's row.
- `update_wine`: a change that contains `ref_price` replaces the whole price. Fields left out become empty,
  except the shop, which stays: a corrected amount belongs to the shop it was saved for.
  Otherwise a Tallink Silja price saved after an Alko price would inherit Alko's vintage, link and date.
- `update_wine`: a change that names a shop without an amount edits that shop's own price. If that shop has none,
  the change is refused, so one shop's price is never copied over the other's.
- `get_wine` and `list_wishes` also return the shop prices. The current fields stay, so an app version still
  open on a phone keeps working.
- The migration copies the 19 current prices to the new table.

### Finding prices
- The rule in the chat connector and the label reader changes: the producer, wine and bottle size must match.
  The same vintage is preferred. Another vintage may be saved with its year. If the page does not state a year,
  the vintage is left empty. A bottle picture is not proof of the vintage: Tallink Silja's pictures show 2008
  and 2015 labels.
- The chat connector looks in both shops and saves each price it finds.
- The label reader still returns one price (my call): it has 45 seconds and three searches. The other shop's
  price can be asked for in chat.

## Prices to save after release

- Vintage for the seven Alko prices whose page states it. "Message in a Bottle" stays "not told", because its
  2022 came only from a picture.
- Second price: Ripasso, Gran Coronas and Kung Fu Girl (Tallink Silja, vintage not told), Charles Heidsieck
  (Alko), Caminito a Motel (Alko, 2023).
- First price, all Alko: Bonacosta (2025), Nipozzano (2022), Silk & Spice (2024), Taylor's (2021), Pegasus
  Amarone (2022), Fuga Gold Edition (2025).

## Testing
- Database: saving one shop keeps the other; left-out fields do not carry over; clearing; the copy of current
  prices; read access only.
- App: every row of the mark table; columns centred, same strip height for both shops; switch, memory and fallback; one price has no button; wishlist and scan.
- In the browser at phone width: long shop name, the mark and the switch sign fit in light and dark.

## Release
Database first, then the two server functions, then the app. Going live is asked for separately.
