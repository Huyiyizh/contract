const path = require("node:path");
const { loadEnv } = require("./env");

const ROOT = path.resolve(__dirname, "../..");
loadEnv(ROOT);

const DATA_DIR = path.join(ROOT, "data");
const DB_DRIVER = String(process.env.DB_DRIVER || "sqlite").trim().toLowerCase();
if (!new Set(["sqlite", "mysql"]).has(DB_DRIVER)) {
  throw new Error(`Unsupported DB_DRIVER: ${DB_DRIVER}`);
}
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "contract-manager.sqlite");
const MYSQL_CONFIG = {
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "contract_app",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "contract_manager",
  connectionLimit: Math.max(1, Number(process.env.DB_CONNECTION_LIMIT || 10)),
  ssl: String(process.env.DB_SSL || "false").toLowerCase() === "true",
};
const PORT = Number(process.env.API_PORT || process.env.PORT || 3001);
const BIND_HOST = process.env.API_BIND_HOST || process.env.BIND_HOST || "127.0.0.1";
const FRONTEND_BIND_HOST = process.env.FRONTEND_BIND_HOST || "0.0.0.0";
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || "http://127.0.0.1:5173";
const ALLOWED_ORIGINS = new Set([FRONTEND_ORIGIN, "http://localhost:5173", "http://127.0.0.1:5173"]);
const DEFAULT_USER_ID = "user_baisha";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "h454591259@163.com";
const DEFAULT_USERS = [
  {
    id: "user_admin",
    username: "admin",
    displayName: "admin",
    flowerName: "admin",
    email: ADMIN_EMAIL,
    password: process.env.ADMIN_INITIAL_PASSWORD || "",
    passwordEnv: "ADMIN_INITIAL_PASSWORD",
    role: "admin",
  },
  {
    id: DEFAULT_USER_ID,
    username: "baisha",
    displayName: "白沙",
    flowerName: "白沙",
    email: ADMIN_EMAIL,
    password: process.env.DEFAULT_USER_PASSWORD || "",
    passwordEnv: "DEFAULT_USER_PASSWORD",
    role: "member",
  },
];
const SMTP_CONFIG = {
  host: process.env.SMTP_HOST || "smtp.163.com",
  port: Number(process.env.SMTP_PORT || 465),
  secure: String(process.env.SMTP_SECURE || "true") === "true",
  user: process.env.SMTP_USER || ADMIN_EMAIL,
  pass: process.env.SMTP_PASS || "",
  from: process.env.SMTP_FROM || process.env.SMTP_USER || ADMIN_EMAIL,
};

module.exports = {
  ALLOWED_ORIGINS,
  ADMIN_EMAIL,
  BIND_HOST,
  DATA_DIR,
  DB_DRIVER,
  DB_PATH,
  DEFAULT_USERS,
  DEFAULT_USER_ID,
  FRONTEND_ORIGIN,
  FRONTEND_BIND_HOST,
  MYSQL_CONFIG,
  PORT,
  ROOT,
  SMTP_CONFIG,
};
