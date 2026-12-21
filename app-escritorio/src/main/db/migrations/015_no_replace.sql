-- Las tablas que no se borran (RD-27, RD-33) tampoco aceptan un REPLACE escrito a mano: SQLite borra la fila en
-- conflicto sin disparar el BEFORE DELETE. Un INSERT que choca con una fila que ya existe se rechaza antes.
-- El RAISE(ABORT) también hace fallar un INSERT OR IGNORE: el choque da error, no se ignora en silencio.

CREATE TRIGGER audit_log_no_replace BEFORE INSERT ON audit_log
WHEN EXISTS (
  SELECT 1 FROM audit_log
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'La auditoría no se puede reemplazar');
END;

CREATE TRIGGER cash_closings_no_replace BEFORE INSERT ON cash_closings
WHEN EXISTS (
  SELECT 1 FROM cash_closings
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Los cierres de caja no se pueden reemplazar');
END;

CREATE TRIGGER cash_reopenings_no_replace BEFORE INSERT ON cash_reopenings
WHEN EXISTS (
  SELECT 1 FROM cash_reopenings
  WHERE id = NEW.id
    OR closing_id = NEW.closing_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las reaperturas de caja no se pueden reemplazar');
END;

CREATE TRIGGER cash_sessions_no_replace BEFORE INSERT ON cash_sessions
WHEN EXISTS (
  SELECT 1 FROM cash_sessions
  WHERE id = NEW.id
    OR business_date = NEW.business_date
)
BEGIN
  SELECT RAISE(ABORT, 'Las cajas no se pueden reemplazar');
END;

CREATE TRIGGER cash_withdrawal_voids_no_replace BEFORE INSERT ON cash_withdrawal_voids
WHEN EXISTS (
  SELECT 1 FROM cash_withdrawal_voids
  WHERE id = NEW.id
    OR withdrawal_id = NEW.withdrawal_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de salidas no se pueden reemplazar');
END;

CREATE TRIGGER cash_withdrawals_no_replace BEFORE INSERT ON cash_withdrawals
WHEN EXISTS (
  SELECT 1 FROM cash_withdrawals
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Las salidas de caja no se pueden reemplazar');
END;

CREATE TRIGGER credit_payment_methods_no_replace BEFORE INSERT ON credit_payment_methods
WHEN EXISTS (
  SELECT 1 FROM credit_payment_methods
  WHERE id = NEW.id
    OR (payment_id = NEW.payment_id AND method = NEW.method)
)
BEGIN
  SELECT RAISE(ABORT, 'Los pagos de un abono no se pueden reemplazar');
END;

CREATE TRIGGER credit_payment_voids_no_replace BEFORE INSERT ON credit_payment_voids
WHEN EXISTS (
  SELECT 1 FROM credit_payment_voids
  WHERE id = NEW.id
    OR payment_id = NEW.payment_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de abono no se pueden reemplazar');
END;

CREATE TRIGGER credit_payments_no_replace BEFORE INSERT ON credit_payments
WHEN EXISTS (
  SELECT 1 FROM credit_payments
  WHERE id = NEW.id
    OR code = NEW.code
    OR number = NEW.number
)
BEGIN
  SELECT RAISE(ABORT, 'Los abonos no se pueden reemplazar');
END;

CREATE TRIGGER customers_no_replace BEFORE INSERT ON customers
WHEN EXISTS (
  SELECT 1 FROM customers
  WHERE id = NEW.id
    OR identity_key = NEW.identity_key
)
BEGIN
  SELECT RAISE(ABORT, 'Los clientes no se pueden reemplazar');
END;

-- Un cliente sí se edita, así que no tiene disparador contra el UPDATE; un UPDATE OR REPLACE que choca borraría a otro.
CREATE TRIGGER customers_no_replace_on_update BEFORE UPDATE ON customers
WHEN EXISTS (
  SELECT 1 FROM customers
  WHERE id IS NOT OLD.id
    AND (id = NEW.id OR identity_key = NEW.identity_key)
)
BEGIN
  SELECT RAISE(ABORT, 'Los clientes no se pueden reemplazar');
END;

CREATE TRIGGER inventory_movements_no_replace BEFORE INSERT ON inventory_movements
WHEN EXISTS (
  SELECT 1 FROM inventory_movements
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Los movimientos de inventario no se pueden reemplazar');
END;

CREATE TRIGGER inventory_operations_no_replace BEFORE INSERT ON inventory_operations
WHEN EXISTS (
  SELECT 1 FROM inventory_operations
  WHERE id = NEW.id
    OR voids_operation_id = NEW.voids_operation_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las operaciones de inventario no se pueden reemplazar');
END;

CREATE TRIGGER lots_no_replace BEFORE INSERT ON lots
WHEN EXISTS (
  SELECT 1 FROM lots
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Los lotes no se pueden reemplazar');
END;

CREATE TRIGGER sale_credits_no_replace BEFORE INSERT ON sale_credits
WHEN EXISTS (
  SELECT 1 FROM sale_credits
  WHERE sale_id = NEW.sale_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las ventas a crédito no se pueden reemplazar');
END;

CREATE TRIGGER sale_lines_no_replace BEFORE INSERT ON sale_lines
WHEN EXISTS (
  SELECT 1 FROM sale_lines
  WHERE id = NEW.id
    OR (sale_id = NEW.sale_id AND position = NEW.position)
)
BEGIN
  SELECT RAISE(ABORT, 'Las líneas de venta no se pueden reemplazar');
END;

CREATE TRIGGER sale_payments_no_replace BEFORE INSERT ON sale_payments
WHEN EXISTS (
  SELECT 1 FROM sale_payments
  WHERE id = NEW.id
    OR (sale_id = NEW.sale_id AND method = NEW.method)
)
BEGIN
  SELECT RAISE(ABORT, 'Los pagos no se pueden reemplazar');
END;

CREATE TRIGGER sale_return_credits_no_replace BEFORE INSERT ON sale_return_credits
WHEN EXISTS (
  SELECT 1 FROM sale_return_credits
  WHERE return_id = NEW.return_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las devoluciones a crédito no se pueden reemplazar');
END;

CREATE TRIGGER sale_return_lines_no_replace BEFORE INSERT ON sale_return_lines
WHEN EXISTS (
  SELECT 1 FROM sale_return_lines
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Las líneas de devolución no se pueden reemplazar');
END;

CREATE TRIGGER sale_returns_no_replace BEFORE INSERT ON sale_returns
WHEN EXISTS (
  SELECT 1 FROM sale_returns
  WHERE id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Las devoluciones no se pueden reemplazar');
END;

CREATE TRIGGER sale_voids_no_replace BEFORE INSERT ON sale_voids
WHEN EXISTS (
  SELECT 1 FROM sale_voids
  WHERE id = NEW.id
    OR sale_id = NEW.sale_id
)
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de venta no se pueden reemplazar');
END;

CREATE TRIGGER sales_no_replace BEFORE INSERT ON sales
WHEN EXISTS (
  SELECT 1 FROM sales
  WHERE id = NEW.id
    OR code = NEW.code
    OR number = NEW.number
)
BEGIN
  SELECT RAISE(ABORT, 'Las ventas no se pueden reemplazar');
END;
