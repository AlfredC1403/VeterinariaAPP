import { HttpError } from '../http/http.js';
import { allocateCorrectedOutput, allocateOutput } from '../domain/fefo.js';
import { can } from '../domain/permissions.js';
import {
  ENTRY_REASONS,
  OUTPUT_REASONS,
  ValidationError,
  cleanText,
  isIsoDate,
  isUuid,
  likePattern,
  validateOccurredAt,
} from '../domain/validation.js';
import { parseMoney, centsFromDb } from '../../public/js/shared/money.js';
import { parseQuantity, quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { DEFAULT_TIME_ZONE, formatQuantityWithUnit, todayLocal } from '../../public/js/shared/format.js';
import { operationDateError } from '../../public/js/shared/operation-date.js';
import { audit } from './audit.js';
import { queryPage } from './paging.js';

// Solo los productos de la sucursal: el catálogo de cada sucursal es propio.
async function lockProduct(db, productId, branchId) {
  if (!isUuid(productId)) throw new ValidationError({ productId: 'Seleccionar un producto.' });
  const { rows } = await db.query(
    'SELECT id, name, unit, allows_fraction, tracks_expiry, active FROM products WHERE id = $1 AND branch_id = $2 FOR UPDATE',
    [productId, branchId],
  );
  if (!rows[0]) throw new ValidationError({ productId: 'Seleccionar un producto.' });
  if (!rows[0].active) throw new ValidationError({ productId: 'El producto está desactivado. Activarlo antes de moverlo.' });
  return rows[0];
}

// Un id repetido solo cuenta como reintento si es del mismo usuario, del mismo tipo y sobre el
// mismo producto u operación; si no, es otra operación con un id reutilizado y se rechaza.
function duplicateResult(row, actor, kind, target) {
  // PostgreSQL devuelve los uuid en minúsculas; el cliente los puede mandar en mayúsculas.
  const expected = typeof target === 'string' ? target.toLowerCase() : target;
  const sameTarget = kind === 'void' ? row.voids_operation_id === expected : row.product_id === expected;
  if (row.kind !== kind || row.user_id !== actor.id || !sameTarget) {
    throw new HttpError(409, 'Esta operación ya se registró. Recargar la pantalla para ver el estado actual.', { code: 'conflict' });
  }
  return { id: row.id, duplicate: true, branchId: row.branch_id };
}

const OPERATION_LOOKUP = 'SELECT id, kind, user_id, product_id, branch_id, voids_operation_id FROM operations WHERE id = $1';

// Si la operación ya existe (reintento), devuelve la existente en vez de duplicarla.
// El bloqueo por id hace que dos envíos simultáneos del mismo id se atiendan uno tras otro.
async function existingOperation(db, id, actor, kind, target) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
  const { rows } = await db.query(OPERATION_LOOKUP, [id]);
  return rows[0] ? duplicateResult(rows[0], actor, kind, target) : null;
}

// Se consulta antes de los permisos y la sucursal: si la operación ya se guardó y después le
// cambiaron la sucursal o el rol al usuario, el reintento tiene que responder que ya quedó
// registrada; un rechazo haría que la persona la registrara otra vez.
export async function findOwnOperation(db, actor, kind, input, voidsOperationId) {
  if (!isUuid(input?.id)) return null;
  const { rows } = await db.query(OPERATION_LOOKUP, [input.id]);
  if (!rows[0]) return null;
  return duplicateResult(rows[0], actor, kind, kind === 'void' ? voidsOperationId : input.productId);
}

// Al pasar a un catálogo por sucursal, las copias de un producto compartido recibieron id nuevo.
// Lo registrado sin internet antes de ese cambio llega con el id viejo y se pasa a la copia de su sucursal.
export async function withCurrentProductId(db, actor, input) {
  if (!isUuid(input?.productId)) return input;
  const branchId = isUuid(input.branchId) ? input.branchId : actor.branchId;
  if (!branchId) return input;
  const { rows } = await db.query('SELECT new_id FROM product_id_moves WHERE old_id = $1 AND branch_id = $2', [input.productId, branchId]);
  return rows[0] ? { ...input, productId: rows[0].new_id } : input;
}

