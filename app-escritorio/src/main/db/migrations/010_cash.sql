-- Caja y cierre del día (plan, Fase 7). Dinero en centavos (RD-26). Nada se cambia ni se borra (RD-27): cerrar,
-- reabrir y anular una salida agregan filas.

-- Una caja por día local de la sucursal (RD-36). id es el UUID de la pantalla (RD-30). fixed_fund_cents guarda el fondo
-- fijo de la configuración cuando se abrió, para ver si el fondo contado fue otro.
CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  business_date TEXT NOT NULL UNIQUE CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  opening_fund_cents INTEGER NOT NULL CHECK (opening_fund_cents >= 0),
  fixed_fund_cents INTEGER CHECK (fixed_fund_cents IS NULL OR fixed_fund_cents >= 0),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

-- Salida de efectivo para gastos, con monto y motivo.
CREATE TABLE cash_withdrawals (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  session_id TEXT NOT NULL REFERENCES cash_sessions (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX cash_withdrawals_session ON cash_withdrawals (session_id, created_at);

-- Una salida registrada por error se anula con motivo mientras la caja sigue abierta.
CREATE TABLE cash_withdrawal_voids (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  withdrawal_id TEXT NOT NULL UNIQUE REFERENCES cash_withdrawals (id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

-- El cierre guarda lo que se contó, lo esperado y el resumen del momento (summary, en JSON): reabrir no lo cambia, y
-- el cierre siguiente es una fila nueva.
CREATE TABLE cash_closings (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  session_id TEXT NOT NULL REFERENCES cash_sessions (id),
  counted_cash_cents INTEGER NOT NULL CHECK (counted_cash_cents >= 0),
  expected_cash_cents INTEGER NOT NULL,
  summary TEXT NOT NULL CHECK (json_valid(summary)),
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 300),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX cash_closings_session ON cash_closings (session_id, created_at);

-- Reabrir un cierre, con motivo. Cada cierre se reabre una sola vez.
CREATE TABLE cash_reopenings (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  closing_id TEXT NOT NULL UNIQUE REFERENCES cash_closings (id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
) STRICT;

-- La caja en que se registró cada operación que mueve dinero. Las anteriores a esta fase quedan sin caja.
ALTER TABLE sales ADD COLUMN cash_session_id TEXT REFERENCES cash_sessions (id);
ALTER TABLE sale_voids ADD COLUMN cash_session_id TEXT REFERENCES cash_sessions (id);
ALTER TABLE sale_returns ADD COLUMN cash_session_id TEXT REFERENCES cash_sessions (id);
ALTER TABLE credit_payments ADD COLUMN cash_session_id TEXT REFERENCES cash_sessions (id);
ALTER TABLE credit_payment_voids ADD COLUMN cash_session_id TEXT REFERENCES cash_sessions (id);

CREATE INDEX sales_cash_session ON sales (cash_session_id) WHERE cash_session_id IS NOT NULL;
CREATE INDEX sale_voids_cash_session ON sale_voids (cash_session_id) WHERE cash_session_id IS NOT NULL;
CREATE INDEX sale_returns_cash_session ON sale_returns (cash_session_id) WHERE cash_session_id IS NOT NULL;
CREATE INDEX credit_payments_cash_session ON credit_payments (cash_session_id) WHERE cash_session_id IS NOT NULL;
CREATE INDEX credit_payment_voids_cash_session ON credit_payment_voids (cash_session_id) WHERE cash_session_id IS NOT NULL;

-- Una caja cerrada no se vuelve a cerrar sin reabrirla antes.
CREATE TRIGGER cash_closings_only_open BEFORE INSERT ON cash_closings
WHEN EXISTS (
  SELECT 1 FROM cash_closings c
  WHERE c.session_id = NEW.session_id AND NOT EXISTS (SELECT 1 FROM cash_reopenings r WHERE r.closing_id = c.id)
)
BEGIN
  SELECT RAISE(ABORT, 'Esta caja ya está cerrada');
END;

CREATE TRIGGER cash_sessions_no_update BEFORE UPDATE ON cash_sessions
BEGIN
  SELECT RAISE(ABORT, 'Las cajas no se pueden cambiar');
END;

CREATE TRIGGER cash_sessions_no_delete BEFORE DELETE ON cash_sessions
BEGIN
  SELECT RAISE(ABORT, 'Las cajas no se pueden borrar');
END;

CREATE TRIGGER cash_withdrawals_no_update BEFORE UPDATE ON cash_withdrawals
BEGIN
  SELECT RAISE(ABORT, 'Las salidas de caja no se pueden cambiar');
END;

CREATE TRIGGER cash_withdrawals_no_delete BEFORE DELETE ON cash_withdrawals
BEGIN
  SELECT RAISE(ABORT, 'Las salidas de caja no se pueden borrar');
END;

CREATE TRIGGER cash_withdrawal_voids_no_update BEFORE UPDATE ON cash_withdrawal_voids
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de salidas no se pueden cambiar');
END;

CREATE TRIGGER cash_withdrawal_voids_no_delete BEFORE DELETE ON cash_withdrawal_voids
BEGIN
  SELECT RAISE(ABORT, 'Las anulaciones de salidas no se pueden borrar');
END;

CREATE TRIGGER cash_closings_no_update BEFORE UPDATE ON cash_closings
BEGIN
  SELECT RAISE(ABORT, 'Los cierres de caja no se pueden cambiar');
END;

CREATE TRIGGER cash_closings_no_delete BEFORE DELETE ON cash_closings
BEGIN
  SELECT RAISE(ABORT, 'Los cierres de caja no se pueden borrar');
END;

CREATE TRIGGER cash_reopenings_no_update BEFORE UPDATE ON cash_reopenings
BEGIN
  SELECT RAISE(ABORT, 'Las reaperturas de caja no se pueden cambiar');
END;

CREATE TRIGGER cash_reopenings_no_delete BEFORE DELETE ON cash_reopenings
BEGIN
  SELECT RAISE(ABORT, 'Las reaperturas de caja no se pueden borrar');
END;
