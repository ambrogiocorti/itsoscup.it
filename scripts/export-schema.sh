#!/usr/bin/env bash
# Esporta lo schema completo del database di produzione (solo struttura, nessun dato
# degli studenti) in sql/000_schema_baseline.sql. Serve a installare la piattaforma da zero
# per un nuovo cliente, perché le migrazioni 001-039, 041 e 047 non sono nel repository.
#
# Requisiti: Supabase CLI (https://supabase.com/docs/guides/local-development/cli/getting-started)
#            e Docker avviato (la CLI usa pg_dump in un contenitore).
# Uso:
#   1. Supabase > Project Settings > Database > Connection string > "Session pooler": copia l'URI.
#   2. SUPABASE_DB_URL='postgresql://postgres.xxxx:PASSWORD@aws-0-eu-...pooler.supabase.com:5432/postgres' \
#        bash scripts/export-schema.sh
#   3. Controlla il file e fai commit di sql/000_schema_baseline.sql (non contiene password né dati).
set -euo pipefail

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "Imposta SUPABASE_DB_URL con la stringa di connessione del database (vedi commenti nello script)." >&2
  exit 1
fi

cd "$(dirname "$0")/.."
OUT=sql/000_schema_baseline.sql

supabase db dump --db-url "$SUPABASE_DB_URL" --schema public -f "$OUT"

{
  echo "-- 000: schema completo della piattaforma esportato da produzione il $(date +%F)."
  echo "-- Solo struttura (tabelle, viste, funzioni, policy, trigger): nessun dato."
  echo "-- Per un NUOVO progetto Supabase vuoto. Non eseguirlo su un database già in uso."
  echo "-- Dopo questo file eseguire, in ordine, solo le migrazioni con numero più alto di"
  echo "-- quelle già incluse (lo schema esportato contiene già tutte quelle applicate)."
  echo
  cat "$OUT"
} > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"

if grep -qiE "insert into|copy .* from stdin" "$OUT"; then
  echo "Attenzione: il file contiene dati. Controllalo prima del commit." >&2
fi
echo "Creato $OUT"
