#!/usr/bin/env bash
# Respaldo diario de la base de datos y prueba de que se puede restaurar (RD-34).
# Se ejecuta como el usuario postgres del sistema. Variables opcionales:
#   DB_NAME       base a respaldar (inventario)
#   BACKUP_DIR    carpeta de respaldos (/var/backups/inventario)
#   KEEP_DAYS     días que se conservan los respaldos (30)
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"

DB_NAME="${DB_NAME:-inventario}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/inventario}"
KEEP_DAYS="${KEEP_DAYS:-30}"
STAMP="$(date +%Y-%m-%d_%H%M)"
CHECK_DB="${DB_NAME}_restore_check"
TMP_FILE="${BACKUP_DIR}/.${DB_NAME}-${STAMP}.dump.partial"
FINAL_FILE="${BACKUP_DIR}/${DB_NAME}-${STAMP}.dump"

# Este script corre como superusuario, pero las tablas son del usuario de la app, que puede cambiarlas
# por vistas o agregarles funciones propias. Por eso la restauración y las consultas de comprobación
# se hacen con el rol dueño de la base: así esas funciones nunca corren como superusuario.
OWNER="$(psql --no-psqlrc --tuples-only --no-align --dbname=postgres \
  --command="SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname = '${DB_NAME}'")"
if [ -z "$OWNER" ]; then
  echo "No existe la base $DB_NAME." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
cleanup() {
  rm -f "$TMP_FILE"
  dropdb --if-exists "$CHECK_DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

pg_dump --format=custom --file="$TMP_FILE" "$DB_NAME"

# Restaura el respaldo en una base aparte y compara que estén todas las migraciones y tablas.
dropdb --if-exists "$CHECK_DB"
createdb --owner="$OWNER" "$CHECK_DB"
pg_restore --no-owner --role="$OWNER" --exit-on-error --dbname="$CHECK_DB" "$TMP_FILE"

count() {
  PGOPTIONS="$PGOPTIONS -c role=$OWNER" psql --no-psqlrc --tuples-only --no-align --dbname="$1" --command="$2"
}
LIVE_MIGRATIONS="$(count "$DB_NAME" 'SELECT count(*) FROM public.schema_migrations')"
RESTORED_MIGRATIONS="$(count "$CHECK_DB" 'SELECT count(*) FROM public.schema_migrations')"
if [ "$LIVE_MIGRATIONS" != "$RESTORED_MIGRATIONS" ]; then
  echo "El respaldo restaurado tiene $RESTORED_MIGRATIONS migraciones y la base tiene $LIVE_MIGRATIONS." >&2
  exit 1
fi
for table in users branches products batches operations movements audit_log; do
  count "$CHECK_DB" "SELECT count(*) FROM public.$table" >/dev/null
done
RESTORED_OPERATIONS="$(count "$CHECK_DB" 'SELECT count(*) FROM public.operations')"

mv "$TMP_FILE" "$FINAL_FILE"
chmod 600 "$FINAL_FILE"
find "$BACKUP_DIR" -name "${DB_NAME}-*.dump" -type f -mtime +"$KEEP_DAYS" -delete

echo "Respaldo verificado: $FINAL_FILE ($RESTORED_OPERATIONS operaciones)"
