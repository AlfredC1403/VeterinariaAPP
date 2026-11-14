-- Corregir una entrada o salida anula la original y registra la corregida, que apunta a la original.
ALTER TABLE operations ADD COLUMN corrects_operation_id uuid UNIQUE REFERENCES operations (id);
ALTER TABLE operations ADD CONSTRAINT operations_correction_kind CHECK (corrects_operation_id IS NULL OR kind IN ('entry', 'output'));
