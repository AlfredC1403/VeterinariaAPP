-- Impresora del ticket (plan, Fase 8): el nombre con que Windows la tiene instalada. NULL: sin impresora, no se imprime.
ALTER TABLE branch_settings ADD COLUMN printer_name TEXT CHECK (printer_name IS NULL OR length(printer_name) BETWEEN 1 AND 200);
