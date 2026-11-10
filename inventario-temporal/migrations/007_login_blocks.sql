-- Usuario bloqueado en todos los equipos: se activa cuando queda bloqueado en 3 equipos distintos
-- en un día, y dura hasta que el superadmin le cambia la contraseña o se desbloquea desde la terminal.
-- Va por nombre, como login_locks, para que un usuario que no existe se bloquee igual.
CREATE TABLE login_blocks (
  username text PRIMARY KEY,
  blocked_at timestamptz NOT NULL DEFAULT now()
);
