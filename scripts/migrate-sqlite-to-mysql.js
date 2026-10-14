const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { DB_PATH } = require("../backend/config/appConfig");
const { applySchema, connectMySql } = require("./apply-mysql-schema");
const { ensureMysqlCompatibility } = require("../backend/config/database");

const TABLE_SPECS = [
  spec("users", [
    ["id", "text"], ["username", "text"], ["display_name", "text"],
    ["password_salt", "text"], ["password_hash", "text"], ["created_at", "datetime"],
    ["email", "text"], ["flower_name", "text"], ["department_id", "text"],
    ["team_id", "text"], ["position_id", "text"], ["role", "text"],
    ["status", "integer"], ["deleted_at", "datetime"], ["last_login_at", "datetime"],
    ["updated_at", "datetime"],
  ]),
  spec("departments", [
    ["id", "text"], ["name", "text"], ["sort_order", "integer"],
  ]),
  spec("positions", [
    ["id", "text"], ["name", "text"], ["role", "text"], ["sort_order", "integer"],
  ]),
  spec("teams", [
    ["id", "text"], ["department_id", "text"], ["name", "text"],
    ["leader_profile_id", "text"], ["sort_order", "integer"],
  ]),
  spec("staff_profiles", [
    ["id", "text"], ["username", "text"], ["email", "text"], ["flower_name", "text"],
    ["department_id", "text"], ["team_id", "text"], ["position_id", "text"],
    ["registered_user_id", "text"], ["created_at", "datetime"],
  ]),
  spec("contracts", [
    ["id", "text"], ["no", "text"], ["company", "text"], ["project", "text"],
    ["signed_date", "date"], ["amount", "decimal"], ["pay_by_ratio", "integer"],
    ["total_installments", "integer"], ["user_id", "text"], ["deleted_at", "datetime"],
  ]),
  spec("payments", [
    ["id", "text"], ["contract_id", "text"], ["installment_no", "integer"],
    ["type", "text"], ["ratio", "text"], ["amount", "decimal"], ["paid", "integer"],
    ["due_date", "date"], ["paid_date", "date"], ["collection_recorded", "integer"],
    ["note", "text"],
  ]),
  spec("email_codes", [
    ["id", "text"], ["username", "text"], ["email", "text"], ["purpose", "text"],
    ["code", "text"], ["expires_at", "datetime"], ["used", "integer"],
    ["created_at", "datetime"], ["used_at", "datetime"],
  ]),
  spec("sessions", [
    ["token", "text"], ["user_id", "text"], ["username", "text"],
    ["display_name", "text"], ["created_at", "datetime"],
  ]),
  spec("user_sessions", [
    ["id", "integer"], ["user_id", "text"], ["token_hash", "text"],
    ["expires_at", "datetime"], ["revoked_at", "datetime"], ["created_at", "datetime"],
  ]),
  spec("user_state_revisions", [
    ["user_id", "text"], ["revision", "integer"], ["updated_at", "datetime"],
  ], true),
  spec("payment_collections", [
    ["id", "text"], ["payment_id", "text"], ["contract_id", "text"],
    ["amount", "decimal"], ["received_date", "date"], ["note", "text"],
    ["created_at", "datetime"],
  ], true),
];

const TARGET_CLEAR_ORDER = [
  "audit_logs",
  "payment_collections",
  "user_state_revisions",
  "user_sessions",
  "sessions",
  "email_codes",
  "payments",
  "contracts",
  "staff_profiles",
  "teams",
  "positions",
  "departments",
  "users",
];

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
}

