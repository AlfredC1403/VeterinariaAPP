-- Respaldo en la nube (plan, sección 5 y Fase 10). Cada cambio a una tabla del negocio deja aquí qué fila cambió;
-- el paquete de cambios sube esas filas como están al armarlo y borra estas líneas. error_log, login_attempts y
-- schema_migrations no se respaldan por paquetes: el log y los intentos son técnicos, y las migraciones van en la copia base.
CREATE TABLE cloud_backup_changes (
  id INTEGER PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_key ANY NOT NULL
) STRICT;

-- next_seq numera los paquetes y las copias base de esta computadora; base_seq es el último paquete que cubre la última copia base.
-- No lleva disparadores: el estado es de esta computadora y la restauración lo vuelve a poner.
CREATE TABLE cloud_backup_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  install_id TEXT NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 1,
  last_package_at TEXT,
  base_seq INTEGER,
  base_at TEXT,
  base_schema INTEGER,
  needs_base INTEGER NOT NULL DEFAULT 1 CHECK (needs_base IN (0, 1)),
  rate_limit_kbps INTEGER NOT NULL DEFAULT 100 CHECK (rate_limit_kbps BETWEEN 10 AND 10000),
  confirmed_name TEXT,
  confirmed_at TEXT
);

INSERT INTO cloud_backup_state (id, install_id) VALUES (1, lower(hex(randomblob(16))));

CREATE TRIGGER audit_log_cloud_insert AFTER INSERT ON audit_log BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('audit_log', NEW.id); END;
CREATE TRIGGER audit_log_cloud_update AFTER UPDATE ON audit_log BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('audit_log', NEW.id); END;
CREATE TRIGGER audit_log_cloud_delete AFTER DELETE ON audit_log BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('audit_log', OLD.id); END;

CREATE TRIGGER branch_settings_cloud_insert AFTER INSERT ON branch_settings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('branch_settings', NEW.id); END;
CREATE TRIGGER branch_settings_cloud_update AFTER UPDATE ON branch_settings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('branch_settings', NEW.id); END;
CREATE TRIGGER branch_settings_cloud_delete AFTER DELETE ON branch_settings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('branch_settings', OLD.id); END;

CREATE TRIGGER cash_closings_cloud_insert AFTER INSERT ON cash_closings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_closings', NEW.id); END;
CREATE TRIGGER cash_closings_cloud_update AFTER UPDATE ON cash_closings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_closings', NEW.id); END;
CREATE TRIGGER cash_closings_cloud_delete AFTER DELETE ON cash_closings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_closings', OLD.id); END;

CREATE TRIGGER cash_reopenings_cloud_insert AFTER INSERT ON cash_reopenings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_reopenings', NEW.id); END;
CREATE TRIGGER cash_reopenings_cloud_update AFTER UPDATE ON cash_reopenings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_reopenings', NEW.id); END;
CREATE TRIGGER cash_reopenings_cloud_delete AFTER DELETE ON cash_reopenings BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_reopenings', OLD.id); END;

CREATE TRIGGER cash_sessions_cloud_insert AFTER INSERT ON cash_sessions BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_sessions', NEW.id); END;
CREATE TRIGGER cash_sessions_cloud_update AFTER UPDATE ON cash_sessions BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_sessions', NEW.id); END;
CREATE TRIGGER cash_sessions_cloud_delete AFTER DELETE ON cash_sessions BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_sessions', OLD.id); END;

CREATE TRIGGER cash_withdrawal_voids_cloud_insert AFTER INSERT ON cash_withdrawal_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_withdrawal_voids', NEW.id); END;
CREATE TRIGGER cash_withdrawal_voids_cloud_update AFTER UPDATE ON cash_withdrawal_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_withdrawal_voids', NEW.id); END;
CREATE TRIGGER cash_withdrawal_voids_cloud_delete AFTER DELETE ON cash_withdrawal_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_withdrawal_voids', OLD.id); END;

