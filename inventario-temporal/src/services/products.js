import { randomUUID } from 'node:crypto';
import { HttpError } from '../http/http.js';
import { ValidationError, isUuid, likePattern, validateProduct } from '../domain/validation.js';
import { centsFromDb, centsToPlain } from '../../public/js/shared/money.js';
import { quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { expiryStatus } from '../../public/js/shared/expiry.js';
import { INVENTORY_SORTS, normalizeSort } from '../../public/js/shared/inventory-sort.js';
import { audit } from './audit.js';
import { listUnits, lockUnit } from './catalog.js';
import { registerEntry } from './inventory.js';
import { queryPage } from './paging.js';
import { alertConditions, stockCte } from './stock-sql.js';

const STATUS_FILTERS = ['all', 'low', 'red', 'yellow', 'expired', 'out'];

function productRow(row, settings, today) {
  const stock = quantityFromDb(row.stock);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    unit: row.unit,
    allowsFraction: row.allows_fraction,
    tracksExpiry: row.tracks_expiry,
    active: row.active,
    stock,
    lowStock: stock <= settings.lowStockMin,
    nextExpiry: row.next_expiry,
    expiryStatus: expiryStatus(row.next_expiry, today, {
      yellowDays: settings.expiryYellowDays,
      redDays: settings.expiryRedDays,
    }),
    salePriceCents: centsFromDb(row.sale_price_cents),
    costCents: centsFromDb(row.cost_cents),
  };
}

const STOCK_CTE = stockCte('$1');

// Columnas fijas por clave: el orden pedido nunca llega como texto al SQL.
// La collation es de ICU ordena como el catálogo sin conexión: Á junto a la A y Ñ después de la N.
const SORT_SQL = {
  name: 'lower(p.name) COLLATE "es-x-icu"',
  category: 'lower(c.name) COLLATE "es-x-icu"',
  stock: 'coalesce(ps.stock, 0)',
  expiry: 'ps.next_expiry',
  price: 'pp.sale_price_cents',
  cost: 'pp.cost_cents',
};

function orderBy(sort, dir) {
  const order = normalizeSort(sort, dir);
  const nulls = INVENTORY_SORTS[order.sort].nullsLast ? ' NULLS LAST' : '';
  return `${SORT_SQL[order.sort]} ${order.dir.toUpperCase()}${nulls}, ${SORT_SQL.name}, p.id`;
}

// Lista de inventario de una sucursal con filtros. `today` es la fecha local aaaa-mm-dd.
export async function listInventory(
  db,
  { branchId, q = '', categoryId = null, status = 'all', includeInactive = false, sort = 'name', dir = 'asc' },
  paging,
  settings,
  today,
) {
  const filter = STATUS_FILTERS.includes(status) ? status : 'all';
  const alert = alertConditions({ lowMin: '$6', today: '$7', redDays: '$9', yellowDays: '$8' });
  return queryPage(
    db,
    `${STOCK_CTE}
     SELECT p.id, p.code, p.name, p.category_id, c.name AS category_name, p.unit, p.allows_fraction,
            p.tracks_expiry, p.active, coalesce(ps.stock, 0)::text AS stock, to_char(ps.next_expiry, 'YYYY-MM-DD') AS next_expiry,
            pp.sale_price_cents, pp.cost_cents, count(*) OVER () AS total
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN product_stock ps ON ps.product_id = p.id
       LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = $1
      WHERE p.branch_id = $1
        AND ($2 OR p.active)
        AND ($3 = '' OR p.name ILIKE '%' || $3 || '%' OR p.code ILIKE '%' || $3 || '%')
        AND ($4::uuid IS NULL OR p.category_id = $4)
        AND CASE $5
              WHEN 'low' THEN ${alert.low}
              WHEN 'out' THEN ${alert.out}
              WHEN 'red' THEN ${alert.red}
              WHEN 'yellow' THEN ${alert.yellow}
              WHEN 'expired' THEN ${alert.expired}
              ELSE true
            END
      ORDER BY ${orderBy(sort, dir)}
      LIMIT $10 OFFSET $11`,
    [
      branchId,
      includeInactive,
      likePattern(q.trim().slice(0, 100)),
      isUuid(categoryId) ? categoryId : null,
      filter,
      quantityToDb(settings.lowStockMin),
      today,
      settings.expiryYellowDays,
      settings.expiryRedDays,
    ],
    paging,
    (r) => productRow(r, settings, today),
  );
}