async function insertOperation(
  db,
  { id, branchId, productId, kind, reason, note = null, voidsOperationId = null, correctsOperationId = null, userId, occurredAt = null },
) {
  await db.query(
    `INSERT INTO operations (id, branch_id, product_id, kind, reason, note, voids_operation_id, corrects_operation_id, user_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamptz, now()))`,
    [id, branchId, productId, kind, reason, note, voidsOperationId, correctsOperationId, userId, occurredAt],
  );
}

function validateTime(value, fields) {
  const result = validateOccurredAt(value);
  if (!result.ok) fields.occurredAt = result.error;
  return result.value ?? null;
}

// Una operación de otro día queda en ese día local, a la hora en que se registró.
async function operationTime(db, input, timeZone, fields) {
  const recordedAt = validateTime(input.occurredAt, fields);
  const none = { occurredAt: recordedAt, operationDate: null, recordedAt };
  if (!input.operationDate || fields.occurredAt) return none;
  // Con la hora de la base, la misma que toma created_at en esta transacción.
  const base = recordedAt ?? (await db.query('SELECT now() AS now')).rows[0].now.toISOString();
  const recordedOn = todayLocal(timeZone, new Date(base));
  if (input.operationDate === recordedOn) return none;
  const error = operationDateError(input.operationDate, recordedOn);
  if (error) {
    fields.operationDate = error;
    return none;
  }
  const { rows } = await db.query(`SELECT ($1::date + ($2::timestamptz AT TIME ZONE $3)::time) AT TIME ZONE $3 AS at`, [
    input.operationDate,
    base,
    timeZone,
  ]);
  return { occurredAt: rows[0].at.toISOString(), operationDate: input.operationDate, recordedAt };
}

async function lockBatches(db, productId, branchId) {
  await db.query('SELECT id FROM batches WHERE product_id = $1 AND branch_id = $2 FOR UPDATE', [productId, branchId]);
}

function validateNote(value, fields) {
  const note = cleanText(value, 1000);
  if (note.length > 300) fields.note = 'La nota admite hasta 300 caracteres.';
  return note;
}

const MISSING_OPERATION_ID = 'Falta el identificador de la operación. Recargar la pantalla y volver a intentar.';

function requireOperationId(id) {
  if (!isUuid(id)) throw new HttpError(400, MISSING_OPERATION_ID);
}

