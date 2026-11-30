// Paid check against the real Claude API: does the answer written inside a
// tool call stream out as it is generated?
//
//   deno run --allow-net --allow-env \
//     --env-file=/path/to/supabase/.env.local \
//     --config supabase/functions/wine-mcp/deno.json \
//     scripts/pairing-live-check.ts spike
//
// Prints timings and counts only. Never prints the key.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";
const MIN_DELTAS = 5;
const MIN_SPREAD_MS = 300;

const SYSTEM = `Olet kotitalouden viinikellarin pariutusavustaja. Vastaa suomeksi ja kutsu aina työkalua show_proposals.
Kellarissa on nyt nämä viinit:
1. Château Marlowe Reserve 2016, Bordeaux, punainen, 3 pulloa
2. Valle Alta Malbec 2019, Mendoza, punainen, 6 pulloa
3. Domaine des Brumes Chablis 2021, Chablis, valkoinen, 2 pulloa
4. Cantina Rossa Barolo 2015, Piemonte, punainen, 1 pullo
5. Weingut Lindner Riesling Kabinett 2022, Mosel, valkoinen, 4 pulloa
6. Maison Étoile Brut NV, Champagne, kupliva, 2 pulloa`;

const TOOL = {
  name: "show_proposals",
  description:
    "Näytä vastaus ja enintään kolme ehdotusta kellarista. Kirjoita vastaus kenttään answer.",
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      answer: { type: "string", description: "Vastaus jäsenelle" },
      proposals: {
        type: "array",
        items: {
          type: "object",
          properties: {
            wine: { type: "string" },
            label: { type: "string" },
            reason: { type: "string" },
          },
          required: ["wine", "label", "reason"],
        },
      },
      follow_ups: { type: "array", items: { type: "string" } },
    },
    required: ["answer", "proposals", "follow_ups"],
  },
};

async function spike(apiKey: string) {
  const client = new Anthropic({ apiKey });
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);

  let firstEvent: number | null = null;
  const deltas: { at: number; len: number }[] = [];

  // deno-lint-ignore no-explicit-any
  const params: any = {
    model: MODEL,
    max_tokens: 4096,
    output_config: { effort: "low" },
    system: SYSTEM,
    tools: [TOOL],
    messages: [{ role: "user", content: "Teen tänään picanhaa, mitä avataan?" }],
  };
  const stream = client.messages.stream(params);

  for await (const event of stream) {
    if (firstEvent === null) firstEvent = ms();
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "input_json_delta"
    ) {
      deltas.push({ at: ms(), len: event.delta.partial_json.length });
    }
  }
  const final = await stream.finalMessage();
  const total = ms();

  const first = deltas.length ? deltas[0].at : null;
  const last = deltas.length ? deltas[deltas.length - 1].at : null;
  const spread = first !== null && last !== null ? last - first : 0;

  console.log(`ms to first event: ${firstEvent}`);
  console.log(`ms to first input_json_delta: ${first}`);
  console.log(`input_json_delta count: ${deltas.length}`);
  console.log(`ms between first and last delta: ${spread}`);
  console.log(`total ms: ${total}`);
  console.log(`stop_reason: ${final.stop_reason}`);
  console.log(`usage: ${JSON.stringify(final.usage)}`);
  console.log(`delta timeline (ms:len): ${deltas.map((d) => `${d.at}:${d.len}`).join(" ")}`);
  const ok = deltas.length >= MIN_DELTAS && spread >= MIN_SPREAD_MS;
  console.log(`ANSWER STREAMS: ${ok ? "yes" : "no"}`);
}

const mode = Deno.args[0];
const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is missing");
  Deno.exit(1);
}
if (mode === "spike") {
  await spike(apiKey);
} else {
  console.error("usage: pairing-live-check.ts spike");
  Deno.exit(1);
}