CREATE TRIGGER cash_withdrawals_cloud_insert AFTER INSERT ON cash_withdrawals BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_withdrawals', NEW.id); END;
CREATE TRIGGER cash_withdrawals_cloud_update AFTER UPDATE ON cash_withdrawals BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_withdrawals', NEW.id); END;
CREATE TRIGGER cash_withdrawals_cloud_delete AFTER DELETE ON cash_withdrawals BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('cash_withdrawals', OLD.id); END;

CREATE TRIGGER categories_cloud_insert AFTER INSERT ON categories BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('categories', NEW.id); END;
CREATE TRIGGER categories_cloud_update AFTER UPDATE ON categories BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('categories', NEW.id); END;
CREATE TRIGGER categories_cloud_delete AFTER DELETE ON categories BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('categories', OLD.id); END;

CREATE TRIGGER credit_payment_methods_cloud_insert AFTER INSERT ON credit_payment_methods BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payment_methods', NEW.id); END;
CREATE TRIGGER credit_payment_methods_cloud_update AFTER UPDATE ON credit_payment_methods BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payment_methods', NEW.id); END;
CREATE TRIGGER credit_payment_methods_cloud_delete AFTER DELETE ON credit_payment_methods BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payment_methods', OLD.id); END;

CREATE TRIGGER credit_payment_voids_cloud_insert AFTER INSERT ON credit_payment_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payment_voids', NEW.id); END;
CREATE TRIGGER credit_payment_voids_cloud_update AFTER UPDATE ON credit_payment_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payment_voids', NEW.id); END;
CREATE TRIGGER credit_payment_voids_cloud_delete AFTER DELETE ON credit_payment_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payment_voids', OLD.id); END;

CREATE TRIGGER credit_payments_cloud_insert AFTER INSERT ON credit_payments BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payments', NEW.id); END;
CREATE TRIGGER credit_payments_cloud_update AFTER UPDATE ON credit_payments BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payments', NEW.id); END;
CREATE TRIGGER credit_payments_cloud_delete AFTER DELETE ON credit_payments BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('credit_payments', OLD.id); END;

CREATE TRIGGER customers_cloud_insert AFTER INSERT ON customers BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('customers', NEW.id); END;
CREATE TRIGGER customers_cloud_update AFTER UPDATE ON customers BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('customers', NEW.id); END;
CREATE TRIGGER customers_cloud_delete AFTER DELETE ON customers BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('customers', OLD.id); END;

CREATE TRIGGER inventory_movements_cloud_insert AFTER INSERT ON inventory_movements BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('inventory_movements', NEW.id); END;
CREATE TRIGGER inventory_movements_cloud_update AFTER UPDATE ON inventory_movements BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('inventory_movements', NEW.id); END;
CREATE TRIGGER inventory_movements_cloud_delete AFTER DELETE ON inventory_movements BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('inventory_movements', OLD.id); END;

CREATE TRIGGER inventory_operations_cloud_insert AFTER INSERT ON inventory_operations BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('inventory_operations', NEW.id); END;
CREATE TRIGGER inventory_operations_cloud_update AFTER UPDATE ON inventory_operations BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('inventory_operations', NEW.id); END;
CREATE TRIGGER inventory_operations_cloud_delete AFTER DELETE ON inventory_operations BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('inventory_operations', OLD.id); END;

CREATE TRIGGER item_sale_units_cloud_insert AFTER INSERT ON item_sale_units BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('item_sale_units', NEW.id); END;
CREATE TRIGGER item_sale_units_cloud_update AFTER UPDATE ON item_sale_units BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('item_sale_units', NEW.id); END;
CREATE TRIGGER item_sale_units_cloud_delete AFTER DELETE ON item_sale_units BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('item_sale_units', OLD.id); END;

CREATE TRIGGER items_cloud_insert AFTER INSERT ON items BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('items', NEW.id); END;
CREATE TRIGGER items_cloud_update AFTER UPDATE ON items BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('items', NEW.id); END;
CREATE TRIGGER items_cloud_delete AFTER DELETE ON items BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('items', OLD.id); END;

CREATE TRIGGER lots_cloud_insert AFTER INSERT ON lots BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('lots', NEW.id); END;
CREATE TRIGGER lots_cloud_update AFTER UPDATE ON lots BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('lots', NEW.id); END;
CREATE TRIGGER lots_cloud_delete AFTER DELETE ON lots BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('lots', OLD.id); END;