export async function registerEntry(db, actor, branchId, input, timeZone = DEFAULT_TIME_ZONE) {
  requireOperationId(input.id);
  const dup = await existingOperation(db, input.id, actor, 'entry', input.productId);
  if (dup) return dup;
  const product = await lockProduct(db, input.productId, branchId);
  const fields = {};
  const qty = parseQuantity(input.quantity, { allowFraction: product.allows_fraction });
  if (!qty.ok) fields.quantity = qty.error;
  const lotCode = cleanText(input.lotCode, 200) || null;
  if (lotCode && lotCode.length > 40) fields.lotCode = 'El lote admite hasta 40 caracteres.';
  const expiresOn = input.expiresOn || null;
  if (expiresOn && !isIsoDate(expiresOn)) fields.expiresOn = 'Seleccionar una fecha válida.';
  if (product.tracks_expiry && !expiresOn) fields.expiresOn = 'Este producto vence: seleccionar la fecha de vencimiento.';
  const cost = parseMoney(input.unitCost, { required: false });
  if (!cost.ok) fields.unitCost = cost.error;
  if (!ENTRY_REASONS.includes(input.reason)) fields.reason = 'Seleccionar el motivo de la entrada.';
  const note = validateNote(input.note, fields);
  const time = await operationTime(db, input, timeZone, fields);
  if (Object.keys(fields).length) throw new ValidationError(fields);

  await db.query(
    `INSERT INTO batches (product_id, branch_id, lot_code, expires_on) VALUES ($1, $2, $3, $4)
     ON CONFLICT (product_id, branch_id, coalesce(lower(lot_code), ''), coalesce(expires_on, 'infinity'::date)) DO NOTHING`,
    [product.id, branchId, lotCode, expiresOn],
  );
  const batch = await db.query(
    `SELECT id FROM batches WHERE product_id = $1 AND branch_id = $2
        AND coalesce(lower(lot_code), '') = coalesce(lower($3::text), '') AND coalesce(expires_on, 'infinity'::date) = coalesce($4::date, 'infinity'::date)`,
    [product.id, branchId, lotCode, expiresOn],
  );
  const batchId = batch.rows[0].id;
  await insertOperation(db, {
    id: input.id,
    branchId,
    productId: product.id,
    kind: 'entry',
    reason: input.reason,
    note: note || null,
    userId: actor.id,
    occurredAt: time.occurredAt,
  });
  await db.query(`INSERT INTO movements (operation_id, batch_id, quantity, unit_cost_cents) VALUES ($1, $2, $3, $4)`, [
    input.id,
    batchId,
    quantityToDb(qty.value),
    cost.value,
  ]);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'inventory_entry',
    entity: 'operation',
    entityId: input.id,
    after: {
      product: product.name,
      quantity: quantityToDb(qty.value),
      lotCode,
      expiresOn,
      unitCostCents: cost.value,
      reason: input.reason,
      note,
      occurredAt: time.recordedAt,
      operationDate: time.operationDate,
    },
  });
  return { id: input.id, duplicate: false };
}

async function lockedBatchStock(db, productId, branchId) {
  await lockBatches(db, productId, branchId);
  const { rows } = await db.query(
    `SELECT b.id, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on, b.created_at, coalesce(sum(m.quantity), 0)::text AS stock
       FROM batches b LEFT JOIN movements m ON m.batch_id = b.id
      WHERE b.product_id = $1 AND b.branch_id = $2
      GROUP BY b.id`,
    [productId, branchId],
  );
  return rows.map((r) => ({ id: r.id, expiresOn: r.expires_on, createdAt: r.created_at.toISOString(), stock: quantityFromDb(r.stock) }));
}

export async function registerOutput(db, actor, branchId, input, today, timeZone = DEFAULT_TIME_ZONE) {
  requireOperationId(input.id);
  const dup = await existingOperation(db, input.id, actor, 'output', input.productId);
  if (dup) return dup;
  const product = await lockProduct(db, input.productId, branchId);
  const fields = {};
  const qty = parseQuantity(input.quantity, { allowFraction: product.allows_fraction });
  if (!qty.ok) fields.quantity = qty.error;
  if (!OUTPUT_REASONS.includes(input.reason)) fields.reason = 'Seleccionar el motivo de la salida.';
  const note = validateNote(input.note, fields);
  const time = await operationTime(db, input, timeZone, fields);
  if (Object.keys(fields).length) throw new ValidationError(fields);

  const batches = await lockedBatchStock(db, product.id, branchId);
  const result = allocateOutput(batches, qty.value);
  if (!result.ok) {
    throw new ValidationError({
      quantity: `No hay suficiente existencia. Disponible: ${formatQuantityWithUnit(result.available, product.unit)}.`,
    });
  }
  await insertOperation(db, {
    id: input.id,
    branchId,
    productId: product.id,
    kind: 'output',
    reason: input.reason,
    note: note || null,
    userId: actor.id,
    occurredAt: time.occurredAt,
  });
  for (const a of result.allocations) {
    await db.query('INSERT INTO movements (operation_id, batch_id, quantity) VALUES ($1, $2, $3)', [
      input.id,
      a.batchId,
      quantityToDb(-a.quantity),
    ]);
  }
  // Vencido el día de la operación, no hoy: una salida de antes del vencimiento no lo incluye.
  const day = time.operationDate ?? today;
  const usedExpired = result.allocations.some((a) => a.expiresOn && a.expiresOn < day);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'inventory_output',
    entity: 'operation',
    entityId: input.id,
    after: {
      product: product.name,
      quantity: quantityToDb(qty.value),
      reason: input.reason,
      note,
      usedExpired,
      occurredAt: time.recordedAt,
      operationDate: time.operationDate,
    },
  });
  return { id: input.id, duplicate: false, usedExpired };
}

