-- Modo pruebas de la puesta en marcha (plan, sección 7). Lo elige el superadmin al preparar la computadora; una base
-- que ya existía antes de esta versión queda en uso normal.
ALTER TABLE branch_settings ADD COLUMN test_mode INTEGER NOT NULL DEFAULT 0 CHECK (test_mode IN (0, 1));
