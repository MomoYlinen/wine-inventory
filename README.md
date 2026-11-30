# Wine Inventory

A home wine inventory you run from chat. Send a label photo to Claude, ChatGPT
or Gemini when you buy or drink a bottle, and the assistant updates the stock
through this MCP server. It runs on Supabase (Postgres, Auth, Storage, Edge
Functions).

- Design: [docs/2026-11-30-wine-inventory-design.md](docs/2026-11-30-wine-inventory-design.md)
- Phase 1 plan: [docs/superpowers/plans/2026-11-30-wine-inventory-phase1.md](docs/superpowers/plans/2026-11-30-wine-inventory-phase1.md)

## Local dev

Needs the Supabase CLI, Deno 2 and Docker (Docker Desktop or OrbStack).

```bash
supabase start          # local stack on http://127.0.0.1:54321
supabase db reset       # apply migrations from scratch
supabase test db        # database tests (pgTAP)
```

## Deploy

## Connect Claude / ChatGPT / Gemini

## First load
