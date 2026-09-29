const crypto = require("node:crypto");
const database = require("../config/database");

async function create(token, userId, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const expiresAt = new Date(Date.now() + ttlMs).toISOString().slice(0, 23).replace("T", " ");
  await database.execute(
    "INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
    [userId, hashToken(token), expiresAt]
  );
}

async function findUser(token) {
  if (!token) return null;
  const nowExpression = database.isMysql ? "CURRENT_TIMESTAMP(3)" : "CURRENT_TIMESTAMP";
  return database.queryOne(
    `SELECT u.id, u.username, u.display_name AS displayName, u.flower_name AS flowerName, u.email
     FROM user_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL
       AND (s.expires_at IS NULL OR s.expires_at > ${nowExpression})
       AND u.deleted_at IS NULL`,
    [hashToken(token)]
  );
}

async function revoke(token) {
  const nowExpression = database.isMysql ? "CURRENT_TIMESTAMP(3)" : "CURRENT_TIMESTAMP";
  await database.execute(`UPDATE user_sessions SET revoked_at = ${nowExpression} WHERE token_hash = ?`, [hashToken(token)]);
}

async function revokeByUserId(userId) {
  const nowExpression = database.isMysql ? "CURRENT_TIMESTAMP(3)" : "CURRENT_TIMESTAMP";
  await database.execute(`UPDATE user_sessions SET revoked_at = ${nowExpression} WHERE user_id = ? AND revoked_at IS NULL`, [userId]);
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// Remove sessions that are expired or already revoked so the table does not
// grow without bound. Called on startup and on a daily interval.
async function deleteStale() {
  if (database.isMysql) {
    await database.execute(
      "DELETE FROM user_sessions WHERE (expires_at IS NOT NULL AND expires_at < CURRENT_TIMESTAMP(3)) OR revoked_at IS NOT NULL",
      []
    );
    return;
  }
  await database.execute(
    "DELETE FROM user_sessions WHERE (expires_at IS NOT NULL AND datetime(expires_at) < datetime('now')) OR revoked_at IS NOT NULL",
    []
  );
}

module.exports = { create, deleteStale, findUser, revoke, revokeByUserId };
