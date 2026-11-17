-- Inventario por lotes (plan, Fase 4). La existencia es la suma de los movimientos (RD-28): no hay columna de saldo.
-- Cantidades en milésimas de la unidad del producto y dinero en centavos (RD-26).

-- Un lote por producto y fecha de vencimiento. Lo que no vence va a un solo lote sin fecha.
CREATE TABLE lots (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items (id),
  expires_on TEXT CHECK (expires_on IS NULL OR expires_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX lots_item_expiry ON lots (item_id, coalesce(expires_on, ''));

-- Cada operación que mueve existencia: una entrada, un ajuste, una anulación y, desde la Fase 5, las ventas.
-- id es el UUID que genera la pantalla al abrir el formulario: un reintento no duplica la operación (RD-30).
-- Una anulación apunta a la operación que anula, y cada operación se anula una sola vez.
CREATE TABLE inventory_operations (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  item_id INTEGER NOT NULL REFERENCES items (id),
  kind TEXT NOT NULL CHECK (kind IN ('entry', 'adjustment', 'void', 'sale', 'return', 'unregistered_stock', 'initial')),
  -- Ajuste: damaged, lost, expired o count. Las demás operaciones no llevan.
  reason TEXT CHECK (reason IS NULL OR reason IN ('damaged', 'lost', 'expired', 'count')),
  -- Nota del ajuste, o motivo escrito de la anulación.
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  -- Entrada: en qué unidad se escribió (Saco de 100 libras), cuánto equivalía, la cantidad escrita y el costo por esa unidad.
  entered_unit_name TEXT,
  entered_factor_milli INTEGER CHECK (entered_factor_milli IS NULL OR entered_factor_milli > 0),
  entered_qty_milli INTEGER CHECK (entered_qty_milli IS NULL OR entered_qty_milli > 0),
  unit_cost_cents INTEGER CHECK (unit_cost_cents IS NULL OR unit_cost_cents >= 0),
  voids_operation_id TEXT UNIQUE REFERENCES inventory_operations (id),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  CHECK ((kind = 'void') = (voids_operation_id IS NOT NULL)),
  CHECK ((kind = 'adjustment') = (reason IS NOT NULL)),
  CHECK (kind != 'void' OR note IS NOT NULL),
  CHECK (kind != 'entry' OR (unit_cost_cents IS NOT NULL AND entered_qty_milli IS NOT NULL AND entered_factor_milli IS NOT NULL))
) STRICT;

CREATE INDEX inventory_operations_item ON inventory_operations (item_id, created_at);

-- Lo que entró (positivo) o salió (negativo) de cada lote en una operación.
-- item_id repite el del lote para que la existencia de un producto salga del índice (item_id, qty_milli) (plan, sección 2).
CREATE TABLE inventory_movements (
  id INTEGER PRIMARY KEY,
  operation_id TEXT NOT NULL REFERENCES inventory_operations (id),
  item_id INTEGER NOT NULL REFERENCES items (id),
  lot_id INTEGER NOT NULL REFERENCES lots (id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli != 0),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX inventory_movements_item_qty ON inventory_movements (item_id, qty_milli);
CREATE INDEX inventory_movements_lot_qty ON inventory_movements (lot_id, qty_milli);
CREATE INDEX inventory_movements_operation ON inventory_movements (operation_id);

-- Nada se cambia ni se borra (RD-27): un error se corrige con un ajuste o una anulación.
CREATE TRIGGER inventory_operations_no_update BEFORE UPDATE ON inventory_operations
BEGIN
  SELECT RAISE(ABORT, 'Las operaciones de inventario no se pueden cambiar');
END;

CREATE TRIGGER inventory_operations_no_delete BEFORE DELETE ON inventory_operations
BEGIN
  SELECT RAISE(ABORT, 'Las operaciones de inventario no se pueden borrar');
END;

CREATE TRIGGER inventory_movements_no_update BEFORE UPDATE ON inventory_movements
BEGIN
  SELECT RAISE(ABORT, 'Los movimientos de inventario no se pueden cambiar');
END;

CREATE TRIGGER inventory_movements_no_delete BEFORE DELETE ON inventory_movements
BEGIN
  SELECT RAISE(ABORT, 'Los movimientos de inventario no se pueden borrar');
END;

-- Segunda capa de lo que ya revisa el programa (RD-32): el lote es del producto y su existencia nunca queda negativa.
CREATE TRIGGER inventory_movements_same_item BEFORE INSERT ON inventory_movements
WHEN (SELECT item_id FROM lots WHERE id = NEW.lot_id) IS NOT NEW.item_id
  OR (SELECT item_id FROM inventory_operations WHERE id = NEW.operation_id) IS NOT NEW.item_id
BEGIN
  SELECT RAISE(ABORT, 'El movimiento no es del producto de su lote o de su operación');
END;

CREATE TRIGGER inventory_movements_not_negative AFTER INSERT ON inventory_movements
WHEN NEW.qty_milli < 0 AND (SELECT sum(qty_milli) FROM inventory_movements WHERE lot_id = NEW.lot_id) < 0
BEGIN
  SELECT RAISE(ABORT, 'La existencia del lote no puede quedar negativa');
END;
