#!/usr/bin/env bash
# Actualización automática de la web temporal. La ejecuta root con inventario-update.timer cada 5 minutos.
# Si la rama main tiene una versión nueva: respaldo, descarga, dependencias y servicios si cambiaron,
# reinicio y comprobación de que la aplicación responde. Si algo falla, vuelve a la versión anterior.
# Variables opcionales (las pruebas las usan para correr fuera del servidor):
#   APP_DIR       copia del repositorio (/opt/inventario/app)
#   APP_USER      usuario dueño de la copia y de la llave de GitHub (inventario)
#   BRANCH        rama que se instala (main)
#   HEALTH_URL    dirección que tiene que responder después de reiniciar
#   SYSTEMD_DIR   carpeta de los servicios de systemd (/etc/systemd/system)
#   LOCK_FILE     candado para que no corran dos actualizaciones a la vez
#   HEALTH_TRIES  intentos de la comprobación, uno por segundo (30)
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/inventario/app}"
APP_USER="${APP_USER:-inventario}"
BRANCH="${BRANCH:-main}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/auth/me}"
SYSTEMD_DIR="${SYSTEMD_DIR:-/etc/systemd/system}"
LOCK_FILE="${LOCK_FILE:-/run/inventario-update.lock}"
HEALTH_TRIES="${HEALTH_TRIES:-30}"
APP="$APP_DIR/inventario-temporal"

as_app() { sudo -H -u "$APP_USER" -- "$@"; }
git_app() { as_app git -C "$APP_DIR" "$@"; }

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "Ya hay una actualización en curso."
  exit 0
fi

git_app fetch --quiet origin "$BRANCH"
CURRENT="$(git_app rev-parse HEAD)"
TARGET="$(git_app rev-parse "origin/$BRANCH")"
if [ "$CURRENT" = "$TARGET" ]; then
  exit 0
fi

# Solo avanza sobre lo que ya está instalado: un cambio hecho a mano en el servidor no se pisa.
if ! git_app merge-base --is-ancestor "$CURRENT" "$TARGET"; then
  echo "La copia del servidor tiene commits que no están en $BRANCH. No se actualiza: revisar a mano." >&2
  exit 1
fi
if [ -n "$(git_app status --porcelain --untracked-files=no)" ]; then
  echo "Hay archivos modificados en $APP_DIR. No se actualiza: revisar a mano." >&2
  exit 1
fi

changed() {
  if git_app diff --quiet "$CURRENT" "$TARGET" -- "$@"; then return 1; fi
  return 0
}

install_units() {
  cp "$APP"/deploy/*.service "$APP"/deploy/*.timer "$SYSTEMD_DIR"/
  systemctl daemon-reload
}

healthy() {
  local code
  for _ in $(seq "$HEALTH_TRIES"); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" || true)"
    # Sin sesión la dirección responde 401: basta con que la aplicación conteste sin error 5xx.
    if [ "$code" != "000" ] && [ "$code" -lt 500 ]; then return 0; fi
    sleep 1
  done
  return 1
}

DEPS_CHANGED=false
UNITS_CHANGED=false
changed inventario-temporal/package-lock.json && DEPS_CHANGED=true
changed inventario-temporal/deploy && UNITS_CHANGED=true

rollback() {
  echo "Volviendo a la versión ${CURRENT:0:7}." >&2
  git_app reset --quiet --hard "$CURRENT"
  if [ "$DEPS_CHANGED" = true ]; then (cd "$APP" && as_app npm ci --omit=dev --no-audit --no-fund); fi
  if [ "$UNITS_CHANGED" = true ]; then install_units; fi
  systemctl restart inventario
}

echo "Versión nueva: ${CURRENT:0:7} -> ${TARGET:0:7}. Respaldo antes de actualizar."
systemctl start inventario-backup

git_app merge --quiet --ff-only "$TARGET"
if [ "$DEPS_CHANGED" = true ] && ! (cd "$APP" && as_app npm ci --omit=dev --no-audit --no-fund); then
  echo "No se pudieron instalar las dependencias de la versión nueva." >&2
  rollback
  exit 1
fi
if [ "$UNITS_CHANGED" = true ]; then install_units; fi

# Las migraciones nuevas se aplican solas al arrancar. Si la versión nueva no responde, se vuelve a la
# anterior; una migración ya aplicada queda, y el respaldo de arriba permite restaurar la base si hace falta.
systemctl restart inventario
if ! healthy; then
  echo "La versión ${TARGET:0:7} no respondió después de reiniciar." >&2
  rollback
  exit 1
fi
echo "Actualizado a ${TARGET:0:7}."
