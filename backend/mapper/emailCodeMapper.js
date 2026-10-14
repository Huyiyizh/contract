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
     WHERE username = ? AND email = ? AND purpose = ? AND code = ?
       AND used_at IS NULL AND (used = 0 OR used IS NULL)
     ORDER BY ${orderExpression} DESC
     LIMIT 1`,
    [username, email, purpose, code]
  );
}

async function consumeCode(username, email, purpose, code) {
  const nowExpression = database.isMysql ? "UTC_TIMESTAMP(3)" : "CURRENT_TIMESTAMP";
  const expiryPredicate = database.isMysql
    ? "expires_at > UTC_TIMESTAMP(3)"
    : "datetime(expires_at) > datetime('now')";
  const result = await database.execute(
    `UPDATE email_codes
        SET used = 1, used_at = ${nowExpression}
      WHERE username = ? AND email = ? AND purpose = ? AND code = ?
        AND used_at IS NULL AND (used = 0 OR used IS NULL) AND ${expiryPredicate}`,
    [username, email, purpose, code]
  );
  return Number(result.affectedRows ?? result.changes ?? 0) === 1;
}

async function deleteExpired() {
  if (database.isMysql) {
    await database.execute("DELETE FROM email_codes WHERE expires_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY) OR used_at IS NOT NULL OR used = 1");
    return;
  }
  await database.execute("DELETE FROM email_codes WHERE datetime(expires_at) < datetime('now', '-1 day') OR used_at IS NOT NULL");
}

module.exports = { consumeCode, deleteExpired, findActiveCode, insertCode };
