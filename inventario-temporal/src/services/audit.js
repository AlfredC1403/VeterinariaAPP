import { pageResult } from '../http/http.js';

export async function audit(
  db,
  { userId = null, branchId = null, action, entity = null, entityId = null, before = null, after = null, ip = null },
) {
  await db.query(
    `INSERT INTO audit_log (user_id, branch_id, action, entity, entity_id, before_value, after_value, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [userId, branchId, action, entity, entityId, before && JSON.stringify(before), after && JSON.stringify(after), ip],
  );
}

export async function listAudit(db, paging) {
  const { rows } = await db.query(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.before_value, a.after_value, a.created_at,
            u.full_name AS user_name, b.name AS branch_name, count(*) OVER () AS total
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN branches b ON b.id = a.branch_id
      ORDER BY a.id DESC
      LIMIT $1 OFFSET $2`,
    [paging.pageSize, paging.offset],
  );
  const total = rows.length ? Number(rows[0].total) : 0;
  return pageResult(
    rows.map((r) => ({
      id: Number(r.id),
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      before: r.before_value,
      after: r.after_value,
      createdAt: r.created_at,
      userName: r.user_name,
      branchName: r.branch_name,
    })),
    total,
    paging,
  );
}
