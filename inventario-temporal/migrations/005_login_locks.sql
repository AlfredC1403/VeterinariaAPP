-- El bloqueo por intentos fallidos pasa a ser por usuario y equipo (IP). Por usuario solo, cualquiera
-- podía dejar sin entrar al superadmin con 5 intentos cada 15 minutos. La clave es el nombre escrito,
-- exista o no, para que el bloqueo no revele qué usuarios existen.
CREATE TABLE login_locks (
  username text NOT NULL,
  ip text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (username, ip)
);
CREATE INDEX login_locks_updated_at ON login_locks (updated_at);

ALTER TABLE users DROP COLUMN failed_attempts;
ALTER TABLE users DROP COLUMN locked_until;
