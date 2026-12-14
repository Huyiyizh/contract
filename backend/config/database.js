const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { DATA_DIR, DB_DRIVER, DB_PATH, DEFAULT_USER_ID, MYSQL_CONFIG, ROOT } = require("./appConfig");

fs.mkdirSync(DATA_DIR, { recursive: true });
let db = null;
let pool = null;
let sqliteTransactionTail = Promise.resolve();

if (DB_DRIVER === "sqlite") {
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      flower_name TEXT,
      email TEXT,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '${DEFAULT_USER_ID}',
      no TEXT NOT NULL,
      company TEXT NOT NULL,
      project TEXT NOT NULL,
      signed_date TEXT,
      amount REAL NOT NULL DEFAULT 0,
      pay_by_ratio INTEGER NOT NULL DEFAULT 1,
      total_installments INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL,
      installment_no INTEGER NOT NULL,
      type TEXT,
      ratio TEXT,
      amount REAL NOT NULL DEFAULT 0,
      paid INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      paid_date TEXT,
      collection_recorded INTEGER NOT NULL DEFAULT 0,
      note TEXT,
      FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS email_codes (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS user_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS user_state_revisions (
      user_id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payment_collections (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL,
      contract_id TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      received_date TEXT,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
    );
  `);
  ensureSqliteSchema();
}

async function initializeDatabase() {
  if (DB_DRIVER !== "mysql") return;
  if (MYSQL_CONFIG.user.toLowerCase() === "root") {
    throw new Error("DB_USER must be a dedicated application account; root is not allowed.");
  }
  const mysql = require("mysql2/promise");
  pool = mysql.createPool({
    host: MYSQL_CONFIG.host,
    port: MYSQL_CONFIG.port,
    user: MYSQL_CONFIG.user,
    password: MYSQL_CONFIG.password,
    database: MYSQL_CONFIG.database,
    waitForConnections: true,
    connectionLimit: MYSQL_CONFIG.connectionLimit,
    queueLimit: 0,
    multipleStatements: true,
    timezone: "Z",
    ssl: MYSQL_CONFIG.ssl ? {} : undefined,
  });
  await pool.query("SELECT 1");
  const schema = fs.readFileSync(path.join(ROOT, "mysql", "schema.sql"), "utf8").replace(/^\uFEFF/, "");
  await pool.query(schema);
  await ensureMysqlCompatibility();
}

async function ensureMysqlCompatibility(connection = pool) {
  const [constraints] = await connection.query(
    `SELECT CONSTRAINT_NAME
       FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE()
        AND TABLE_NAME = 'user_sessions'
        AND CONSTRAINT_NAME = 'fk_user_sessions_user'`
  );
  if (constraints.length === 0) {
    await connection.query(
      "ALTER TABLE user_sessions ADD CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"
    );
  }

  const [columns] = await connection.query(
    `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'email_codes'
        AND COLUMN_NAME = 'used'`
  );
  if (columns.length === 0) {
    await connection.query("ALTER TABLE email_codes ADD COLUMN used TINYINT NOT NULL DEFAULT 0 AFTER expires_at");
  }
}

async function queryAll(sql, params = [], connection = null) {
  if (DB_DRIVER === "mysql") {
    const [rows] = await (connection || pool).query(sql, params);
    return rows;
  }
  return db.prepare(sql).all(...params);
}

async function queryOne(sql, params = [], connection = null) {
  const rows = await queryAll(sql, params, connection);
  return rows[0] || undefined;
}

async function execute(sql, params = [], connection = null) {
  if (DB_DRIVER === "mysql") {
    const [result] = await (connection || pool).execute(sql, params);
    return result;
  }
  return db.prepare(sql).run(...params);
}

async function withTransaction(callback) {
  if (DB_DRIVER === "mysql") {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await callback(transactionQueries(connection));
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  const transaction = sqliteTransactionTail.then(async () => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await callback(transactionQueries());
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
  sqliteTransactionTail = transaction.catch(() => {});
  return transaction;
}

async function withReadSnapshot(callback) {
  if (DB_DRIVER !== "mysql") return withTransaction(callback);

  const connection = await pool.getConnection();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const result = await callback(transactionQueries(connection));
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function transactionQueries(connection) {
  return {
    all: (sql, params) => queryAll(sql, params, connection),
    get: (sql, params) => queryOne(sql, params, connection),
    run: (sql, params) => execute(sql, params, connection),
  };
}

async function closeDatabase() {
  if (pool) await pool.end();
  if (db) db.close();
}

function ensureSqliteSchema() {
  if (!columnExists("users", "flower_name")) db.prepare("ALTER TABLE users ADD COLUMN flower_name TEXT").run();
  if (!columnExists("users", "email")) db.prepare("ALTER TABLE users ADD COLUMN email TEXT").run();
  if (!columnExists("users", "role")) db.prepare("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'").run();
  if (!columnExists("users", "status")) db.prepare("ALTER TABLE users ADD COLUMN status INTEGER NOT NULL DEFAULT 1").run();
  if (!columnExists("users", "deleted_at")) db.prepare("ALTER TABLE users ADD COLUMN deleted_at TEXT").run();
  if (!columnExists("users", "last_login_at")) db.prepare("ALTER TABLE users ADD COLUMN last_login_at TEXT").run();
  if (!columnExists("users", "updated_at")) db.prepare("ALTER TABLE users ADD COLUMN updated_at TEXT").run();
  if (!columnExists("contracts", "user_id")) db.prepare(`ALTER TABLE contracts ADD COLUMN user_id TEXT NOT NULL DEFAULT '${DEFAULT_USER_ID}'`).run();
  if (!columnExists("contracts", "deleted_at")) db.prepare("ALTER TABLE contracts ADD COLUMN deleted_at TEXT").run();
  for (const column of ["username", "email", "purpose", "code", "expires_at", "used_at", "created_at"]) {
    if (!columnExists("email_codes", column)) db.prepare(`ALTER TABLE email_codes ADD COLUMN ${column} TEXT`).run();
  }
  if (!columnExists("email_codes", "used")) db.prepare("ALTER TABLE email_codes ADD COLUMN used INTEGER NOT NULL DEFAULT 0").run();
}

function columnExists(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((item) => item.name === column);
}

function databaseDescription() {
  return DB_DRIVER === "mysql" ? `MySQL ${MYSQL_CONFIG.host}:${MYSQL_CONFIG.port}/${MYSQL_CONFIG.database}` : DB_PATH;
}

module.exports = {
  closeDatabase,
  databaseDescription,
  execute,
  get db() { return db; },
  initializeDatabase,
  ensureMysqlCompatibility,
  isMysql: DB_DRIVER === "mysql",
  queryAll,
  queryOne,
  withReadSnapshot,
  withTransaction,
};