// FOR UPDATE: dos anulaciones o correcciones simultáneas de la misma operación esperan una a la otra.
async function lockOpenOperation(db, actor, operationId, verb = 'anular') {
  const { rows } = await db.query(
    `SELECT o.*, p.name AS product_name, p.unit FROM operations o JOIN products p ON p.id = o.product_id WHERE o.id = $1 FOR UPDATE OF o`,
    [operationId],
  );
  const original = rows[0];
  // El cajero solo anula en su sucursal; una operación de otra se trata como inexistente.
  if (!original || (!can(actor, 'branches.all') && original.branch_id !== actor.branchId)) {
    throw new HttpError(404, 'La operación no existe.');
  }
  if (original.kind === 'void') throw new HttpError(400, `Una anulación no se puede ${verb}.`);
  const already = await db.query('SELECT 1 FROM operations WHERE voids_operation_id = $1', [operationId]);
  if (already.rows.length) throw new HttpError(409, 'Esta operación ya estaba anulada.', { code: 'already_voided' });
  return original;
}

function operationMovements(db, operationId) {
  return db.query(
    `SELECT m.batch_id, m.quantity::text AS quantity, m.unit_cost_cents,
            (SELECT coalesce(sum(x.quantity), 0) FROM movements x WHERE x.batch_id = m.batch_id)::text AS batch_stock
       FROM movements m WHERE m.operation_id = $1`,
    [operationId],
  );
}

async function insertVoid(db, actor, original, voidId, reason, movements) {
  await insertOperation(db, {
    id: voidId,
    branchId: original.branch_id,
    productId: original.product_id,
    kind: 'void',
    reason,
    voidsOperationId: original.id,
    userId: actor.id,
  });
  for (const m of movements) {
    await db.query('INSERT INTO movements (operation_id, batch_id, quantity) VALUES ($1, $2, $3)', [
      voidId,
      m.batch_id,
      quantityToDb(-quantityFromDb(m.quantity)),
    ]);
  }
}

export async function voidOperation(db, actor, operationId, input) {
  if (!isUuid(operationId)) throw new HttpError(404, 'La operación no existe.');
  requireOperationId(input.id);
  const dup = await existingOperation(db, input.id, actor, 'void', operationId);
  if (dup) return dup;
  const reason = cleanText(input.reason, 1000);
  if (!reason) throw new ValidationError({ reason: 'Ingresar el motivo de la anulación.' });
  if (reason.length > 300) throw new ValidationError({ reason: 'El motivo admite hasta 300 caracteres.' });
  const original = await lockOpenOperation(db, actor, operationId);
  // Mismo orden de bloqueo que entradas y salidas (producto, luego lotes) para no trabarse con ellas.
  await db.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [original.product_id]);
  await lockBatches(db, original.product_id, original.branch_id);
  const movements = await operationMovements(db, operationId);
  for (const m of movements.rows) {
    const qty = quantityFromDb(m.quantity);
    if (qty > 0 && quantityFromDb(m.batch_stock) < qty) {
      throw new HttpError(
        409,
        'No se puede anular esta entrada porque ya salió parte de ese lote. Registrar una salida con motivo "Ajuste por conteo".',
        {
          code: 'stock_used',
        },
      );
    }
  }
  await insertVoid(db, actor, original, input.id, reason, movements.rows);
  await audit(db, {
    userId: actor.id,
    branchId: original.branch_id,
    action: 'operation_voided',
    entity: 'operation',
    entityId: operationId,
    before: { kind: original.kind, product: original.product_name, reason: original.reason },
    after: { voidId: input.id, reason },
  });
  return { id: input.id, duplicate: false, branchId: original.branch_id };
}

