import { assert, assertEquals } from "@std/assert";
import type { Db } from "./db.ts";
import { type JobDeps, runStudioJob, type SearchJob, startStudioJob } from "./studio_job.ts";

const WINE = "11111111-2222-3333-4444-555555555555";

interface World {
  photo?: string | null;
  limit?: boolean;
  missing?: boolean;
  tokenError?: boolean;
  noKey?: boolean;
}
function setup(w: World = {}) {
  const rpc: string[] = [], jobs: SearchJob[] = [];
  const fail = (message: string) => Promise.resolve({ data: null, error: { message } });
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const db = {
    rpc(fn: string) {
      rpc.push(fn);
      if (fn === "count_photo_fetch") return w.limit ? fail("fetch_limit") : ok(1);
      if (fn === "create_photo_upload_token") return w.tokenError ? fail("wine_not_found") : ok("token");
      if (w.missing) return fail("wine_not_found");
      const wine = {
        id: WINE, producer: "Pfaff", name: "Black Tie", vintage: null, color: "sparkling",
        label_photo_path: w.photo ?? null, description: "private notes",
      };
      return ok({ wine });
    },
  } as unknown as Db;
  const admin = {
    rpc(fn: string) {
      rpc.push(fn);
      return ok(fn === "label_photo_version" ? "v1" : [{ wine_id: WINE, member_id: "m1" }]);
    },
  } as unknown as Db;
  const deps: JobDeps = {
    db,
    admin,
    search: w.noKey ? null : (job) => {
      jobs.push(job);
      return Promise.resolve("stored");
    },
  };
  return { deps, rpc, jobs };
}
const start = (pageUrl: string | null = null, replaces: string | null = null) => ({ pageUrl, replaces });

Deno.test("job: hands over what the label says, who asked, and the version read before the wine", async () => {
  const { deps, rpc, jobs } = setup({ photo: "label.jpg" });
  assertEquals(await runStudioJob(WINE, start("https://shop.example/w", "label.jpg"), deps), "stored");
  assertEquals(jobs, [{
    wineId: WINE,
    memberId: "m1",
    about: { producer: "Pfaff", name: "Black Tie", color: "sparkling" } as SearchJob["about"],
    version: "v1",
    pageUrl: "https://shop.example/w",
  }]);
  assertEquals(rpc.slice(0, 3), ["label_photo_version", "get_wine", "count_photo_fetch"]);
});

Deno.test("job: a photo that isn't the app's own label stays, and nothing is searched or counted", async () => {
  for (const [photo, replaces] of [["chosen.jpg", null], ["chosen.jpg", "label.jpg"], [null, "label.jpg"]] as const) {
    const { deps, rpc, jobs } = setup({ photo });
    assertEquals(await runStudioJob(WINE, start(null, replaces), deps), "none");
    assertEquals(jobs, []);
    assertEquals(rpc, ["label_photo_version", "get_wine"]);
  }
});

Deno.test("job: does nothing over the daily limit, for an unknown wine, or without a key", async () => {
  for (const w of [{ limit: true }, { missing: true }, { tokenError: true }, { noKey: true }]) {
    const { deps, jobs } = setup(w);
    assertEquals(await runStudioJob(WINE, start(), deps), "none");
    assertEquals(jobs, []);
  }
  const { deps, rpc } = setup({ noKey: true });
  await runStudioJob(WINE, start(), deps);
  assertEquals(rpc, [], "without a key nothing is counted either");
});

Deno.test("start: says whether a search began, and leaves it running", async () => {
  const good = setup();
  const kept: Promise<unknown>[] = [];
  assertEquals(await startStudioJob(WINE, good.deps, (j) => void kept.push(j)), true);
  assertEquals(await Promise.all(kept), ["stored"]);
  assertEquals(good.jobs.length, 1);
  for (const w of [{ limit: true }, { missing: true }, { noKey: true }, { photo: "chosen.jpg" }]) {
    const { deps, jobs } = setup(w);
    assertEquals(await startStudioJob(WINE, deps, () => assert(false, "nothing to keep running")), false);
    assertEquals(jobs, []);
  }
});
