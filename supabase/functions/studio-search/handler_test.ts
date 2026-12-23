import { assertEquals } from "@std/assert";
import type { SearchJob } from "../wine-mcp/studio_job.ts";
import { handleSearch } from "./handler.ts";

const JOB: SearchJob = { wineId: "w1", memberId: "m1", about: { producer: "P" }, version: "v1", pageUrl: null };
function setup(o: { result?: "stored" | "none"; noKey?: boolean } = {}) {
  const jobs: SearchJob[] = [], kept: Promise<unknown>[] = [];
  const call = (body: unknown = JOB, init: RequestInit = {}) =>
    handleSearch(
      new Request("http://x/studio-search", {
        method: "POST",
        headers: { authorization: "Bearer service" },
        body: typeof body === "string" ? body : JSON.stringify(body),
        ...init,
      }),
      {
        serviceKey: "service",
        search: o.noKey ? null : (j) => {
          jobs.push(j);
          return Promise.resolve(o.result ?? "stored");
        },
        keepAlive: (p) => void kept.push(p),
      },
    );
  return { call, jobs, kept };
}

Deno.test("does the search, keeps it running and says whether a photo was stored", async () => {
  for (const [result, stored] of [["stored", true], ["none", false]] as const) {
    const { call, jobs, kept } = setup({ result });
    const res = await call();
    assertEquals([res.status, await res.json()], [200, { stored }]);
    assertEquals(jobs, [JOB]);
    assertEquals(kept.length, 1);
  }
});

Deno.test("only our own functions, only whole jobs, only with a key: anything else costs nothing", async () => {
  const { call, jobs } = setup();
  for (const authorization of ["", "Bearer nope", "Bearer services", "Bearer "]) {
    assertEquals((await call(JOB, { headers: { authorization } })).status, 401);
  }
  assertEquals((await call(null, { method: "GET", body: null })).status, 405);
  for (const body of ["", "nope", "null", {}, { ...JOB, memberId: "" }]) assertEquals((await call(body)).status, 400);
  assertEquals((await setup({ noKey: true }).call()).status, 400);
  assertEquals(jobs, []);
});
