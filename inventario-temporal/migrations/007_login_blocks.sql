-- Usuario bloqueado en todos los equipos: se activa cuando queda bloqueado en 3 equipos distintos
-- en un día, y dura hasta que el superadmin le cambia la contraseña o se desbloquea desde la terminal.
-- Va por nombre, como login_locks, para que un usuario que no existe se bloquee igual.
CREATE TABLE login_blocks (
  username text PRIMARY KEY,
  blocked_at timestamptz NOT NULL DEFAULT now()
);

-- Cada vez que un equipo queda bloqueado. Es aparte de login_locks porque esa fila se reinicia con
-- el siguiente intento o con un acierto, y el equipo tiene que seguir contando durante el día.
CREATE TABLE login_lock_events (
  username text NOT NULL,
  ip text NOT NULL,
  locked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_lock_events_username_idx ON login_lock_events (username, locked_at);
