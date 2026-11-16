-- Productos y servicios en una sola tabla (plan, sección 3). Dinero en centavos (RD-26).
-- code_key y name_key son el código y el nombre sin mayúsculas ni tildes, para buscar y para no repetir códigos.
-- Un producto lleva categoría, unidad, fracción, vencimiento y costo; un servicio no lleva ninguno.
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('product', 'service')),
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 20),
  code_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  category_id INTEGER REFERENCES categories (id),
  unit_id INTEGER REFERENCES units (id),
  allows_fraction INTEGER CHECK (allows_fraction IN (0, 1)),
  tracks_expiry INTEGER CHECK (tracks_expiry IN (0, 1)),
  cost_cents INTEGER CHECK (cost_cents >= 0),
  -- Precio por la unidad del producto, o precio sugerido del servicio, en esta sucursal.
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0,
  CHECK (
    (kind = 'product' AND category_id IS NOT NULL AND unit_id IS NOT NULL AND allows_fraction IS NOT NULL
      AND tracks_expiry IS NOT NULL AND cost_cents IS NOT NULL)
    OR (kind = 'service' AND category_id IS NULL AND unit_id IS NULL AND allows_fraction IS NULL
      AND tracks_expiry IS NULL AND cost_cents IS NULL)
  )
) STRICT;

CREATE INDEX items_kind_active_name ON items (kind, active, name_key);
CREATE INDEX items_category ON items (category_id);
CREATE INDEX items_unit ON items (unit_id);

-- Otras formas de vender un producto, además de su unidad: saco de 100 libras, caja de 30 pastillas.
-- factor_milli es cuántas unidades del producto trae, en milésimas (RD-26): 100 libras = 100000.
CREATE TABLE item_sale_units (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items (id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  name_key TEXT NOT NULL,
  factor_milli INTEGER NOT NULL CHECK (factor_milli > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (item_id, name_key)
) STRICT;