// Corrige el número de lote o la fecha de vencimiento escritos al registrar la entrada. No cambia la existencia;
// el valor anterior queda en la auditoría.
export async function updateBatch(db, actor, branchId, batchId, input) {
  if (!isUuid(batchId)) throw new HttpError(404, 'El lote no existe en esta sucursal. Recargar la pantalla.');
  const found = await db.query('SELECT product_id FROM batches WHERE id = $1 AND branch_id = $2', [batchId, branchId]);
  if (!found.rows[0]) throw new HttpError(404, 'El lote no existe en esta sucursal. Recargar la pantalla.');
  // Mismo orden de bloqueo que entradas y salidas (producto, luego lotes). Un producto desactivado también se puede corregir.
  const { rows: products } = await db.query('SELECT id, name, tracks_expiry FROM products WHERE id = $1 FOR UPDATE', [
    found.rows[0].product_id,
  ]);
  const product = products[0];
  const { rows } = await db.query(
    `SELECT id, lot_code, to_char(expires_on, 'YYYY-MM-DD') AS expires_on FROM batches WHERE id = $1 FOR UPDATE`,
    [batchId],
  );
  const batch = rows[0];

  const fields = {};
  const lotCode = cleanText(input.lotCode, 200) || null;
  if (lotCode && lotCode.length > 40) fields.lotCode = 'El lote admite hasta 40 caracteres.';
  const expiresOn = input.expiresOn || null;
  if (expiresOn && !isIsoDate(expiresOn)) fields.expiresOn = 'Seleccionar una fecha válida.';
  if (product.tracks_expiry && !expiresOn) fields.expiresOn = 'Este producto vence: seleccionar la fecha de vencimiento.';
  const reason = cleanText(input.reason, 1000);
  if (!reason) fields.reason = 'Ingresar el motivo de la corrección.';
  else if (reason.length > 300) fields.reason = 'El motivo admite hasta 300 caracteres.';
  if (Object.keys(fields).length) throw new ValidationError(fields);
  if (lotCode === batch.lot_code && expiresOn === batch.expires_on) return { ok: true, changed: false };

  const clash = await db.query(
    `SELECT 1 FROM batches WHERE product_id = $1 AND branch_id = $2 AND id <> $3
        AND coalesce(lower(lot_code), '') = coalesce(lower($4::text), '') AND coalesce(expires_on, 'infinity'::date) = coalesce($5::date, 'infinity'::date)`,
    [product.id, branchId, batchId, lotCode, expiresOn],
  );
  if (clash.rows.length) {
    throw new ValidationError({
      batch:
        'Este producto ya tiene otro lote con el mismo lote y la misma fecha de vencimiento, aunque ya no tenga existencia. Cambiar el lote o la fecha.',
    });
  }
  await db.query('UPDATE batches SET lot_code = $2, expires_on = $3 WHERE id = $1', [batchId, lotCode, expiresOn]);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'batch_updated',
    entity: 'batch',
    entityId: batchId,
    before: { product: product.name, lotCode: batch.lot_code ?? 'Sin lote', expiresOn: batch.expires_on ?? 'Sin fecha' },
    after: { product: product.name, lotCode: lotCode ?? 'Sin lote', expiresOn: expiresOn ?? 'Sin fecha', reason },
  });
  return { ok: true, changed: true };
}