async function main() {
  const sourcePath = path.resolve(process.env.SOURCE_DB_PATH || DB_PATH);
  const force = process.argv.includes("--force");
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  const pool = await connectMySql();
  const target = await pool.getConnection();

  try {
    verifySourceShape(source);
    await applySchema(target);
    await ensureMysqlCompatibility(target);

    const existingRows = await countTargetBusinessRows(target);
    if (existingRows > 0 && !force) {
      throw new Error(`Target MySQL already contains ${existingRows} contract/payment rows. Back it up, then use --force only if replacement is intended.`);
    }
    await target.query("START TRANSACTION");
    try {
      if (force) await clearTarget(target);
      for (const table of TABLE_SPECS) {
        if (!sourceTableExists(source, table.name)) continue;
        await migrateTable(source, target, table);
      }
      await verifyMigratedData(source, target);
      await target.query("COMMIT");
    } catch (error) {
      await target.query("ROLLBACK");
      throw error;
    }

    await printSummary(source, target, sourcePath);
  } finally {
    source.close();
    target.release();
    await pool.end();
  }
}

function spec(name, columns, optional = false) {
  return { name, columns: columns.map(([column, type]) => ({ name: column, type })), optional };
}

function verifySourceShape(source) {
  const sourceTables = source
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
  const knownTables = new Set(TABLE_SPECS.map((table) => table.name));
  const unknownTables = sourceTables.filter((name) => !knownTables.has(name));
  if (unknownTables.length) {
    throw new Error(`SQLite contains unmapped tables: ${unknownTables.join(", ")}. Migration stopped to avoid dropping real data.`);
  }

  for (const table of TABLE_SPECS) {
    if (!sourceTableExists(source, table.name)) {
      if (!table.optional) throw new Error(`Required SQLite table is missing: ${table.name}`);
      continue;
    }
    const actual = source.prepare(`PRAGMA table_info(${quoteSqliteIdentifier(table.name)})`).all().map((row) => row.name);
    const expected = table.columns.map((column) => column.name);
    const missing = expected.filter((name) => !actual.includes(name));
    const extra = actual.filter((name) => !expected.includes(name));
    if (missing.length || extra.length) {
      throw new Error(
        `SQLite table ${table.name} does not match the mapped fields.` +
        `${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}` +
        `${extra.length ? ` Unmapped: ${extra.join(", ")}.` : ""}`
      );
    }
  }
}

async function migrateTable(source, target, table) {
  const names = table.columns.map((column) => column.name);
  const sourceColumns = names.map(quoteSqliteIdentifier).join(", ");
  const targetColumns = names.map(quoteMysqlIdentifier).join(", ");
  const placeholders = names.map(() => "?").join(", ");
  const rows = source.prepare(`SELECT ${sourceColumns} FROM ${quoteSqliteIdentifier(table.name)}`).all();
  const insertSql = `INSERT INTO ${quoteMysqlIdentifier(table.name)} (${targetColumns}) VALUES (${placeholders})`;

  for (const row of rows) {
    const values = table.columns.map((column) => convertValue(row[column.name], column.type, table.name, column.name));
    await target.execute(insertSql, values);
  }
}

async function clearTarget(target) {
  await target.query("SET FOREIGN_KEY_CHECKS = 0");
  try {
    for (const name of TARGET_CLEAR_ORDER) await target.query(`DELETE FROM ${quoteMysqlIdentifier(name)}`);
  } finally {
    await target.query("SET FOREIGN_KEY_CHECKS = 1");
  }
}

async function countTargetBusinessRows(target) {
  const [[contracts]] = await target.query("SELECT COUNT(*) AS count FROM contracts");
  const [[payments]] = await target.query("SELECT COUNT(*) AS count FROM payments");
  return Number(contracts.count) + Number(payments.count);
}