// Conteos del panel de inicio.
export async function inventoryAlerts(db, branchId, settings, today) {
  const alert = alertConditions({ lowMin: '$2', today: '$3', redDays: '$4', yellowDays: '$5' });
  const { rows } = await db.query(
    `${STOCK_CTE}
     SELECT
       count(*) FILTER (WHERE ${alert.low}) AS low,
       count(*) FILTER (WHERE ${alert.out}) AS out,
       count(*) FILTER (WHERE ${alert.expired}) AS expired,
       count(*) FILTER (WHERE ${alert.red}) AS red,
       count(*) FILTER (WHERE ${alert.yellow}) AS yellow,
       count(*) AS products
       FROM products p LEFT JOIN product_stock ps ON ps.product_id = p.id
      WHERE p.branch_id = $1 AND p.active`,
    [branchId, quantityToDb(settings.lowStockMin), today, settings.expiryRedDays, settings.expiryYellowDays],
  );
  const r = rows[0];
  return {
    low: Number(r.low),
    out: Number(r.out),
    expired: Number(r.expired),
    red: Number(r.red),
    yellow: Number(r.yellow),
    products: Number(r.products),
  };
}

// Catálogo mínimo que el navegador guarda para registrar entradas y salidas sin conexión.
export async function offlineCatalog(db, branchId, settings, today) {
  const { rows } = await db.query(
    `${STOCK_CTE}
     SELECT p.id, p.code, p.name, p.category_id, p.unit, p.allows_fraction, p.tracks_expiry,
            coalesce(ps.stock, 0)::text AS stock, to_char(ps.next_expiry, 'YYYY-MM-DD') AS next_expiry
       FROM products p LEFT JOIN product_stock ps ON ps.product_id = p.id
      WHERE p.branch_id = $1 AND p.active
      ORDER BY lower(p.name)`,
    [branchId],
  );
  return rows.map((r) => {
    const stock = quantityFromDb(r.stock);
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      categoryId: r.category_id,
      unit: r.unit,
      allowsFraction: r.allows_fraction,
      tracksExpiry: r.tracks_expiry,
      stock,
      lowStock: stock <= settings.lowStockMin,
      nextExpiry: r.next_expiry,
      expiryStatus: expiryStatus(r.next_expiry, today, { yellowDays: settings.expiryYellowDays, redDays: settings.expiryRedDays }),
    };
  });
}

export async function getProduct(db, id, branchId, settings, today) {
  if (!isUuid(id)) throw new HttpError(404, 'El producto no existe.');
  const { rows } = await db.query(
    `${STOCK_CTE}
     SELECT p.id, p.code, p.name, p.category_id, c.name AS category_name, p.unit, p.allows_fraction,
            p.tracks_expiry, p.active, coalesce(ps.stock, 0)::text AS stock, to_char(ps.next_expiry, 'YYYY-MM-DD') AS next_expiry,
            pp.sale_price_cents, pp.cost_cents
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN product_stock ps ON ps.product_id = p.id
       LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = $1
      WHERE p.id = $2 AND p.branch_id = $1`,
    [branchId, id],
  );
  if (!rows[0]) throw new HttpError(404, 'El producto no existe en esta sucursal. Buscarlo en el inventario.');
  const product = productRow(rows[0], settings, today);
  const batches = await db.query(
    `SELECT b.id, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on, b.created_at,
            coalesce(sum(m.quantity), 0)::text AS stock
       FROM batches b LEFT JOIN movements m ON m.batch_id = b.id
      WHERE b.product_id = $1 AND b.branch_id = $2
      GROUP BY b.id
     HAVING coalesce(sum(m.quantity), 0) > 0
      ORDER BY b.expires_on NULLS LAST, b.created_at`,
    [id, branchId],
  );
  product.batches = batches.rows.map((b) => ({
    id: b.id,
    lotCode: b.lot_code,
    expiresOn: b.expires_on,
    stock: quantityFromDb(b.stock),
    expiryStatus: expiryStatus(b.expires_on, today, { yellowDays: settings.expiryYellowDays, redDays: settings.expiryRedDays }),
  }));
  return product;
}

