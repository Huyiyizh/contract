const database = require("../config/database");

// Per-user "revision" counter used for optimistic concurrency on the whole-state
// save endpoint. Every successful PUT /api/state bumps this by one; the client
// echoes back the revision it loaded so a stale save can be rejected instead of
// silently overwriting a change made on another device or browser tab.

async function getRevision(userId) {
  const row = await database.queryOne(
    "SELECT revision FROM user_state_revisions WHERE user_id = ?",
    [userId]
  );
  return row ? Number(row.revision || 0) : 0;
}

// Reads the current revision inside an open write transaction. On MySQL the row
// is locked (SELECT ... FOR UPDATE) so a concurrent save cannot slip between the
// read and the bump. On SQLite the single connection already serializes writes.
async function lockRevision(tx, userId) {
  if (database.isMysql) {
    await tx.run("INSERT IGNORE INTO user_state_revisions (user_id, revision) VALUES (?, 0)", [userId]);
    const row = await tx.get("SELECT revision FROM user_state_revisions WHERE user_id = ? FOR UPDATE", [userId]);
    return row ? Number(row.revision || 0) : 0;
  }
  const row = await tx.get("SELECT revision FROM user_state_revisions WHERE user_id = ?", [userId]);
  return row ? Number(row.revision || 0) : 0;
}

async function setRevision(tx, userId, revision) {
  if (database.isMysql) {
    await tx.run(
      `INSERT INTO user_state_revisions (user_id, revision) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE revision = VALUES(revision)`,
      [userId, revision]
    );
    return;
  }
  await tx.run(
    `INSERT INTO user_state_revisions (user_id, revision, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id) DO UPDATE SET revision = excluded.revision, updated_at = CURRENT_TIMESTAMP`,
    [userId, revision]
  );
}

module.exports = { getRevision, lockRevision, setRevision };
