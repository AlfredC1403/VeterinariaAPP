-- Unidades de medida en una tabla, para que el administrador agregue las que falten. Los productos
-- siguen guardando el nombre de la unidad; se copian también las que ya usan, para no dejar ninguna fuera.
CREATE TABLE units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Sin mayúsculas ni tildes: «galon» y «Galón» son la misma unidad.
CREATE UNIQUE INDEX units_name_key ON units (translate(lower(name), 'áéíóúüÁÉÍÓÚÜ', 'aeiouuaeiouu'));
INSERT INTO units (name)
SELECT name FROM (
  VALUES ('unidad'), ('libra'), ('kilogramo'), ('caja'), ('frasco'), ('dosis'), ('tableta'), ('mililitro')
  UNION SELECT DISTINCT unit FROM products
) AS u(name)
ON CONFLICT DO NOTHING;
