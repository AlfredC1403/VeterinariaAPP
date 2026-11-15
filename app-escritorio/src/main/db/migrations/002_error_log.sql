-- Errores inesperados (RD-35). Solo se agregan filas; user_id se llena desde la Fase 2, cuando haya usuarios.
CREATE TABLE error_log (
  id INTEGER PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  user_id INTEGER,
  screen TEXT,
  source TEXT NOT NULL CHECK (source IN ('main', 'renderer')),
  message TEXT NOT NULL,
  detail TEXT
) STRICT;

CREATE INDEX error_log_occurred_at ON error_log (occurred_at);
