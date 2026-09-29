const database = require("../config/database");

async function insertCode(record) {
  const expiresAt = database.isMysql ? new Date(record.expiresAt) : record.expiresAt;
  await database.execute(
    `INSERT INTO email_codes (id, username, email, purpose, code, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [record.id, record.username, record.email, record.purpose, record.code, expiresAt]
  );
}

async function findActiveCode(username, email, purpose, code) {
  const orderExpression = database.isMysql ? "created_at" : "datetime(created_at)";
  return database.queryOne(
    `SELECT id, username, email, purpose, code, expires_at AS expiresAt, used_at AS usedAt
     FROM email_codes
     WHERE username = ? AND email = ? AND purpose = ? AND code = ? AND used_at IS NULL
     ORDER BY ${orderExpression} DESC
     LIMIT 1`,
    [username, email, purpose, code]
  );
}

async function markUsed(id) {
  const nowExpression = database.isMysql ? "CURRENT_TIMESTAMP(3)" : "CURRENT_TIMESTAMP";
  await database.execute(`UPDATE email_codes SET used_at = ${nowExpression} WHERE id = ?`, [id]);
}

async function deleteExpired() {
  if (database.isMysql) {
    await database.execute("DELETE FROM email_codes WHERE expires_at < DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 DAY) OR used_at IS NOT NULL");
    return;
  }
  await database.execute("DELETE FROM email_codes WHERE datetime(expires_at) < datetime('now', '-1 day') OR used_at IS NOT NULL");
}

module.exports = { deleteExpired, findActiveCode, insertCode, markUsed };
