-- Rol superadmin: el único que administra usuarios, sucursales y ajustes. El
-- administrador pasa a ser de solo consulta. La sucursal sigue obligatoria solo para el cajero.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users DROP CONSTRAINT users_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('cashier', 'admin', 'superadmin'));
ALTER TABLE users ADD CONSTRAINT users_branch_check CHECK (role <> 'cashier' OR branch_id IS NOT NULL);

-- Los administradores existentes los creó la terminal del servidor y administran el sistema:
-- pasan a superadmin para que siga habiendo quien cree usuarios.
UPDATE users SET role = 'superadmin', updated_at = now() WHERE role = 'admin';