async function verifyMigratedData(source, target) {
  for (const table of TABLE_SPECS) {
    if (!sourceTableExists(source, table.name)) continue;
    const sourceCount = Number(source.prepare(`SELECT COUNT(*) AS count FROM ${quoteSqliteIdentifier(table.name)}`).get().count);
    const [[targetRow]] = await target.query(`SELECT COUNT(*) AS count FROM ${quoteMysqlIdentifier(table.name)}`);
    const targetCount = Number(targetRow.count);
    if (sourceCount !== targetCount) {
      throw new Error(`Row count mismatch for ${table.name}: SQLite=${sourceCount}, MySQL=${targetCount}`);
    }
  }

  for (const tableName of ["contracts", "payments"]) {
    const sourceRows = source.prepare(`SELECT amount FROM ${quoteSqliteIdentifier(tableName)}`).all();
    const sourceCents = sourceRows.reduce((total, row) => total + toCents(row.amount), 0);
    const [[targetRow]] = await target.query(`SELECT COALESCE(SUM(amount), 0) AS total FROM ${quoteMysqlIdentifier(tableName)}`);
    const targetCents = toCents(targetRow.total);
    if (sourceCents !== targetCents) {
      throw new Error(`Amount mismatch for ${tableName}: SQLite=${sourceCents} cents, MySQL=${targetCents} cents`);
    }
  }
}

async function printSummary(source, target, sourcePath) {
  const summary = { source: sourcePath, tables: {}, amounts: {} };
  for (const table of TABLE_SPECS) {
    if (!sourceTableExists(source, table.name)) continue;
    const sourceCount = Number(source.prepare(`SELECT COUNT(*) AS count FROM ${quoteSqliteIdentifier(table.name)}`).get().count);
    const [[targetRow]] = await target.query(`SELECT COUNT(*) AS count FROM ${quoteMysqlIdentifier(table.name)}`);
    summary.tables[table.name] = { sqlite: sourceCount, mysql: Number(targetRow.count) };
  }
  for (const tableName of ["contracts", "payments"]) {
    const sourceRows = source.prepare(`SELECT amount FROM ${quoteSqliteIdentifier(tableName)}`).all();
    const [[targetRow]] = await target.query(`SELECT COALESCE(SUM(amount), 0) AS total FROM ${quoteMysqlIdentifier(tableName)}`);
    summary.amounts[tableName] = {
      sqlite: (sourceRows.reduce((total, row) => total + toCents(row.amount), 0) / 100).toFixed(2),
      mysql: (toCents(targetRow.total) / 100).toFixed(2),
    };
  }
  console.log(JSON.stringify(summary, null, 2));
}

function sourceTableExists(source, name) {
  return Boolean(source.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function convertValue(value, type, table, column) {
  if (value === null || value === undefined || value === "") {
    return value === "" && type === "text" ? "" : null;
  }
  if (type === "text") return String(value);
  if (type === "integer") {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw invalidValue(table, column, value);
    return number;
  }
  if (type === "decimal") return (toCents(value) / 100).toFixed(2);
  if (type === "date") return toMysqlDate(value, table, column);
  if (type === "datetime") return toMysqlDateTime(value, table, column);
  throw new Error(`Unsupported value type: ${type}`);
}

function toMysqlDate(value, table, column) {
  const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) throw invalidValue(table, column, value);
  return match[1];
}

function toMysqlDateTime(value, table, column) {
  if (typeof value === "number" || /^\d{10,13}$/.test(String(value))) {
    const number = Number(value);
    const date = new Date(number > 1e12 ? number : number * 1000);
    if (Number.isNaN(date.getTime())) throw invalidValue(table, column, value);
    return formatUtcDateTime(date);
  }

  const text = String(value).trim();
  const local = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?$/);
  if (local) return `${local[1]} ${local[2]}.${String(local[3] || "0").padEnd(3, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text} 00:00:00.000`;

  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw invalidValue(table, column, value);
  return formatUtcDateTime(date);
}

function formatUtcDateTime(date) {
  return date.toISOString().slice(0, 23).replace("T", " ");
}

function toCents(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) throw new Error(`Invalid monetary value: ${value}`);
  return Math.round((number + Number.EPSILON) * 100);
}

function invalidValue(table, column, value) {
  return new Error(`Invalid ${table}.${column} value: ${JSON.stringify(value)}`);
}

function quoteMysqlIdentifier(value) {
  return `\`${String(value).replace(/`/g, "``")}\``;
}

function quoteSqliteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

module.exports = { main };
