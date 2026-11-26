#!/usr/bin/env bash
# Actualización automática de la web temporal. La ejecuta root con inventario-update.timer cada 2 horas,
# desde la copia instalada en /usr/local/sbin/inventario-auto-update.
# Si la rama main tiene una versión nueva: respaldo, descarga, dependencias, servicios y scripts si cambiaron,
# reinicio y comprobación de que la aplicación responde. Si algo falla después de descargar, vuelve a la
# versión anterior y no reintenta ese commit hasta que main cambie.
# Root nunca ejecuta ni copia archivos de la carpeta de trabajo, que puede escribir el usuario de la app:
# los servicios y scripts se escriben desde los objetos de git del commit.
# Variables opcionales (las pruebas las usan para correr fuera del servidor):
#   APP_DIR       copia del repositorio (/opt/inventario/app)
#   APP_USER      usuario dueño de la copia y de la llave de GitHub (inventario)
#   APP_HOME      carpeta personal de ese usuario (la de /etc/passwd)
#   BRANCH        rama que se instala (main)
#   SYSTEMD_DIR   carpeta de los servicios de systemd (/etc/systemd/system)
#   SBIN_DIR      carpeta de los scripts que ejecuta root (/usr/local/sbin)
#   LOCK_FILE     candado para que no corran dos actualizaciones a la vez
#   FAILED_FILE   último commit que falló (/var/lib/inventario-update/failed)
#   HEALTH_SECONDS  segundos que espera a que la aplicación responda (90, para dar tiempo a las migraciones)
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/inventario/app}"
APP_USER="${APP_USER:-inventario}"
APP_HOME="${APP_HOME:-$(getent passwd "$APP_USER" | cut -d: -f6)}"
BRANCH="${BRANCH:-main}"
SYSTEMD_DIR="${SYSTEMD_DIR:-/etc/systemd/system}"
SBIN_DIR="${SBIN_DIR:-/usr/local/sbin}"
LOCK_FILE="${LOCK_FILE:-/run/inventario-update.lock}"
FAILED_FILE="${FAILED_FILE:-/var/lib/inventario-update/failed}"
HEALTH_SECONDS="${HEALTH_SECONDS:-90}"
APP="$APP_DIR/inventario-temporal"

# Archivos que root instala, siempre con esta lista fija. Un servicio nuevo se agrega aquí y se habilita a mano.
UNITS=(inventario.service inventario-backup.service inventario-backup.timer inventario-update.service inventario-update.timer)
SCRIPTS=("auto-update.sh:inventario-auto-update" "backup.sh:inventario-backup")

# Con salida al journal, el prefijo <3> o <4> le da prioridad de error o aviso (journalctl -p warning).
ERR=""
WARN=""
if [ -n "${JOURNAL_STREAM:-}" ]; then
  ERR="<3>"
  WARN="<4>"
fi
error() { echo "$ERR$*" >&2; }
warn() { echo "$WARN$*" >&2; }

# setpriv en lugar de sudo para no dejar una sesión de sudo en el journal en cada revisión.
as_app() {
  setpriv --reuid="$APP_USER" --regid="$APP_USER" --init-groups \
    env HOME="$APP_HOME" USER="$APP_USER" LOGNAME="$APP_USER" \
    GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4" \
    "$@"
}
git_app() { as_app git --no-replace-objects -C "$APP_DIR" "$@"; }

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "Ya hay una actualización en curso."
  exit 0
fi

if ! git_app fetch --quiet origin "$BRANCH"; then
  error "No se pudo descargar la rama $BRANCH. Se vuelve a intentar en la próxima revisión."
  exit 1
fi
CURRENT="$(git_app rev-parse HEAD)"
TARGET="$(git_app rev-parse "origin/$BRANCH")"
if [ "$CURRENT" = "$TARGET" ]; then
  exit 0
fi

if [ -f "$FAILED_FILE" ] && [ "$(cat "$FAILED_FILE")" = "$TARGET" ]; then
  warn "La versión ${TARGET:0:7} ya falló y no se reintenta hasta que $BRANCH cambie. Sigue la ${CURRENT:0:7}."
  exit 0
fi

# Solo avanza sobre lo que ya está instalado: un cambio hecho a mano en el servidor no se pisa.
if ! git_app merge-base --is-ancestor "$CURRENT" "$TARGET"; then
  error "La copia del servidor tiene commits que no están en $BRANCH. No se actualiza: revisar a mano."
  exit 1
fi
if [ -n "$(git_app status --porcelain --untracked-files=no)" ]; then
  error "Hay archivos modificados en $APP_DIR. No se actualiza: revisar a mano."
  exit 1
fi

# git diff --quiet sale con 1 si hay cambios y con más de 1 si falla.
changed() {
  local rc=0
  git_app diff --quiet "$CURRENT" "$TARGET" -- "$@" || rc=$?
  case "$rc" in
    0) return 1 ;;
    1) return 0 ;;
    *)
      error "No se pudo comparar ${CURRENT:0:7} con ${TARGET:0:7}. No se actualiza."
      exit 1
      ;;
  esac
}