// Corregir anula la operación original y registra la corregida en la misma transacción, con la misma
// fecha y, en una entrada, en el mismo lote. Así la existencia sigue siendo la suma de los movimientos.
export async function correctOperation(db, actor, operationId, input, today) {
  if (!isUuid(operationId)) throw new HttpError(404, 'La operación no existe.');
  requireOperationId(input.id);
  if (!isUuid(input.voidId) || input.voidId.toLowerCase() === input.id.toLowerCase()) {
    throw new HttpError(400, MISSING_OPERATION_ID);
  }
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.id]);
  const retried = await findOwnCorrection(db, actor, operationId, input);
  if (retried) return retried;

  const original = await lockOpenOperation(db, actor, operationId, 'corregir');
  // Ningún rol tiene hoy anular sin registrar entradas y salidas; la guarda queda por si se crea uno.
  if (!can(actor, original.kind === 'entry' ? 'inventory.entry' : 'inventory.output')) {
    throw new HttpError(403, 'Este usuario no tiene permiso para corregir esta operación.');
  }
  // Mismo orden de bloqueo que entradas y salidas (producto, luego lotes) para no trabarse con ellas.
  const { rows: productRows } = await db.query('SELECT id, name, unit, allows_fraction, active FROM products WHERE id = $1 FOR UPDATE', [
    original.product_id,
  ]);
  const product = productRows[0];
  if (!product.active) {
    throw new HttpError(409, 'El producto está desactivado. Activarlo en Inventario antes de corregir sus movimientos.', {
      code: 'product_inactive',
    });
  }
  await lockBatches(db, product.id, original.branch_id);
  const movements = (await operationMovements(db, operationId)).rows;
  const isEntry = original.kind === 'entry';
  if (isEntry && movements.length !== 1) {
    throw new HttpError(409, 'Esta entrada no se puede corregir. Anularla y registrarla de nuevo.', { code: 'not_correctable' });
  }
  const before = {
    quantity: movements.reduce((sum, m) => sum + quantityFromDb(m.quantity), 0),
    unitCostCents: centsFromDb(movements[0]?.unit_cost_cents),
    reason: original.reason,
    note: original.note ?? '',
  };

  const fields = {};
  const qty = parseQuantity(input.quantity, { allowFraction: product.allows_fraction });
  if (!qty.ok) fields.quantity = qty.error;
  const cost = isEntry ? parseMoney(input.unitCost, { required: false }) : { ok: true, value: null };
  if (!cost.ok) fields.unitCost = cost.error;
  if (!(isEntry ? ENTRY_REASONS : OUTPUT_REASONS).includes(input.reason)) {
    fields.reason = `Seleccionar el motivo de la ${isEntry ? 'entrada' : 'salida'}.`;
  }
  const note = validateNote(input.note, fields);
  const correctionReason = cleanText(input.correctionReason, 1000);
  if (!correctionReason) fields.correctionReason = 'Escribir por qué se corrige.';
  else if (correctionReason.length > 300) fields.correctionReason = 'El motivo admite hasta 300 caracteres.';
  if (Object.keys(fields).length) throw new ValidationError(fields);

  const newQuantity = isEntry ? qty.value : -qty.value;
  const after = { quantity: newQuantity, unitCostCents: cost.value, reason: input.reason, note };
  if (Object.keys(after).every((key) => after[key] === before[key])) {
    const what = isEntry ? 'la cantidad, el costo, el motivo o la nota' : 'la cantidad, el motivo o la nota';
    throw new ValidationError({}, `No hay cambios para guardar. Cambiar ${what}.`);
  }
  if (isEntry) {
    // Lo que ya salió del lote se queda: la existencia del lote no puede quedar negativa.
    const minimum = before.quantity - quantityFromDb(movements[0].batch_stock);
    if (qty.value < minimum) {
      throw new ValidationError({
        quantity: `La cantidad corregida tiene que ser de al menos ${formatQuantityWithUnit(minimum, product.unit)}, porque ya salió parte de este lote.`,
      });
    }
  }

  await insertVoid(db, actor, original, input.voidId, `Corrección: ${correctionReason}`, movements);
  let allocations;
  if (isEntry) {
    allocations = [{ batchId: movements[0].batch_id, quantity: qty.value }];
  } else {
    const previous = movements.map((m) => ({ batchId: m.batch_id, quantity: -quantityFromDb(m.quantity) }));
    const result = allocateCorrectedOutput(await lockedBatchStock(db, product.id, original.branch_id), previous, qty.value);
    if (!result.ok) {
      throw new ValidationError({
        quantity: `No hay suficiente existencia. Disponible contando esta salida: ${formatQuantityWithUnit(result.available, product.unit)}.`,
      });
    }
    allocations = result.allocations.map((a) => ({ ...a, quantity: -a.quantity }));
  }
  await insertOperation(db, {
    id: input.id,
    branchId: original.branch_id,
    productId: product.id,
    kind: original.kind,
    reason: input.reason,
    note: note || null,
    correctsOperationId: operationId,
    userId: actor.id,
    occurredAt: original.occurred_at.toISOString(),
  });
  for (const a of allocations) {
    await db.query('INSERT INTO movements (operation_id, batch_id, quantity, unit_cost_cents) VALUES ($1, $2, $3, $4)', [
      input.id,
      a.batchId,
      quantityToDb(a.quantity),
      isEntry ? cost.value : null,
    ]);
  }
  await audit(db, {
    userId: actor.id,
    branchId: original.branch_id,
    action: 'operation_corrected',
    entity: 'operation',
    entityId: operationId,
    before: { kind: original.kind, product: product.name, ...auditValues(before) },
    after: { correctionId: input.id, ...auditValues(after), correctionReason },
  });
  const usedExpired = !isEntry && allocations.some((a) => a.expiresOn && a.expiresOn < today);
  return { id: input.id, duplicate: false, voidId: input.voidId, branchId: original.branch_id, usedExpired };
}

