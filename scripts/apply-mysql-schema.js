const fs = require("node:fs");
const mysql = require("mysql2/promise");
const path = require("node:path");
const { MYSQL_CONFIG, ROOT } = require("../backend/config/appConfig");
const { ensureMysqlCompatibility } = require("../backend/config/database");

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
}

async function main() {
  const pool = await connectMySql();
  try {
    await applySchema(pool);
    await ensureMysqlCompatibility(pool);
    console.log(`MySQL schema applied: ${MYSQL_CONFIG.database}`);
  } finally {
    await pool.end();
  }
}

async function connectMySql() {
  try {
    const pool = mysql.createPool({ ...MYSQL_CONFIG, multipleStatements: true, waitForConnections: true, connectionLimit: 2 });
    await pool.query("SELECT 1");
    return pool;
  } catch (error) {
    if (error.code !== "ER_BAD_DB_ERROR" || String(process.env.DB_CREATE_DATABASE).toLowerCase() !== "true") throw error;
    const admin = await mysql.createConnection({ host: MYSQL_CONFIG.host, port: MYSQL_CONFIG.port, user: MYSQL_CONFIG.user, password: MYSQL_CONFIG.password, ssl: MYSQL_CONFIG.ssl ? {} : undefined });
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${escapeIdentifier(MYSQL_CONFIG.database)}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.end();
    const pool = mysql.createPool({ ...MYSQL_CONFIG, multipleStatements: true, waitForConnections: true, connectionLimit: 2 });
    await pool.query("SELECT 1");
    return pool;
  }
}

async function applySchema(pool) {
  const schema = fs.readFileSync(path.join(ROOT, "mysql", "schema.sql"), "utf8").replace(/^\uFEFF/, "");
  await pool.query(schema);
}

function escapeIdentifier(value) {
  return String(value).replace(/`/g, "``");
}

module.exports = { applySchema, connectMySql };
