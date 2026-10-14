const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const mysql = require("mysql2/promise");
const { MYSQL_CONFIG, ROOT } = require("../backend/config/appConfig");

const MYSQL_DIR = path.join(ROOT, "mysql");
const DATA_DIR = path.join(MYSQL_DIR, "local-data");
const CONFIG_PATH = path.join(MYSQL_DIR, "local-my.ini");
const ADMIN_PATH = path.join(MYSQL_DIR, "local-admin.json");
const LOG_PATH = path.join(MYSQL_DIR, "local-mysql.log");
const PID_PATH = path.join(MYSQL_DIR, "local-mysql.pid");

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});

async function main() {
  const command = String(process.argv[2] || "status").toLowerCase();
  if (!new Set(["init", "start", "stop", "status"]).has(command)) {
    throw new Error("Usage: node scripts/local-mysql.js <init|start|stop|status>");
  }

  if (command === "init") return initialize();
  if (command === "start") return start();
  if (command === "stop") return stop();
  return status();
}

async function initialize() {
  validateLocalConfig();
  fs.mkdirSync(MYSQL_DIR, { recursive: true });
  writeConfig();

  const initialized = fs.existsSync(path.join(DATA_DIR, "mysql"));
  if (!initialized) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const mysqld = findMysqld();
    const result = spawnSync(mysqld, [`--defaults-file=${CONFIG_PATH}`, "--initialize-insecure", "--console"], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (result.status !== 0) {
      throw new Error(`MySQL initialization failed: ${(result.stderr || result.stdout || "unknown error").trim()}`);
    }
  }

  await start();
  await provision(initialized);
  console.log(`Local MySQL initialized at ${MYSQL_CONFIG.host}:${MYSQL_CONFIG.port}/${MYSQL_CONFIG.database}`);
}

async function start() {
  validateLocalConfig();
  if (await isPortOpen()) {
    console.log(`Local MySQL is already running on port ${MYSQL_CONFIG.port}`);
    return;
  }
  if (!fs.existsSync(path.join(DATA_DIR, "mysql"))) {
    throw new Error("Local MySQL data directory is not initialized. Run npm run mysql:local:init first.");
  }

  writeConfig();
  const output = fs.openSync(LOG_PATH, "a");
  const child = spawn(findMysqld(), [`--defaults-file=${CONFIG_PATH}`], {
    detached: true,
    windowsHide: true,
    stdio: ["ignore", output, output],
  });
  child.unref();
  fs.closeSync(output);

  await waitForPort(true, 30000);
  console.log(`Local MySQL started on port ${MYSQL_CONFIG.port}`);
}

async function stop() {
  if (!(await isPortOpen())) {
    console.log(`Local MySQL is not running on port ${MYSQL_CONFIG.port}`);
    return;
  }
  if (!fs.existsSync(ADMIN_PATH)) {
    throw new Error(`Missing ${path.relative(ROOT, ADMIN_PATH)}; cannot authenticate for shutdown.`);
  }

  const admin = JSON.parse(fs.readFileSync(ADMIN_PATH, "utf8"));
  const connection = await mysql.createConnection({
    host: MYSQL_CONFIG.host,
    port: MYSQL_CONFIG.port,
    user: "root",
    password: admin.password,
    connectTimeout: 5000,
  });
  try {
    await connection.query("SHUTDOWN").catch((error) => {
      if (error.code !== "PROTOCOL_CONNECTION_LOST") throw error;
    });
  } finally {
    await connection.end().catch(() => {});
  }
  await waitForPort(false, 15000);
  console.log(`Local MySQL stopped on port ${MYSQL_CONFIG.port}`);
}

async function status() {
  if (!(await isPortOpen())) {
    console.log(`Local MySQL is stopped on port ${MYSQL_CONFIG.port}`);
    return;
  }
  try {
    const connection = await mysql.createConnection({ ...MYSQL_CONFIG, connectTimeout: 3000 });
    const [[row]] = await connection.query("SELECT VERSION() AS version, DATABASE() AS databaseName");
    await connection.end();
    console.log(`Local MySQL is running: ${row.version}, database ${row.databaseName}`);
  } catch (error) {
    console.log(`Port ${MYSQL_CONFIG.port} is open, but the configured application account cannot connect: ${error.code || error.message}`);
    process.exitCode = 1;
  }
}

