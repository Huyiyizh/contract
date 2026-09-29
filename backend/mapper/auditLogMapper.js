const database = require("../config/database");

// Best-effort audit trail. Only MySQL has the audit_logs table (the SQLite
// build is single-user and skips it). An audit failure must never break a save,
// so writes are wrapped in try/catch and swallowed with a log line.
async function record(tx, userId, action, entityType, entityId, data) {
  if (!database.isMysql) return;
  try {
    await tx.run(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, new_data)
       VALUES (?, ?, ?, ?, CAST(? AS JSON))`,
      [userId || null, action, entityType, entityId || null, JSON.stringify(data || {})]
    );
  } catch (error) {
    console.error("Audit log write failed:", error.message || error);
  }
}

module.exports = { record };
