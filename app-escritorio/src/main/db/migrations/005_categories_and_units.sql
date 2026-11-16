-- Catálogos de los productos (plan, Fase 3). No se borran: se desactivan, y lo que ya los usa los conserva.
-- name_key es el nombre sin mayúsculas ni tildes: "Galón" y "galon" son la misma unidad.
CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  name_key TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0
) STRICT;

-- La unidad en que se cuenta la existencia de un producto (libra, pastilla, frasco), en minúscula y en singular.
CREATE TABLE units (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60 AND name = lower(name)),
  name_key TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0
) STRICT;
