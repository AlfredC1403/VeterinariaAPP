-- Clientes con crédito, ventas a crédito y abonos (plan, Fase 6). Dinero en centavos (RD-26).
-- El saldo de un cliente no se guarda: es la suma de lo que fió menos lo devuelto, lo abonado y lo anulado.

-- Para buscar: name_key es el nombre en minúsculas, sin tildes y con los espacios juntados; identity_key, la identidad
-- en mayúsculas y sin espacios ni guiones.
-- Un cliente no se borra (RD-27): se desactiva y conserva su historial.
CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  identity TEXT CHECK (identity IS NULL OR length(identity) BETWEEN 1 AND 20),
  identity_key TEXT UNIQUE,
  phone TEXT CHECK (phone IS NULL OR length(phone) BETWEEN 1 AND 20),
  credit_limit_cents INTEGER NOT NULL CHECK (credit_limit_cents > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_count INTEGER NOT NULL DEFAULT 0,
  CHECK ((identity IS NULL) = (identity_key IS NULL))
) STRICT;

CREATE INDEX customers_active_name ON customers (active, name_key);

-- La parte de una venta que quedó a crédito. Guarda el saldo y el límite del momento, y si quien vendió aceptó pasarlo.
CREATE TABLE sale_credits (
  sale_id TEXT PRIMARY KEY REFERENCES sales (id),
  customer_id INTEGER NOT NULL REFERENCES customers (id),
  credit_cents INTEGER NOT NULL CHECK (credit_cents > 0),
  balance_before_cents INTEGER NOT NULL,
  credit_limit_cents INTEGER NOT NULL CHECK (credit_limit_cents > 0),
  over_limit INTEGER NOT NULL CHECK (over_limit IN (0, 1))
) STRICT;

CREATE INDEX sale_credits_customer ON sale_credits (customer_id);

-- Lo devuelto de una venta a crédito baja primero lo que quedó debiendo de esa venta; el resto sale de la caja.
CREATE TABLE sale_return_credits (
  return_id TEXT PRIMARY KEY REFERENCES sale_returns (id),
  customer_id INTEGER NOT NULL REFERENCES customers (id),
  credit_cents INTEGER NOT NULL CHECK (credit_cents > 0)
) STRICT;

CREATE INDEX sale_return_credits_customer ON sale_return_credits (customer_id);

