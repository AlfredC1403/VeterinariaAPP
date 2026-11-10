-- Cada producto es de una sola sucursal: lo que se crea o se cambia en una no aparece en las otras.
-- Cada producto existente se copia una vez por sucursal, y cada copia se queda con los lotes,
-- precios y operaciones de su sucursal.
ALTER TABLE products ADD COLUMN branch_id uuid REFERENCES branches (id);

-- Antes, cada producto se veía en todas las sucursales. Para que ninguna pierda un producto ni una
-- operación guardada sin internet, cada producto queda en todas las sucursales activas y en las que
-- tienen lotes, precio u operaciones suyas. Cada sucursal desactiva después los que no use.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM movements m JOIN operations o ON o.id = m.operation_id JOIN batches b ON b.id = m.batch_id
     WHERE o.branch_id <> b.branch_id OR o.product_id <> b.product_id
  ) THEN
    RAISE EXCEPTION 'Hay movimientos cuyo lote es de otra sucursal u otro producto que su operación. Revisarlos antes de migrar.';
  END IF;
END $$;

CREATE TEMP TABLE product_branch_map ON COMMIT DROP AS
WITH pairs AS (
  SELECT product_id, branch_id FROM batches
  UNION SELECT product_id, branch_id FROM product_prices
  UNION SELECT product_id, branch_id FROM operations
  UNION SELECT p.id, b.id FROM products p CROSS JOIN branches b
         WHERE b.active OR NOT EXISTS (SELECT 1 FROM branches WHERE active)
), first_use AS (
  SELECT product_id, branch_id, min(occurred_at) AS first_at FROM operations GROUP BY product_id, branch_id
)
-- El id original se queda en la sucursal que usó el producto primero; si nadie lo usó, en la del
-- cajero que lo creó. Así lo ya registrado conserva su id en la sucursal donde más se usa.
SELECT pairs.product_id, pairs.branch_id,
       CASE WHEN row_number() OVER (
              PARTITION BY pairs.product_id
              ORDER BY f.first_at NULLS LAST,
                       (pairs.branch_id = u.branch_id) DESC NULLS LAST,
                       pairs.branch_id
            ) = 1
            THEN pairs.product_id ELSE gen_random_uuid() END AS new_id
  FROM pairs
  JOIN products p ON p.id = pairs.product_id
  LEFT JOIN users u ON u.id = p.created_by AND u.role = 'cashier'
  LEFT JOIN first_use f ON f.product_id = pairs.product_id AND f.branch_id = pairs.branch_id;

-- El nombre y el código pasan a repetirse entre sucursales, así que su unicidad es por sucursal.
DROP INDEX products_code_key;
DROP INDEX products_name_key;

UPDATE products p SET branch_id = m.branch_id
  FROM product_branch_map m
 WHERE m.product_id = p.id AND m.new_id = p.id;

INSERT INTO products (id, code, name, category_id, unit, allows_fraction, tracks_expiry, active, created_by,
                      created_at, updated_at, branch_id)
SELECT m.new_id, p.code, p.name, p.category_id, p.unit, p.allows_fraction, p.tracks_expiry, p.active, p.created_by,
       p.created_at, p.updated_at, m.branch_id
  FROM product_branch_map m JOIN products p ON p.id = m.product_id
 WHERE m.new_id <> m.product_id;

-- Cada copia queda en la auditoría, con el producto del que salió.
INSERT INTO audit_log (branch_id, action, entity, entity_id, after_value)
SELECT m.branch_id, 'product_split', 'product', m.new_id::text, jsonb_build_object('copiedFrom', m.product_id, 'name', p.name)
  FROM product_branch_map m JOIN products p ON p.id = m.new_id
 WHERE m.new_id <> m.product_id;

UPDATE batches b SET product_id = m.new_id
  FROM product_branch_map m
 WHERE m.product_id = b.product_id AND m.branch_id = b.branch_id AND m.new_id <> m.product_id;

UPDATE product_prices pp SET product_id = m.new_id
  FROM product_branch_map m
 WHERE m.product_id = pp.product_id AND m.branch_id = pp.branch_id AND m.new_id <> m.product_id;

-- Las operaciones no admiten UPDATE; el trigger se suspende solo para pasarlas a la copia de su sucursal.
ALTER TABLE operations DISABLE TRIGGER operations_immutable;
UPDATE operations o SET product_id = m.new_id
  FROM product_branch_map m
 WHERE m.product_id = o.product_id AND m.branch_id = o.branch_id AND m.new_id <> m.product_id;
ALTER TABLE operations ENABLE TRIGGER operations_immutable;

-- Ids viejos de las copias. Una operación registrada sin internet antes de este cambio llega con
-- el id viejo; el servidor la pasa a la copia de su sucursal en vez de rechazarla.
CREATE TABLE product_id_moves (
  old_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES branches (id),
  new_id uuid NOT NULL REFERENCES products (id),
  PRIMARY KEY (old_id, branch_id)
);
INSERT INTO product_id_moves (old_id, branch_id, new_id)
SELECT product_id, branch_id, new_id FROM product_branch_map WHERE new_id <> product_id;

ALTER TABLE products ALTER COLUMN branch_id SET NOT NULL;
CREATE UNIQUE INDEX products_branch_code_key ON products (branch_id, lower(code)) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX products_branch_name_key ON products (branch_id, lower(name));

-- La base de datos impide que un lote, un precio o una operación apunte a un producto de otra sucursal.
ALTER TABLE products ADD CONSTRAINT products_id_branch_key UNIQUE (id, branch_id);
ALTER TABLE batches ADD CONSTRAINT batches_product_branch_fkey
  FOREIGN KEY (product_id, branch_id) REFERENCES products (id, branch_id);
ALTER TABLE product_prices ADD CONSTRAINT product_prices_product_branch_fkey
  FOREIGN KEY (product_id, branch_id) REFERENCES products (id, branch_id);
ALTER TABLE operations ADD CONSTRAINT operations_product_branch_fkey
  FOREIGN KEY (product_id, branch_id) REFERENCES products (id, branch_id);
