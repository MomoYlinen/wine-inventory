import { assertEquals } from "jsr:@std/assert@1";
import { householdChoice } from "./household_choice.ts";

Deno.test("a name means a new household", () => {
  assertEquals(householdChoice({ "household-name": " Koti " }), {
    kind: "new",
    name: "Koti",
  });
});
Deno.test("an id means an existing household", () => {
  assertEquals(householdChoice({ household: "abc" }), {
    kind: "existing",
    id: "abc",
  });
});
Deno.test("neither or both is refused", () => {
  assertEquals(householdChoice({}), null);
  assertEquals(
    householdChoice({ "household-name": "x", household: "y" }),
    null,
  );
  assertEquals(householdChoice({ "household-name": "  " }), null);
});