-- Abono de un cliente, con pago mixto. id es el UUID de la pantalla (RD-30); code se muestra: P-A-000012.
CREATE TABLE credit_payments (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  number INTEGER NOT NULL UNIQUE CHECK (number > 0),
  code TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  balance_before_cents INTEGER NOT NULL,
  cash_received_cents INTEGER CHECK (cash_received_cents IS NULL OR cash_received_cents >= 0),
  change_cents INTEGER NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX credit_payments_customer ON credit_payments (customer_id, created_at);
CREATE INDEX credit_payments_created ON credit_payments (created_at);

CREATE TABLE credit_payment_methods (
  id INTEGER PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES credit_payments (id),
  method TEXT NOT NULL CHECK (method IN ('cash', 'transfer', 'card')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  UNIQUE (payment_id, method)
) STRICT;

-- Anulación de un abono, con motivo, usuario y hora (RD-27). El saldo vuelve a subir.
CREATE TABLE credit_payment_voids (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  payment_id TEXT NOT NULL UNIQUE REFERENCES credit_payments (id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

CREATE TRIGGER sale_credits_no_update BEFORE UPDATE ON sale_credits
BEGIN
  SELECT RAISE(ABORT, 'Las ventas a crédito no se pueden cambiar');
END;

CREATE TRIGGER sale_credits_no_delete BEFORE DELETE ON sale_credits
BEGIN
  SELECT RAISE(ABORT, 'Las ventas a crédito no se pueden borrar');
END;

-- customer_id repite el de sale_credits para buscar por cliente; no puede ser otro.
CREATE TRIGGER sale_return_credits_same_customer BEFORE INSERT ON sale_return_credits
WHEN NEW.customer_id IS NOT (
  SELECT sc.customer_id FROM sale_returns r JOIN sale_credits sc ON sc.sale_id = r.sale_id WHERE r.id = NEW.return_id
)
BEGIN
  SELECT RAISE(ABORT, 'La devolución a crédito tiene que ir al cliente de la venta');
END;

CREATE TRIGGER sale_return_credits_no_update BEFORE UPDATE ON sale_return_credits
BEGIN
  SELECT RAISE(ABORT, 'Las devoluciones a crédito no se pueden cambiar');
END;

CREATE TRIGGER sale_return_credits_no_delete BEFORE DELETE ON sale_return_credits
BEGIN
  SELECT RAISE(ABORT, 'Las devoluciones a crédito no se pueden borrar');
END;

CREATE TRIGGER credit_payments_no_update BEFORE UPDATE ON credit_payments
BEGIN
  SELECT RAISE(ABORT, 'Los abonos no se pueden cambiar');
END;

CREATE TRIGGER credit_payments_no_delete BEFORE DELETE ON credit_payments
BEGIN
  SELECT RAISE(ABORT, 'Los abonos no se pueden borrar');
END;

CREATE TRIGGER credit_payment_methods_no_update BEFORE UPDATE ON credit_payment_methods
BEGIN
  SELECT RAISE(ABORT, 'Los pagos de un abono no se pueden cambiar');
END;

CREATE TRIGGER credit_payment_methods_no_delete BEFORE DELETE ON credit_payment_methods
BEGIN
  SELECT RAISE(ABORT, 'Los pagos de un abono no se pueden borrar');
END;

CREATE TRIGGER credit_payment_voids_no_update BEFORE UPDATE ON credit_payment_voids
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de abono no se pueden cambiar');
END;

CREATE TRIGGER credit_payment_voids_no_delete BEFORE DELETE ON credit_payment_voids
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de abono no se pueden borrar');
END;

CREATE TRIGGER customers_no_delete BEFORE DELETE ON customers
BEGIN
  SELECT RAISE(ABORT, 'Los clientes no se pueden borrar');
END;

-- Todo lo que mueve el saldo de un cliente: lo fiado suma; lo devuelto, lo abonado y lo anulado resta, y anular un
-- abono vuelve a sumar. El saldo es la suma de amount_cents. rank ordena lo que pasó en el mismo instante e id, que no
-- se repite, desempata lo demás.
CREATE VIEW customer_movements AS
SELECT sc.customer_id, 'credit_sale' AS kind, 0 AS rank, s.id, s.id AS ref_id, s.code, sc.credit_cents AS amount_cents,
  s.created_at, s.user_id, NULL AS note
FROM sale_credits sc JOIN sales s ON s.id = sc.sale_id
UNION ALL
SELECT p.customer_id, 'payment', 1, p.id, p.id, p.code, -p.amount_cents, p.created_at, p.user_id, NULL
FROM credit_payments p
UNION ALL
SELECT rc.customer_id, 'sale_return', 2, r.id, r.sale_id, s.code, -rc.credit_cents, r.created_at, r.user_id, r.reason
FROM sale_return_credits rc JOIN sale_returns r ON r.id = rc.return_id JOIN sales s ON s.id = r.sale_id
UNION ALL
SELECT sc.customer_id, 'sale_void', 3, v.id, s.id, s.code, -sc.credit_cents, v.created_at, v.user_id, v.reason
FROM sale_credits sc JOIN sales s ON s.id = sc.sale_id JOIN sale_voids v ON v.sale_id = s.id
UNION ALL
SELECT p.customer_id, 'payment_void', 4, v.id, p.id, p.code, p.amount_cents, v.created_at, v.user_id, v.reason
FROM credit_payments p JOIN credit_payment_voids v ON v.payment_id = p.id;

-- Solo cliente y monto de los mismos movimientos, sin unirlos con las ventas: para sumar saldos rápido. Tiene que dar
-- lo mismo que customer_movements (las pruebas lo comparan).
CREATE VIEW customer_balance_moves AS
SELECT customer_id, credit_cents AS amount_cents FROM sale_credits
UNION ALL
SELECT customer_id, -amount_cents FROM credit_payments
UNION ALL
SELECT customer_id, -credit_cents FROM sale_return_credits
UNION ALL
SELECT sc.customer_id, -sc.credit_cents FROM sale_credits sc JOIN sale_voids v ON v.sale_id = sc.sale_id
UNION ALL
SELECT p.customer_id, p.amount_cents FROM credit_payments p JOIN credit_payment_voids v ON v.payment_id = p.id;