async function provision(alreadyInitialized) {
  const savedAdmin = fs.existsSync(ADMIN_PATH) ? JSON.parse(fs.readFileSync(ADMIN_PATH, "utf8")) : null;
  const currentRootPassword = savedAdmin?.password || "";
  let connection;
  try {
    connection = await mysql.createConnection({
      host: MYSQL_CONFIG.host,
      port: MYSQL_CONFIG.port,
      user: "root",
      password: currentRootPassword,
      connectTimeout: 5000,
    });
  } catch (error) {
    if (alreadyInitialized && !savedAdmin) {
      throw new Error("The local data directory exists but its root credential file is missing. Use a new local-data directory or restore local-admin.json.");
    }
    throw error;
  }

  const rootPassword = savedAdmin?.password || crypto.randomBytes(32).toString("base64url");
  const databaseName = quoteIdentifier(MYSQL_CONFIG.database);
  const account = `${connection.escape(MYSQL_CONFIG.user)}@${connection.escape("localhost")}`;
  const loopbackAccount = `${connection.escape(MYSQL_CONFIG.user)}@${connection.escape("127.0.0.1")}`;
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${databaseName} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    for (const userAccount of [account, loopbackAccount]) {
      await connection.query(`CREATE USER IF NOT EXISTS ${userAccount} IDENTIFIED BY ${connection.escape(MYSQL_CONFIG.password)}`);
      await connection.query(`ALTER USER ${userAccount} IDENTIFIED BY ${connection.escape(MYSQL_CONFIG.password)}`);
      await connection.query(`GRANT ALL PRIVILEGES ON ${databaseName}.* TO ${userAccount}`);
    }
    if (!savedAdmin) {
      await connection.query(`ALTER USER 'root'@'localhost' IDENTIFIED BY ${connection.escape(rootPassword)}`);
      fs.writeFileSync(ADMIN_PATH, `${JSON.stringify({ password: rootPassword }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    }
  } finally {
    await connection.end();
  }
}

function validateLocalConfig() {
  if (MYSQL_CONFIG.host !== "127.0.0.1") {
    throw new Error("The local MySQL helper only operates on localhost.");
  }
  if (MYSQL_CONFIG.port !== 3388) {
    throw new Error("The local MySQL helper requires DB_PORT=3388 to avoid touching an existing MySQL service.");
  }
  if (MYSQL_CONFIG.user === "root") {
    throw new Error("The application must use a dedicated MySQL account, not root.");
  }
  if (!Number.isInteger(MYSQL_CONFIG.port) || MYSQL_CONFIG.port < 1024 || MYSQL_CONFIG.port > 65535) {
    throw new Error(`Invalid local MySQL port: ${MYSQL_CONFIG.port}`);
  }
  if (!/^[A-Za-z0-9_]+$/.test(MYSQL_CONFIG.database)) throw new Error("DB_NAME may contain only letters, numbers, and underscores.");
  if (!/^[A-Za-z0-9_]+$/.test(MYSQL_CONFIG.user)) throw new Error("DB_USER may contain only letters, numbers, and underscores.");
  if (!MYSQL_CONFIG.password) throw new Error("DB_PASSWORD must not be empty.");
}

function writeConfig() {
  const mysqld = findMysqld();
  const basedir = path.dirname(path.dirname(mysqld));
  const content = [
    "[mysqld]",
    `basedir=${iniPath(basedir)}`,
    `datadir=${iniPath(DATA_DIR)}`,
    `port=${MYSQL_CONFIG.port}`,
    `bind-address=${MYSQL_CONFIG.host}`,
    "mysqlx=0",
    "character-set-server=utf8mb4",
    "collation-server=utf8mb4_unicode_ci",
    `pid-file=${iniPath(PID_PATH)}`,
    `log-error=${iniPath(LOG_PATH)}`,
    "",
  ].join("\n");
  fs.writeFileSync(CONFIG_PATH, content, "utf8");
}

function findMysqld() {
  const configured = process.env.MYSQLD_PATH;
  const candidates = [
    configured,
    "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe",
    "C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqld.exe",
  ].filter(Boolean);
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;

  const result = spawnSync("where.exe", ["mysqld"], { encoding: "utf8", windowsHide: true });
  const found = String(result.stdout || "").split(/\r?\n/).find(Boolean);
  if (found && fs.existsSync(found)) return found;
  throw new Error("mysqld.exe was not found. Install MySQL 8 or set MYSQLD_PATH.");
}

function quoteIdentifier(value) {
  return `\`${String(value).replace(/`/g, "``")}\``;
}

function iniPath(value) {
  return String(value).replace(/\\/g, "/");
}

function isPortOpen() {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: MYSQL_CONFIG.host, port: MYSQL_CONFIG.port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

async function waitForPort(expectedOpen, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await isPortOpen()) === expectedOpen) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for MySQL port ${MYSQL_CONFIG.port} to ${expectedOpen ? "open" : "close"}. Check ${path.relative(ROOT, LOG_PATH)}.`);
}
