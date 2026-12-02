#!/usr/bin/env bash
# Rehearse the households migration on a copy of production data, locally.
#
#   scripts/households-rehearsal.sh <outdir>                      # dumps production (read-only), then rehearses
#   REHEARSAL_DUMP=<file> scripts/households-rehearsal.sh <outdir>  # uses an existing data dump, never touches production
#
# <outdir> must be outside the repo; it receives prod-data.sql (unless REHEARSAL_DUMP is set), before.txt, after.txt.
# Needs: supabase CLI, docker (psql runs inside the local db container), the local stack running.
# The dump is `--data-only` of every schema except Supabase's internal ones, so it includes auth.users
# (the members FK needs them) and storage rows; it is loaded with triggers off (session_replication_role=replica).
# WARNING: this resets the LOCAL database twice. At the end it runs `supabase db reset --local` to restore the full
# current schema (with seed), so any local data is lost.
set -euo pipefail
umask 077   # the production dump holds emails and password hashes: owner-only

out="${1:?usage: households-rehearsal.sh <outdir>}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
container="${DB_CONTAINER:-supabase_db_wine-inventory}"

mkdir -p "$out"
out="$(cd "$out" && pwd)"
case "$out/" in "$repo"/*) echo "refusing: outdir must be outside the repo" >&2; exit 1;; esac

cd "$repo"
db_url="$(supabase status -o env 2>/dev/null | sed -n 's/^DB_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')"
case "$db_url" in
  *@127.0.0.1:54322/*) ;;
  *) echo "refusing: local DB URL is '$db_url', expected 127.0.0.1:54322" >&2; exit 1;;
esac

created_dump=""
dirty=0
cleanup() {
  rc=$?
  trap - EXIT
  set +e
  msg="cleaned up:"
  if [ "$dirty" -eq 1 ]; then
    echo "restoring the local stack: supabase db reset --local (full current schema)"
    if supabase db reset --local >/dev/null 2>&1; then msg="$msg local database reset to the full current schema;"
    else msg="$msg LOCAL RESET FAILED, run supabase db reset --local yourself;"; rc=1; fi
  fi
  if [ -n "$created_dump" ] && [ -e "$created_dump" ]; then
    if [ "${KEEP:-}" = 1 ]; then msg="$msg KEEP=1, kept $created_dump (delete it yourself);"
    else rm -f "$created_dump"; msg="$msg deleted $created_dump;"; fi
  fi
  echo "$msg exit $rc"
  exit "$rc"
}
trap cleanup EXIT

sql() { docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
snapshot() { sql -At < scripts/households-snapshot.sql; }

if [ -n "${REHEARSAL_DUMP:-}" ]; then
  dump="$REHEARSAL_DUMP"
  echo "1/4 using existing dump $dump (production not contacted)"
else
  dump="$out/prod-data.sql"
  created_dump="$dump"
  echo "1/4 dumping production data (read-only)"
  supabase db dump --linked --data-only -f "$dump"
fi
[ -s "$dump" ] || { echo "dump is missing or empty: $dump" >&2; exit 1; }

dirty=1
echo "2/4 local reset to the production schema (20261205000001), loading the dump"
supabase db reset --local --version 20261205000001
# Start from empty tables so the dump's rows (users, buckets, ...) do not collide with seed rows.
sql -c "truncate auth.users, storage.buckets, public.members, public.wines cascade"
sql < "$dump"
users="$(sql -At -c 'select count(*) from auth.users')"
members="$(sql -At -c 'select count(*) from public.members')"
wines="$(sql -At -c 'select count(*) from public.wines')"
events="$(sql -At -c 'select count(*) from public.events')"
echo "    auth.users=$users members=$members wines=$wines events=$events"
if [ "$users" -eq 0 ] || [ "$members" -eq 0 ] || [ "$wines" -eq 0 ] || [ "$events" -eq 0 ]; then
  echo "load failed: auth.users, members, wines or events is empty" >&2; exit 1
fi

echo "3/4 snapshot, migrate, snapshot"
snapshot > "$out/before.txt"
echo "before.txt:"; grep '^count ' "$out/before.txt" | sed 's/^/    /'
supabase migration up --local
snapshot > "$out/after.txt"

echo "4/4 compare"
status=0
if diff "$out/before.txt" "$out/after.txt"; then
  echo "diff: empty ($(wc -l < "$out/before.txt" | tr -d ' ') lines compared)"
else
  echo "DIFF IS NOT EMPTY" >&2; status=1
fi
echo "rows not in Koti, per table:"
non_koti="$(sql -At <<'SQL'
with k as (select id from public.households where name = 'Koti')
select t || ' ' || n from (
  select 'members' t, count(*) n from public.members where household_id is distinct from (select id from k)
  union all select 'events', count(*) from public.events where household_id is distinct from (select id from k)
  union all select 'reviews', count(*) from public.reviews where household_id is distinct from (select id from k)
  union all select 'wishes', count(*) from public.wishes where household_id is distinct from (select id from k)
  union all select 'tastings', count(*) from public.tastings where household_id is distinct from (select id from k)
  union all select 'photo_upload_tokens', count(*) from public.photo_upload_tokens where household_id is distinct from (select id from k)
  union all select 'label_reads', count(*) from public.label_reads where household_id is distinct from (select id from k)
  union all select 'pairing_chats', count(*) from public.pairing_chats where household_id is distinct from (select id from k)
) x order by 1;
SQL
)"
echo "$non_koti" | sed 's/^/    /'
if echo "$non_koti" | grep -v ' 0$' | grep -q .; then echo "NON-KOTI ROWS FOUND" >&2; status=1; fi

exit "$status"
