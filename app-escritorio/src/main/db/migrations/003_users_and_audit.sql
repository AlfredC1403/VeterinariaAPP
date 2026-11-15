-- Usuarios de esta computadora. role guarda el puesto tal como lo nombra la propuesta (plan, sección 3).
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (username = lower(username) AND length(username) BETWEEN 3 AND 40),
  full_name TEXT NOT NULL CHECK (length(trim(full_name)) BETWEEN 1 AND 80),
  role TEXT NOT NULL CHECK (role IN ('cajero', 'administrador', 'superadmin', 'soporte')),
  -- Soporte técnico no tiene clave: solo firma los arreglos hechos directo en la base y nunca inicia sesión.
  password_hash TEXT CHECK ((role = 'soporte') = (password_hash IS NULL)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0
) STRICT;

-- Un solo superadmin y un solo Soporte técnico por computadora.
CREATE UNIQUE INDEX users_single_hidden_role ON users (role) WHERE role IN ('superadmin', 'soporte');

INSERT INTO users (username, full_name, role, created_at, updated_at)
VALUES ('soporte', 'Soporte técnico', 'soporte', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Intentos fallidos por nombre escrito, exista o no el usuario, para que el bloqueo no revele quién existe.
CREATE TABLE login_attempts (
  username TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL
) STRICT;

-- Auditoría (RD-33). before_value y after_value son JSON; username guarda el nombre escrito en un intento fallido.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  user_id INTEGER REFERENCES users (id),
  username TEXT,
  branch_name TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  before_value TEXT,
  after_value TEXT
) STRICT;

CREATE INDEX audit_log_occurred_at ON audit_log (occurred_at);
CREATE INDEX audit_log_user ON audit_log (user_id, occurred_at);
CREATE INDEX audit_log_action ON audit_log (action, occurred_at);

-- La auditoría solo crece: ni la app ni un UPDATE o DELETE escrito a mano la cambian.
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'La auditoría no se puede cambiar');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'La auditoría no se puede borrar');
END;

-- Excepción a RD-33: el superadmin oculto no deja filas en la auditoría; la base lo impide aunque el código falle.
CREATE TRIGGER audit_log_no_superadmin BEFORE INSERT ON audit_log
WHEN NEW.user_id IS NOT NULL AND (SELECT role FROM users WHERE id = NEW.user_id) = 'superadmin'
BEGIN
  SELECT RAISE(ABORT, 'El superadmin no deja auditoría');
END;