# Escribe un archivo del commit con rename, para que el script en ejecución siga leyendo su versión.
install_blob() {
  local rev="$1" path="inventario-temporal/$2" dest="$3" mode="$4"
  git_app cat-file -e "$rev:$path" 2>/dev/null || return 0
  git_app show "$rev:$path" >"$dest.new" && chmod "$mode" "$dest.new" && mv -f "$dest.new" "$dest" && return 0
  rm -f "$dest.new"
  return 1
}

install_system() {
  local rev="$1" unit pair rc=0
  for unit in "${UNITS[@]}"; do install_blob "$rev" "deploy/$unit" "$SYSTEMD_DIR/$unit" 0644 || rc=1; done
  for pair in "${SCRIPTS[@]}"; do install_blob "$rev" "scripts/${pair%%:*}" "$SBIN_DIR/${pair#*:}" 0755 || rc=1; done
  return "$rc"
}

install_deps() { (cd "$APP" && as_app npm ci --omit=dev --no-audit --no-fund); }

app_port() {
  local port
  port="$(sed -n 's/^PORT=//p' "$APP/.env" 2>/dev/null | tail -n 1 | tr -d "\"' \r" || true)"
  case "$port" in '' | *[!0-9]*) echo 3000 ;; *) echo "$port" ;; esac
}

healthy() {
  local code url deadline=$((SECONDS + HEALTH_SECONDS))
  url="http://127.0.0.1:$(app_port)/api/auth/me"
  while true; do
    code="$(curl -s -o /dev/null --max-time 3 -w '%{http_code}' "$url" || true)"
    # Sin sesión la dirección responde 401: basta con que la aplicación conteste sin error 5xx.
    if [[ "$code" =~ ^[1-4][0-9][0-9]$ ]]; then return 0; fi
    if [ "$SECONDS" -ge "$deadline" ]; then return 1; fi
    sleep 1
  done
}

DEPS_CHANGED=false
SYSTEM_CHANGED=false
if changed inventario-temporal/package-lock.json; then DEPS_CHANGED=true; fi
if changed inventario-temporal/deploy inventario-temporal/scripts/auto-update.sh inventario-temporal/scripts/backup.sh; then
  SYSTEM_CHANGED=true
fi

remember_failed() { mkdir -p "$(dirname "$FAILED_FILE")" && echo "$TARGET" >"$FAILED_FILE"; }

# Cada paso sigue aunque otro falle: lo importante es que la aplicación quede arrancada con la versión anterior.
rollback() {
  set +e
  error "Volviendo a la versión ${CURRENT:0:7}."
  git_app reset --quiet --hard "$CURRENT" || error "No se pudo volver el código a ${CURRENT:0:7}."
  if [ "$DEPS_CHANGED" = true ]; then
    install_deps || error "No se pudieron reinstalar las dependencias de ${CURRENT:0:7}."
  fi
  if [ "$SYSTEM_CHANGED" = true ]; then
    install_system "$CURRENT" || error "No se pudieron reinstalar los servicios de ${CURRENT:0:7}."
    systemctl daemon-reload || error "No se pudo recargar systemd."
  fi
  systemctl restart inventario || error "No se pudo reiniciar la aplicación."
  if healthy; then
    warn "La versión ${CURRENT:0:7} responde. ${TARGET:0:7} no se reintenta hasta que $BRANCH cambie."
  else
    error "La versión anterior ${CURRENT:0:7} tampoco responde. Restaurar el respaldo hecho antes de actualizar."
  fi
  remember_failed || error "No se pudo guardar ${TARGET:0:7} como versión fallida."
}

on_exit() {
  local rc=$?
  trap - EXIT
  if [ "$rc" -ne 0 ]; then
    rollback
    exit 1
  fi
}

echo "Versión nueva: ${CURRENT:0:7} -> ${TARGET:0:7}. Respaldo antes de actualizar."
if ! systemctl start inventario-backup; then
  error "No se pudo hacer el respaldo. No se actualiza; se vuelve a intentar en la próxima revisión."
  exit 1
fi

if ! git_app merge --quiet --ff-only "$TARGET"; then
  error "No se pudo aplicar ${TARGET:0:7} sobre la copia del servidor. No se reintenta hasta que $BRANCH cambie."
  remember_failed
  exit 1
fi

trap on_exit EXIT
trap 'exit 1' TERM INT

if [ "$DEPS_CHANGED" = true ] && ! install_deps; then
  error "No se pudieron instalar las dependencias de la versión ${TARGET:0:7}."
  exit 1
fi
if [ "$SYSTEM_CHANGED" = true ]; then
  install_system "$TARGET"
  systemctl daemon-reload
fi

# Las migraciones nuevas se aplican solas al arrancar. Una migración ya aplicada queda aunque se vuelva atrás;
# el respaldo de arriba permite restaurar la base.
systemctl restart inventario
if ! healthy; then
  error "La versión ${TARGET:0:7} no respondió después de reiniciar."
  exit 1
fi

trap - EXIT TERM INT
rm -f "$FAILED_FILE"
echo "Actualizado a ${TARGET:0:7}."
