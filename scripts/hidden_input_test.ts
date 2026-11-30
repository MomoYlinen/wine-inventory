import { assertEquals } from "jsr:@std/assert@1";
import { typedText } from "./hidden_input.ts";

const bytes = (...xs: number[]) => new Uint8Array(xs);
Deno.test("UTF-8 letters like ä survive", () => {
  assertEquals(typedText(bytes(0xc3, 0xa4, 0x62, 0x0d)), "äb");
});
Deno.test("backspace removes a whole letter, not one byte", () => {
  assertEquals(typedText(bytes(0x61, 0xc3, 0xa4, 0x7f, 0x0d)), "a");
});
Deno.test("input stops at Enter", () => {
  assertEquals(typedText(bytes(0x78, 0x0a, 0x79)), "x");
});