// Lotes que ya no tienen existencia, del que se terminó más reciente al más antiguo.
export async function listFinishedBatches(db, productId, branchId, paging) {
  if (!isUuid(productId)) throw new HttpError(404, 'El producto no existe.');
  const exists = await db.query('SELECT 1 FROM products WHERE id = $1 AND branch_id = $2', [productId, branchId]);
  if (!exists.rows[0]) throw new HttpError(404, 'El producto no existe en esta sucursal. Buscarlo en el inventario.');
  return queryPage(
    db,
    `SELECT b.id, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on,
            sum(m.quantity) FILTER (WHERE o.kind = 'entry' AND v.id IS NULL)::text AS entered,
            coalesce(max(o.occurred_at) FILTER (WHERE o.kind <> 'entry' AND fix.id IS NULL),
                     max(o.occurred_at) FILTER (WHERE fix.id IS NULL)) AS finished_at,
            count(*) OVER () AS total
       FROM batches b
       JOIN movements m ON m.batch_id = b.id
       JOIN operations o ON o.id = m.operation_id
       LEFT JOIN operations v ON v.voids_operation_id = o.id
       -- La anulación de una corrección es de hoy, pero la corregida conserva la fecha: no cuenta para Terminó.
       LEFT JOIN operations fix ON fix.corrects_operation_id = o.voids_operation_id
      WHERE b.product_id = $1 AND b.branch_id = $2
      GROUP BY b.id
     HAVING sum(m.quantity) = 0 AND coalesce(sum(m.quantity) FILTER (WHERE o.kind = 'entry' AND v.id IS NULL), 0) > 0
      ORDER BY finished_at DESC, b.id
      LIMIT $3 OFFSET $4`,
    [productId, branchId],
    paging,
    (r) => ({
      id: r.id,
      lotCode: r.lot_code,
      expiresOn: r.expires_on,
      entered: quantityFromDb(r.entered),
      finishedAt: r.finished_at.toISOString(),
    }),
  );
}

async function requireActiveCategory(db, categoryId, currentId = null) {
  if (categoryId === currentId) return;
  const { rows } = await db.query('SELECT active FROM categories WHERE id = $1', [categoryId]);
  if (!rows[0]?.active) throw new ValidationError({ categoryId: 'Seleccionar una categoría.' });
}

async function snapshot(db, id, branchId) {
  const { rows } = await db.query(
    `SELECT p.code, p.name, p.category_id, p.unit, p.allows_fraction, p.tracks_expiry, p.active,
            pp.sale_price_cents, pp.cost_cents
       FROM products p LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = $2
      WHERE p.id = $1 AND p.branch_id = $2`,
    [id, branchId],
  );
  return rows[0] ?? null;
}

// Con varias sucursales el mensaje nombra cuál y cómo seguir: al crear se cambia el dato o se quita la marca;
// al copiar el nombre y el código no se pueden cambiar, solo quitar la marca.
function duplicateProduct(error, branchName = null, copying = false) {
  if (error.code === '23505') {
    const field = String(error.constraint).includes('code') ? 'code' : 'name';
    const what = field === 'code' ? 'código' : 'nombre';
    let message = `Ya existe un producto con ese ${what} en esta sucursal.`;
    if (branchName) {
      const fix = copying ? 'Quitar la marca' : `Cambiar el ${what} o quitar la marca`;
      message = `Ya existe un producto con ese ${what} en ${branchName}. ${fix} de ${branchName}.`;
    }
    throw new ValidationError({ [field]: message });
  }
  if (error.code === '23503') throw new ValidationError({ categoryId: 'Seleccionar una categoría.' });
  throw error;
}