function auditValues({ quantity, unitCostCents, reason, note }) {
  return { quantity: quantityToDb(Math.abs(quantity)), unitCostCents, reason, note };
}

// Como findOwnOperation: se consulta antes de los permisos, para que un reintento responda que ya quedó guardada.
export async function findOwnCorrection(db, actor, operationId, input) {
  if (!isUuid(input?.id)) return null;
  const { rows } = await db.query('SELECT id, user_id, branch_id, corrects_operation_id FROM operations WHERE id = $1', [input.id]);
  if (!rows[0]) return null;
  if (rows[0].user_id !== actor.id || rows[0].corrects_operation_id !== String(operationId).toLowerCase()) {
    throw new HttpError(409, 'Esta operación ya se registró. Recargar la pantalla para ver el estado actual.', { code: 'conflict' });
  }
  return { id: rows[0].id, duplicate: true, branchId: rows[0].branch_id };
}

const KINDS = ['entry', 'output', 'void'];
const OPERATION_REASONS = [...new Set([...ENTRY_REASONS, ...OUTPUT_REASONS])];

// Filtros de la lista de movimientos y de su CSV. Ocupan los marcadores $1 a $9.
// `from` y `to` son fechas locales; se comparan contra la fecha local en que ocurrió la operación.
// `q` busca en el nombre o código del producto y en el lote de cualquiera de sus movimientos.
export function operationFilters({
  branchId,
  productId = null,
  kind = null,
  from = null,
  to = null,
  timeZone,
  q = '',
  reason = null,
  userId = null,
}) {
  const where = `o.branch_id = $1
        AND ($2::uuid IS NULL OR o.product_id = $2)
        AND ($3::text IS NULL OR o.kind = $3)
        AND ($4::date IS NULL OR (o.occurred_at AT TIME ZONE $6)::date >= $4)
        AND ($5::date IS NULL OR (o.occurred_at AT TIME ZONE $6)::date <= $5)
        AND ($7 = '' OR p.name ILIKE '%' || $7 || '%' OR p.code ILIKE '%' || $7 || '%'
             OR EXISTS (SELECT 1 FROM movements mq JOIN batches bq ON bq.id = mq.batch_id
                         WHERE mq.operation_id = o.id AND bq.lot_code ILIKE '%' || $7 || '%'))
        AND ($8::text IS NULL OR o.reason = $8)
        AND ($9::uuid IS NULL OR o.user_id = $9)`;
  const params = [
    branchId,
    isUuid(productId) ? productId : null,
    KINDS.includes(kind) ? kind : null,
    isIsoDate(from) ? from : null,
    isIsoDate(to) ? to : null,
    timeZone,
    likePattern(cleanText(q, 100)),
    OPERATION_REASONS.includes(reason) ? reason : null,
    isUuid(userId) ? userId : null,
  ];
  return { where, params };
}

