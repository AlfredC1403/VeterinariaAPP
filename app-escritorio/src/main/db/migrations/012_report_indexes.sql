-- Reportes (plan, Fase 9): Pérdidas y ajustes busca las operaciones de un tipo en un periodo, y Cuentas por cobrar,
-- las anulaciones de ventas y de abonos desde una fecha.
CREATE INDEX inventory_operations_kind ON inventory_operations (kind, created_at);
CREATE INDEX sale_voids_created ON sale_voids (created_at);
CREATE INDEX credit_payment_voids_created ON credit_payment_voids (created_at);