CREATE TRIGGER sale_credits_cloud_insert AFTER INSERT ON sale_credits BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_credits', NEW.sale_id); END;
CREATE TRIGGER sale_credits_cloud_update AFTER UPDATE ON sale_credits BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_credits', NEW.sale_id); END;
CREATE TRIGGER sale_credits_cloud_delete AFTER DELETE ON sale_credits BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_credits', OLD.sale_id); END;

CREATE TRIGGER sale_lines_cloud_insert AFTER INSERT ON sale_lines BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_lines', NEW.id); END;
CREATE TRIGGER sale_lines_cloud_update AFTER UPDATE ON sale_lines BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_lines', NEW.id); END;
CREATE TRIGGER sale_lines_cloud_delete AFTER DELETE ON sale_lines BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_lines', OLD.id); END;

CREATE TRIGGER sale_payments_cloud_insert AFTER INSERT ON sale_payments BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_payments', NEW.id); END;
CREATE TRIGGER sale_payments_cloud_update AFTER UPDATE ON sale_payments BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_payments', NEW.id); END;
CREATE TRIGGER sale_payments_cloud_delete AFTER DELETE ON sale_payments BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_payments', OLD.id); END;

CREATE TRIGGER sale_return_credits_cloud_insert AFTER INSERT ON sale_return_credits BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_return_credits', NEW.return_id); END;
CREATE TRIGGER sale_return_credits_cloud_update AFTER UPDATE ON sale_return_credits BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_return_credits', NEW.return_id); END;
CREATE TRIGGER sale_return_credits_cloud_delete AFTER DELETE ON sale_return_credits BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_return_credits', OLD.return_id); END;

CREATE TRIGGER sale_return_lines_cloud_insert AFTER INSERT ON sale_return_lines BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_return_lines', NEW.id); END;
CREATE TRIGGER sale_return_lines_cloud_update AFTER UPDATE ON sale_return_lines BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_return_lines', NEW.id); END;
CREATE TRIGGER sale_return_lines_cloud_delete AFTER DELETE ON sale_return_lines BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_return_lines', OLD.id); END;

CREATE TRIGGER sale_returns_cloud_insert AFTER INSERT ON sale_returns BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_returns', NEW.id); END;
CREATE TRIGGER sale_returns_cloud_update AFTER UPDATE ON sale_returns BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_returns', NEW.id); END;
CREATE TRIGGER sale_returns_cloud_delete AFTER DELETE ON sale_returns BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_returns', OLD.id); END;

CREATE TRIGGER sale_voids_cloud_insert AFTER INSERT ON sale_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_voids', NEW.id); END;
CREATE TRIGGER sale_voids_cloud_update AFTER UPDATE ON sale_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_voids', NEW.id); END;
CREATE TRIGGER sale_voids_cloud_delete AFTER DELETE ON sale_voids BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sale_voids', OLD.id); END;

CREATE TRIGGER sales_cloud_insert AFTER INSERT ON sales BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sales', NEW.id); END;
CREATE TRIGGER sales_cloud_update AFTER UPDATE ON sales BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sales', NEW.id); END;
CREATE TRIGGER sales_cloud_delete AFTER DELETE ON sales BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('sales', OLD.id); END;

CREATE TRIGGER units_cloud_insert AFTER INSERT ON units BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('units', NEW.id); END;
CREATE TRIGGER units_cloud_update AFTER UPDATE ON units BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('units', NEW.id); END;
CREATE TRIGGER units_cloud_delete AFTER DELETE ON units BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('units', OLD.id); END;

CREATE TRIGGER users_cloud_insert AFTER INSERT ON users BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('users', NEW.id); END;
CREATE TRIGGER users_cloud_update AFTER UPDATE ON users BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('users', NEW.id); END;
CREATE TRIGGER users_cloud_delete AFTER DELETE ON users BEGIN INSERT INTO cloud_backup_changes (table_name, row_key) VALUES ('users', OLD.id); END;