export async function listOperations(db, filters, paging) {
  const { where, params } = operationFilters(filters);
  return queryPage(
    db,
    `SELECT o.id, o.kind, o.reason, o.note, o.occurred_at, o.created_at, o.voids_operation_id, o.corrects_operation_id,
            p.id AS product_id, p.name AS product_name, p.unit, p.allows_fraction, p.active AS product_active, u.full_name AS user_name,
            (SELECT sum(m.quantity) FROM movements m WHERE m.operation_id = o.id)::text AS quantity,
            (SELECT max(m.unit_cost_cents) FROM movements m WHERE m.operation_id = o.id) AS unit_cost_cents,
            (SELECT string_agg(coalesce(b.lot_code, 'Sin lote') || coalesce(' (' || to_char(b.expires_on, 'YYYY-MM-DD') || ')', ''), ', ')
               FROM movements m JOIN batches b ON b.id = m.batch_id WHERE m.operation_id = o.id) AS lots,
            (SELECT count(*) FROM movements m WHERE m.operation_id = o.id)::int AS lot_count,
            EXISTS (SELECT 1 FROM operations fix WHERE fix.corrects_operation_id = o.voids_operation_id) AS voids_for_correction,
            v.id AS voided_by_id, v.reason AS void_reason, v.created_at AS voided_at, vu.full_name AS voided_by_name,
            c.id AS corrected_by_id,
            count(*) OVER () AS total
       FROM operations o
       JOIN products p ON p.id = o.product_id
       JOIN users u ON u.id = o.user_id
       LEFT JOIN operations v ON v.voids_operation_id = o.id
       LEFT JOIN users vu ON vu.id = v.user_id
       LEFT JOIN operations c ON c.corrects_operation_id = o.id
      WHERE ${where}
      ORDER BY o.occurred_at DESC, o.created_at DESC, o.id
      LIMIT $10 OFFSET $11`,
    params,
    paging,
    (r) => ({
      id: r.id,
      kind: r.kind,
      reason: r.reason,
      note: r.note,
      occurredAt: r.occurred_at,
      createdAt: r.created_at,
      productId: r.product_id,
      productName: r.product_name,
      unit: r.unit,
      allowsFraction: r.allows_fraction,
      productActive: r.product_active,
      userName: r.user_name,
      quantity: quantityFromDb(r.quantity),
      unitCostCents: centsFromDb(r.unit_cost_cents),
      lots: r.lots,
      lotCount: r.lot_count,
      voidsOperationId: r.voids_operation_id,
      voided: r.voided_by_id ? { reason: r.void_reason, at: r.voided_at, by: r.voided_by_name } : null,
      correctsOperationId: r.corrects_operation_id,
      voidsForCorrection: r.voids_for_correction,
      correctedById: r.corrected_by_id,
    }),
  );
}

// Usuarios que registraron algo en la sucursal, para el filtro de Movimientos.
export async function operationUsers(db, branchId) {
  const { rows } = await db.query(
    `SELECT u.id, u.full_name FROM users u
      WHERE EXISTS (SELECT 1 FROM operations o WHERE o.user_id = u.id AND o.branch_id = $1)
      ORDER BY lower(u.full_name) COLLATE "es-x-icu", u.id`,
    [branchId],
  );
  return rows.map((r) => ({ id: r.id, fullName: r.full_name }));
}