async function upsertPrice(db, productId, branchId, salePriceCents, costCents) {
  await db.query(
    `INSERT INTO product_prices (product_id, branch_id, sale_price_cents, cost_cents) VALUES ($1, $2, $3, $4)
     ON CONFLICT (product_id, branch_id) DO UPDATE SET sale_price_cents = $3, cost_cents = $4, updated_at = now()`,
    [productId, branchId, salePriceCents, costCents],
  );
}

// El id lo genera el navegador para que reintentar después de una respuesta perdida no
// termine en "ya existe un producto con ese nombre".
// `options` lo usan crear en varias sucursales y copiar: el nombre de la sucursal para los mensajes,
// y la categoría o unidad desactivadas que el producto copiado ya tenía.
export async function createProduct(db, actor, branchId, input, options = {}) {
  if (input.id !== undefined && !isUuid(input.id)) {
    throw new HttpError(400, 'Falta el identificador del producto. Recargar la pantalla y volver a intentar.');
  }
  if (input.id) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.id]);
    const existing = (await db.query('SELECT created_by, branch_id FROM products WHERE id = $1', [input.id])).rows[0];
    if (existing && (existing.created_by !== actor.id || existing.branch_id !== branchId)) {
      throw new HttpError(409, 'Este producto ya se registró. Recargar la pantalla para ver el estado actual.', { code: 'conflict' });
    }
    if (existing) return { id: input.id, duplicate: true };
  }
  await lockUnit(db, input.unit);
  const units = await listUnits(db);
  const data = validateProduct(input, options.keepUnit ? [...units, options.keepUnit] : units);
  await requireActiveCategory(db, data.categoryId, options.keepCategoryId ?? null);
  let id;
  try {
    const { rows } = await db.query(
      `INSERT INTO products (id, code, name, category_id, unit, allows_fraction, tracks_expiry, created_by, branch_id)
       VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [input.id ?? null, data.code, data.name, data.categoryId, data.unit, data.allowsFraction, data.tracksExpiry, actor.id, branchId],
    );
    id = rows[0].id;
  } catch (error) {
    duplicateProduct(error, options.branchName, Boolean(options.copiedFrom));
  }
  if (data.salePriceCents !== null) await upsertPrice(db, id, branchId, data.salePriceCents, data.costCents);
  const after = await snapshot(db, id, branchId);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: options.copiedFrom ? 'product_copied' : 'product_created',
    entity: 'product',
    entityId: id,
    after: options.copiedFrom ? { ...after, copiedFrom: options.copiedFrom } : after,
  });
  await registerInitialStock(db, actor, branchId, id, input);
  return { id, duplicate: false };
}

// La existencia escrita al crear el producto se guarda como una entrada de Inventario inicial, con el
// precio de costo como costo por unidad. Va en la misma transacción: si la entrada falla, el producto no se crea.
async function registerInitialStock(db, actor, branchId, productId, input) {
  const hasQuantity = String(input.quantity ?? '').trim() !== '';
  if (!hasQuantity) {
    if (input.expiresOn) {
      throw new ValidationError({
        expiresOn: 'La fecha de vencimiento se guarda con la cantidad: ingresar la cantidad o dejar la fecha vacía.',
      });
    }
    return;
  }
  await registerEntry(db, actor, branchId, {
    id: randomUUID(),
    productId,
    quantity: input.quantity,
    expiresOn: input.expiresOn || null,
    unitCost: input.cost,
    reason: 'Inventario inicial',
  });
}

async function hasFractionalStock(db, productId) {
  const { rows } = await db.query(
    `SELECT 1 FROM batches b JOIN movements m ON m.batch_id = b.id
      WHERE b.product_id = $1
     HAVING sum(m.quantity) <> trunc(sum(m.quantity))`,
    [productId],
  );
  return rows.length > 0;
}

export async function updateProduct(db, actor, branchId, id, input) {
  if (!isUuid(id)) throw new HttpError(404, 'El producto no existe.');
  // La unidad antes que el producto, en el mismo orden que al renombrarla, para que no se bloqueen entre sí.
  await lockUnit(db, input.unit);
  // Bloquea el producto para que una salida no cambie la existencia mientras se revisa la fracción.
  await db.query('SELECT id FROM products WHERE id = $1 AND branch_id = $2 FOR UPDATE', [id, branchId]);
  const before = await snapshot(db, id, branchId);
  if (!before) throw new HttpError(404, 'El producto no existe en esta sucursal. Buscarlo en el inventario.');
  // Un producto puede quedarse con la unidad o la categoría que tenía aunque se hayan desactivado.
  const data = validateProduct(input, [...(await listUnits(db)), before.unit]);
  await requireActiveCategory(db, data.categoryId, before.category_id);
  if (data.salePriceCents === null && before.sale_price_cents !== null) {
    throw new ValidationError({ salePrice: 'El precio de venta no se puede dejar vacío. Escribir el precio.' });
  }
  if (before.allows_fraction && !data.allowsFraction) {
    if (await hasFractionalStock(db, id)) {
      const message = 'No se puede quitar Se vende por fracción: hay existencia con decimales. Ajustarla a un número entero antes.';
      throw new ValidationError({ allowsFraction: message }, message);
    }
  }
  const active = input.active !== false;
  try {
    await db.query(
      `UPDATE products SET code = $2, name = $3, category_id = $4, unit = $5, allows_fraction = $6,
              tracks_expiry = $7, active = $8, updated_at = now() WHERE id = $1 AND branch_id = $9`,
      [id, data.code, data.name, data.categoryId, data.unit, data.allowsFraction, data.tracksExpiry, active, branchId],
    );
  } catch (error) {
    duplicateProduct(error);
  }
  if (data.salePriceCents !== null) await upsertPrice(db, id, branchId, data.salePriceCents, data.costCents);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'product_updated',
    entity: 'product',
    entityId: id,
    before,
    after: await snapshot(db, id, branchId),
  });
}

// Sucursales donde se crea un producto, cada una con el id que generó el navegador y su cantidad inicial.
function parseTargets(list, excludeBranchId = null) {
  if (!Array.isArray(list) || !list.length) throw new ValidationError({ branches: 'Seleccionar al menos una sucursal.' });
  const seen = new Set();
  return list.map((t) => {
    if (!isUuid(t?.branchId) || seen.has(t.branchId) || t.branchId === excludeBranchId) {
      throw new HttpError(400, 'La lista de sucursales no es válida. Recargar la pantalla y volver a intentar.');
    }
    if (!isUuid(t.id)) throw new HttpError(400, 'Falta el identificador del producto. Recargar la pantalla y volver a intentar.');
    seen.add(t.branchId);
    return { branchId: t.branchId, id: t.id, quantity: String(t.quantity ?? '').trim() };
  });
}

// El error de una sucursal se muestra en su fila: la cantidad va al campo de esa sucursal.
function errorForBranch(error, branchId) {
  if (!(error instanceof ValidationError)) throw error;
  const fields = {};
  for (const [key, message] of Object.entries(error.fields ?? {})) {
    fields[key === 'quantity' ? `quantity:${branchId}` : key] = message;
  }
  throw new ValidationError(fields, error.message);
}

// Una sucursal desactivada con el formulario abierto: el error nombra cuál, junto a la lista de sucursales.
async function targetBranch(db, branchId) {
  const { rows } = await db.query('SELECT id, name, active FROM branches WHERE id = $1', [branchId]);
  const branch = rows[0];
  if (!branch) throw new HttpError(404, 'Una de las sucursales ya no existe. Recargar la pantalla y volver a intentar.');
  if (!branch.active) throw new ValidationError({ branches: `${branch.name} está desactivada. Quitar su marca y volver a intentar.` });
  return branch;
}

// Crea el producto en cada sucursal dentro de la transacción de la petición: si una falla, no queda en ninguna.
// La fecha de vencimiento es la misma para todas y solo se guarda donde se escribió cantidad.
async function createInBranches(db, actor, targets, input, options = {}) {
  const expiresOn = input.expiresOn || null;
  if (expiresOn && !targets.some((t) => t.quantity)) {
    throw new ValidationError({
      expiresOn: 'La fecha de vencimiento se guarda con la cantidad: ingresar la cantidad de alguna sucursal o dejar la fecha vacía.',
    });
  }
  const items = [];
  for (const target of targets) {
    const branch = await targetBranch(db, target.branchId);
    const data = { ...input, id: target.id, quantity: target.quantity, expiresOn: target.quantity ? expiresOn : null };
    try {
      const result = await createProduct(db, actor, branch.id, data, { ...options, branchName: branch.name });
      items.push({ branchId: branch.id, branchName: branch.name, ...result });
    } catch (error) {
      errorForBranch(error, branch.id);
    }
  }
  return { items, duplicate: items.every((i) => i.duplicate) };
}

// Producto nuevo en varias sucursales a la vez (administrador y superadmin).
export function createProductInBranches(db, actor, input) {
  return createInBranches(db, actor, parseTargets(input.branches), input);
}

async function sourceProduct(db, productId, branchId) {
  if (!isUuid(productId)) throw new HttpError(404, 'El producto no existe.');
  const source = await snapshot(db, productId, branchId);
  if (!source) throw new HttpError(404, 'El producto no existe en esta sucursal. Buscarlo en el inventario.');
  return source;
}

// Sucursales activas distintas de la del producto. `existing` es el producto que ya tiene el mismo
// nombre o código ahí (también si está desactivado): en esas no se puede copiar.
export async function copyTargets(db, productId, branchId) {
  const source = await sourceProduct(db, productId, branchId);
  const { rows } = await db.query(
    `SELECT b.id, b.name, e.name AS existing_name, e.same_name, e.active AS existing_active
       FROM branches b
       LEFT JOIN LATERAL (
         SELECT p.name, lower(p.name) = lower($2) AS same_name, p.active FROM products p
          WHERE p.branch_id = b.id AND (lower(p.name) = lower($2) OR ($3::text IS NOT NULL AND lower(p.code) = lower($3)))
          ORDER BY lower(p.name) = lower($2) DESC LIMIT 1
       ) e ON true
      WHERE b.active AND b.id <> $1
      ORDER BY lower(b.name)`,
    [branchId, source.name, source.code],
  );
  return rows.map((r) => ({
    branchId: r.id,
    branchName: r.name,
    existing: r.existing_name === null ? null : { name: r.existing_name, sameName: r.same_name, active: r.existing_active },
  }));
}

// Copia un producto a otras sucursales con su código, categoría, unidad, precio y costo. La existencia
// no se copia: cada sucursal empieza con la cantidad que se escribe para ella.
export async function copyProduct(db, actor, branchId, productId, input) {
  // Bloquea el producto de origen para que no cambie de nombre o precio mientras se copia. La unidad va
  // antes que el producto, en el mismo orden que al renombrarla, para que no se esperen entre sí.
  const { unit } = await sourceProduct(db, productId, branchId);
  await lockUnit(db, unit);
  await db.query('SELECT id FROM products WHERE id = $1 AND branch_id = $2 FOR UPDATE', [productId, branchId]);
  const source = await sourceProduct(db, productId, branchId);
  if (source.unit !== unit) {
    throw new HttpError(409, 'La unidad del producto cambió mientras se copiaba. Volver a hacer clic en Copiar producto.', {
      code: 'conflict',
    });
  }
  if (!source.active) {
    throw new HttpError(409, 'El producto está desactivado. Activarlo primero con Editar producto y después copiarlo.');
  }
  const targets = parseTargets(input.branches, branchId);
  const data = {
    name: source.name,
    code: source.code ?? '',
    categoryId: source.category_id,
    unit: source.unit,
    allowsFraction: source.allows_fraction,
    tracksExpiry: source.tracks_expiry,
    salePrice: centsToPlain(centsFromDb(source.sale_price_cents)),
    cost: centsToPlain(centsFromDb(source.cost_cents)),
    expiresOn: input.expiresOn,
  };
  return createInBranches(db, actor, targets, data, {
    copiedFrom: productId,
    keepCategoryId: source.category_id,
    keepUnit: source.unit,
  });
}
