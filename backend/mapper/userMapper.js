const database = require("../config/database");

async function findByUsername(username, includeInactive = false) {
  const statusClause = includeInactive ? "" : " AND status = 1";
  return database.queryOne(
    `SELECT id, username, display_name AS displayName, flower_name AS flowerName, email,
            password_salt AS passwordSalt, password_hash AS passwordHash, role, status
     FROM users
     WHERE username = ? AND deleted_at IS NULL${statusClause}`,
    [username]
  );
}

async function insertUser(user) {
  await database.execute(
    `INSERT INTO users (id, username, display_name, flower_name, email, password_salt, password_hash, role)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [user.id, user.username, user.displayName, user.flowerName || "", user.email || null, user.passwordSalt, user.passwordHash, user.role || "member"]
  );
}

async function updatePassword(username, passwordSalt, passwordHash) {
  await database.execute(
    "UPDATE users SET password_salt = ?, password_hash = ? WHERE username = ?",
    [passwordSalt, passwordHash, username]
  );
}

async function updateProfile(username, values) {
  await database.execute(
    "UPDATE users SET display_name = ?, flower_name = ?, email = ? WHERE username = ?",
    [values.displayName, values.flowerName || "", values.email || null, username]
  );
}

async function touchLastLogin(id) {
  if (!database.isMysql) return;
  await database.execute("UPDATE users SET last_login_at = UTC_TIMESTAMP(3) WHERE id = ?", [id]);
}

async function listRegisteredUsers() {
  const orderExpression = database.isMysql ? "created_at" : "datetime(created_at)";
  return database.queryAll(
    `SELECT id, username, display_name AS displayName, flower_name AS flowerName, email, created_at AS createdAt
     FROM users
      WHERE username <> 'admin' AND role NOT IN ('admin', 'root') AND deleted_at IS NULL AND status = 1
     ORDER BY ${orderExpression} DESC, username ASC`
  );
}

async function deleteByUsername(username) {
  const user = await findByUsername(username, true);
  if (!user || user.role === "admin" || user.role === "root") return false;

  await database.withTransaction(async (tx) => {
    await tx.run("DELETE FROM contracts WHERE user_id = ?", [user.id]);
    await tx.run("DELETE FROM users WHERE username = ?", [username]);
  });
  return true;
}

module.exports = { deleteByUsername, findByUsername, insertUser, listRegisteredUsers, touchLastLogin, updatePassword, updateProfile };
