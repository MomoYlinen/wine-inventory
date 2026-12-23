import { assertEquals } from "@std/assert";
import { storeLabelPhoto, storeLabelPhotoIfEmpty, storeLabelPhotoIfUnchanged } from "./upload.ts";
import type { Db } from "./tools.ts";

const WINE = "11111111-2222-3333-4444-555555555555";

function fakeAdmin(stored: boolean) {
  const calls = {
    uploaded: [] as string[],
    removed: [] as string[][],
    rpc: [] as Record<string, unknown>[],
    fns: [] as string[],
  };
  const admin = {
    storage: {
      from: () => ({
        upload: (key: string) => {
          calls.uploaded.push(key);
          return Promise.resolve({ error: null });
        },
        remove: (keys: string[]) => {
          calls.removed.push(keys);
          return Promise.resolve({ error: null });
        },
      }),
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      calls.fns.push(fn);
      calls.rpc.push(args);
      return Promise.resolve({ data: stored, error: null });
    },
  } as unknown as Db;
  return { admin, calls };
}
const bytes = new Uint8Array([1, 2, 3]);

Deno.test("storeLabelPhoto replaces whatever the wine had", async () => {
  const { admin, calls } = fakeAdmin(true);
  const key = await storeLabelPhoto(admin, WINE, "m1", bytes, "image/jpeg", "own");
  assertEquals(calls.uploaded, [key]);
  assertEquals(calls.rpc[0].p_only_if_empty, undefined);
  assertEquals(calls.removed, []);
});

Deno.test("storeLabelPhotoIfEmpty stores the photo for a wine without one", async () => {
  const { admin, calls } = fakeAdmin(true);
  assertEquals(await storeLabelPhotoIfEmpty(admin, WINE, "m1", bytes, "image/jpeg", "web"), true);
  assertEquals(calls.rpc[0].p_only_if_empty, true);
  assertEquals(calls.rpc[0].p_kind, "web");
  assertEquals(calls.removed, []);
});

Deno.test("storeLabelPhotoIfEmpty leaves a wine's photo alone and removes its own unused file", async () => {
  const { admin, calls } = fakeAdmin(false);
  assertEquals(await storeLabelPhotoIfEmpty(admin, WINE, "m1", bytes, "image/jpeg", "web"), false);
  assertEquals(calls.removed, [calls.uploaded]);
});

Deno.test("storeLabelPhotoIfUnchanged replaces only the photo the search started from", async () => {
  for (const expected of [null, `${WINE}-1.jpg`]) {
    const { admin, calls } = fakeAdmin(true);
    assertEquals(await storeLabelPhotoIfUnchanged(admin, WINE, "m1", bytes, "image/webp", "web", expected), true);
    assertEquals(calls.fns, ["replace_label_photo"]);
    assertEquals(calls.rpc[0].p_expected, expected);
    assertEquals(calls.removed, []);
  }
});

Deno.test("storeLabelPhotoIfUnchanged leaves a photo chosen meanwhile and removes its own unused file", async () => {
  const { admin, calls } = fakeAdmin(false);
  assertEquals(await storeLabelPhotoIfUnchanged(admin, WINE, "m1", bytes, "image/webp", "web", null), false);
  assertEquals(calls.removed, [calls.uploaded]);
});
