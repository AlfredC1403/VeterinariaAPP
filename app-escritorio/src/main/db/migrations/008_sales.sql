-- Ventas (plan, Fase 5). Dinero en centavos y cantidades en milésimas (RD-26). Nada se cambia ni se borra (RD-27):
-- una venta se anula o se devuelve con filas nuevas.

-- id es el UUID que genera la pantalla al abrir la venta: un reintento o un doble Enter no la duplica (RD-30).
-- code es el número que se muestra, con la letra de la sucursal al momento de la venta: P-000123.
CREATE TABLE sales (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  number INTEGER NOT NULL UNIQUE CHECK (number > 0),
  code TEXT NOT NULL UNIQUE,
  -- Suma de las líneas antes de descuentos, descuentos de las líneas, descuento al total y lo cobrado.
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  lines_discount_cents INTEGER NOT NULL CHECK (lines_discount_cents >= 0),
  -- Descuento al total por porcentaje (centésimas: 1250 es 12.5 %) o, sin porcentaje, por monto.
  total_discount_rate INTEGER CHECK (total_discount_rate IS NULL OR total_discount_rate BETWEEN 1 AND 10000),
  total_discount_cents INTEGER NOT NULL CHECK (total_discount_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  -- Efectivo que entregó el cliente y el cambio, si se escribió.
  cash_received_cents INTEGER CHECK (cash_received_cents IS NULL OR cash_received_cents >= 0),
  change_cents INTEGER NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  CHECK (total_cents = subtotal_cents - lines_discount_cents - total_discount_cents)
) STRICT;

CREATE INDEX sales_created ON sales (created_at);

-- Cada línea guarda el nombre, la unidad, el precio y el costo del momento: cambiar el producto después no cambia la venta.
-- id es un UUID: las operaciones de inventario lo guardan en reference_id.
CREATE TABLE sale_lines (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  sale_id TEXT NOT NULL REFERENCES sales (id),
  position INTEGER NOT NULL CHECK (position >= 0),
  item_id INTEGER NOT NULL REFERENCES items (id),
  item_kind TEXT NOT NULL CHECK (item_kind IN ('product', 'service')),
  item_name TEXT NOT NULL,
  sale_unit_id INTEGER REFERENCES item_sale_units (id),
  -- Unidad en que se vendió: la del producto o una de venta (Saco de 100 libras). Un servicio no lleva.
  unit_name TEXT,
  factor_milli INTEGER NOT NULL CHECK (factor_milli > 0),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  -- La cantidad en la unidad del producto: lo que sale del inventario.
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
  -- Precio sugerido del servicio cuando se cobró; el precio cobrado puede ser otro.
  suggested_price_cents INTEGER CHECK (suggested_price_cents IS NULL OR suggested_price_cents > 0),
  gross_cents INTEGER NOT NULL CHECK (gross_cents >= 0),
  discount_rate INTEGER CHECK (discount_rate IS NULL OR discount_rate BETWEEN 1 AND 10000),
  discount_cents INTEGER NOT NULL CHECK (discount_cents >= 0),
  -- Parte de esta línea en el descuento al total: lo que se devuelve de ella sale de net_cents.
  total_discount_share_cents INTEGER NOT NULL CHECK (total_discount_share_cents >= 0),
  net_cents INTEGER NOT NULL CHECK (net_cents >= 0),
  -- Costo de lo vendido, según los lotes de los que salió. Un servicio no lleva.
  cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),
  UNIQUE (sale_id, position),
  CHECK (discount_cents <= gross_cents),
  CHECK (net_cents = gross_cents - discount_cents - total_discount_share_cents),
  CHECK ((item_kind = 'product') = (cost_cents IS NOT NULL AND unit_name IS NOT NULL)),
  CHECK (item_kind = 'service' OR suggested_price_cents IS NULL)
) STRICT;

