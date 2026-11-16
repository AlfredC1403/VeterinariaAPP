-- Valores de la sucursal que usan las fases siguientes (plan, Fase 2). Dinero en centavos y cantidades en milésimas (RD-26).
-- La cantidad mínima y el fondo fijo quedan sin valor hasta que el administrador los escribe.
ALTER TABLE branch_settings ADD COLUMN expiry_warning_days INTEGER NOT NULL DEFAULT 90 CHECK (expiry_warning_days BETWEEN 1 AND 365);
ALTER TABLE branch_settings ADD COLUMN expiry_urgent_days INTEGER NOT NULL DEFAULT 30 CHECK (expiry_urgent_days BETWEEN 1 AND 365);
ALTER TABLE branch_settings ADD COLUMN min_quantity_milli INTEGER CHECK (min_quantity_milli IS NULL OR min_quantity_milli > 0);
ALTER TABLE branch_settings ADD COLUMN fixed_fund_cents INTEGER CHECK (fixed_fund_cents IS NULL OR fixed_fund_cents >= 0);
ALTER TABLE branch_settings ADD COLUMN ticket_width_mm INTEGER NOT NULL DEFAULT 80 CHECK (ticket_width_mm BETWEEN 58 AND 80);
