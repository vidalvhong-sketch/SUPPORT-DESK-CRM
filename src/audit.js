export async function audit(pool, { userId = null, action, detail = null, clientId = 1 }) {
  await pool.query('insert into audit_log (client_id, user_id, action, detail) values ($1,$2,$3,$4)', [clientId, userId, action, detail]);
}
