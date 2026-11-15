-- Datos de esta sucursal, en una sola fila. Las fases siguientes agregan columnas con migraciones nuevas.
CREATE TABLE branch_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  branch_name TEXT CHECK (branch_name IS NULL OR length(trim(branch_name)) BETWEEN 1 AND 60),
  -- NULL: sigue el tema de Windows.
  theme TEXT CHECK (theme IS NULL OR theme IN ('light', 'dark')),
  updated_at TEXT NOT NULL,
  -- El respaldo usa updated_at y change_count para saber qué filas subir (plan, sección 3).
  change_count INTEGER NOT NULL DEFAULT 0
) STRICT;

INSERT INTO branch_settings (id, updated_at) VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
