-- Esquema inicial. Los identificadores son UUID para poder migrar los datos
-- a la aplicación final sin choques de numeración entre sucursales.

CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX branches_name_key ON branches (lower(name));

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  full_name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('cashier', 'admin')),
  branch_id uuid REFERENCES branches (id),
  active boolean NOT NULL DEFAULT true,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (role = 'admin' OR branch_id IS NOT NULL)
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings (key, value) VALUES
  ('expiry_yellow_days', '90'),
  ('expiry_red_days', '30'),
  ('low_stock_min', '"5"');

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX categories_name_key ON categories (lower(name));
INSERT INTO categories (name) VALUES ('Medicinas'), ('Vacunas'), ('Alimento'), ('Accesorios');

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text,
  name text NOT NULL,
  category_id uuid NOT NULL REFERENCES categories (id),
  unit text NOT NULL,
  allows_fraction boolean NOT NULL DEFAULT false,
  tracks_expiry boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX products_code_key ON products (lower(code)) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX products_name_key ON products (lower(name));

-- Mismo catálogo en todas las sucursales, con precio y costo propios de cada una.
CREATE TABLE product_prices (
  product_id uuid NOT NULL REFERENCES products (id),
  branch_id uuid NOT NULL REFERENCES branches (id),
  sale_price_cents bigint NOT NULL CHECK (sale_price_cents >= 0),
  cost_cents bigint CHECK (cost_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, branch_id)
);

CREATE TABLE batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products (id),
  branch_id uuid NOT NULL REFERENCES branches (id),
  lot_code text,
  expires_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX batches_identity_key
  ON batches (product_id, branch_id, coalesce(lower(lot_code), ''), coalesce(expires_on, 'infinity'::date));

-- Una operación es lo que registra una persona: una entrada, una salida o la
-- anulación de otra operación. El id lo genera el navegador para que un
-- reintento no la duplique.
CREATE TABLE operations (
  id uuid PRIMARY KEY,
  branch_id uuid NOT NULL REFERENCES branches (id),
  product_id uuid NOT NULL REFERENCES products (id),
  kind text NOT NULL CHECK (kind IN ('entry', 'output', 'void')),
  reason text NOT NULL,
  note text,
  voids_operation_id uuid UNIQUE REFERENCES operations (id),
  user_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'void') = (voids_operation_id IS NOT NULL))
);
CREATE INDEX operations_branch_created_idx ON operations (branch_id, created_at DESC);
CREATE INDEX operations_product_idx ON operations (product_id, created_at DESC);

-- El stock de un lote es la suma de sus movimientos. No hay columna de existencia.
CREATE TABLE movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES operations (id),
  batch_id uuid NOT NULL REFERENCES batches (id),
  quantity numeric(14, 3) NOT NULL CHECK (quantity <> 0),
  unit_cost_cents bigint CHECK (unit_cost_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX movements_batch_idx ON movements (batch_id);
CREATE INDEX movements_operation_idx ON movements (operation_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users (id),
  branch_id uuid REFERENCES branches (id),
  action text NOT NULL,
  entity text,
  entity_id text,
  before_value jsonb,
  after_value jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);

CREATE FUNCTION reject_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % no admite cambios ni borrados', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER operations_immutable BEFORE UPDATE OR DELETE ON operations
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER movements_immutable BEFORE UPDATE OR DELETE ON movements
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_change();