CREATE INDEX sale_lines_sale ON sale_lines (sale_id, position);
CREATE INDEX sale_lines_item ON sale_lines (item_id);

-- Pago mixto: una fila por método, con lo que cubre del total.
CREATE TABLE sale_payments (
  id INTEGER PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales (id),
  method TEXT NOT NULL CHECK (method IN ('cash', 'transfer', 'card')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  UNIQUE (sale_id, method)
) STRICT;

-- Anulación de una venta, con motivo, usuario y hora (RD-27). id es el UUID de la pantalla (RD-30).
CREATE TABLE sale_voids (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  sale_id TEXT NOT NULL UNIQUE REFERENCES sales (id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

-- Devolución parcial: lo devuelto vuelve al inventario y el monto sale de la caja del día.
CREATE TABLE sale_returns (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  sale_id TEXT NOT NULL REFERENCES sales (id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  refund_cents INTEGER NOT NULL CHECK (refund_cents >= 0),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX sale_returns_sale ON sale_returns (sale_id);
CREATE INDEX sale_returns_created ON sale_returns (created_at);

CREATE TABLE sale_return_lines (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  return_id TEXT NOT NULL REFERENCES sale_returns (id),
  sale_line_id TEXT NOT NULL REFERENCES sale_lines (id),
  -- En la unidad en que se vendió la línea, y en la del producto.
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0),
  refund_cents INTEGER NOT NULL CHECK (refund_cents >= 0)
) STRICT;

CREATE INDEX sale_return_lines_line ON sale_return_lines (sale_line_id);

-- La operación de inventario de cada línea vendida o devuelta se busca por su línea.
CREATE INDEX inventory_operations_reference ON inventory_operations (reference_id) WHERE reference_id IS NOT NULL;

CREATE TRIGGER sales_no_update BEFORE UPDATE ON sales
BEGIN
  SELECT RAISE(ABORT, 'Las ventas no se pueden cambiar');
END;

CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales
BEGIN
  SELECT RAISE(ABORT, 'Las ventas no se pueden borrar');
END;

CREATE TRIGGER sale_lines_no_update BEFORE UPDATE ON sale_lines
BEGIN
  SELECT RAISE(ABORT, 'Las líneas de venta no se pueden cambiar');
END;

CREATE TRIGGER sale_lines_no_delete BEFORE DELETE ON sale_lines
BEGIN
  SELECT RAISE(ABORT, 'Las líneas de venta no se pueden borrar');
END;

CREATE TRIGGER sale_payments_no_update BEFORE UPDATE ON sale_payments
BEGIN
  SELECT RAISE(ABORT, 'Los pagos no se pueden cambiar');
END;

CREATE TRIGGER sale_payments_no_delete BEFORE DELETE ON sale_payments
BEGIN
  SELECT RAISE(ABORT, 'Los pagos no se pueden borrar');
END;

CREATE TRIGGER sale_voids_no_update BEFORE UPDATE ON sale_voids
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de venta no se pueden cambiar');
END;

CREATE TRIGGER sale_voids_no_delete BEFORE DELETE ON sale_voids
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de venta no se pueden borrar');
END;

CREATE TRIGGER sale_returns_no_update BEFORE UPDATE ON sale_returns
BEGIN
  SELECT RAISE(ABORT, 'Las devoluciones no se pueden cambiar');
END;

CREATE TRIGGER sale_returns_no_delete BEFORE DELETE ON sale_returns
BEGIN
  SELECT RAISE(ABORT, 'Las devoluciones no se pueden borrar');
END;

CREATE TRIGGER sale_return_lines_no_update BEFORE UPDATE ON sale_return_lines
BEGIN
  SELECT RAISE(ABORT, 'Las líneas de devolución no se pueden cambiar');
END;

CREATE TRIGGER sale_return_lines_no_delete BEFORE DELETE ON sale_return_lines
BEGIN
  SELECT RAISE(ABORT, 'Las líneas de devolución no se pueden borrar');
END;
