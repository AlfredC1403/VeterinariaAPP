-- Hora real de la operación. Coincide con created_at salvo en las que se
-- registraron sin conexión y se subieron después; created_at queda como la hora de subida.
ALTER TABLE operations ADD COLUMN occurred_at timestamptz;

-- Las operaciones no admiten UPDATE; el trigger se suspende solo para copiar la hora existente.
ALTER TABLE operations DISABLE TRIGGER operations_immutable;
UPDATE operations SET occurred_at = created_at;
ALTER TABLE operations ENABLE TRIGGER operations_immutable;

ALTER TABLE operations ALTER COLUMN occurred_at SET DEFAULT now();
ALTER TABLE operations ALTER COLUMN occurred_at SET NOT NULL;
CREATE INDEX operations_branch_occurred_idx ON operations (branch_id, occurred_at DESC);
