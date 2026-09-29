const { DEFAULT_USERS } = require("../config/appConfig");
const database = require("../config/database");
const sessionMapper = require("../mapper/sessionMapper");
const userMapper = require("../mapper/userMapper");
const { cryptoId, hashPassword, randomHex } = require("../utils/cryptoUtil");
const emailCodeService = require("./emailCodeService");
const permissionService = require("./permissionService");

const sessions = new Map();

async function initDefaultUsers() {
  for (const user of DEFAULT_USERS) {
    const existing = await userMapper.findByUsername(user.username);
    if (existing) continue;
    const passwordSalt = randomHex(16);
    await userMapper.insertUser({ id: user.id, username: user.username, displayName: user.displayName, flowerName: user.flowerName, email: user.email, role: user.role, passwordSalt, passwordHash: hashPassword(user.password, passwordSalt) });
  }
}

async function login(credentials) {
  const username = String(credentials.username || "").trim();
  const password = String(credentials.password || "");
  const user = await userMapper.findByUsername(username);
  if (!user || hashPassword(password, user.passwordSalt) !== user.passwordHash) return { status: 401, body: { error: "Invalid username or password" } };
  await userMapper.touchLastLogin(user.id);
  return createLoginResult(publicUser(user));
}

async function registerUser(raw) {
  const username = String(raw.username || "").trim();
  const flowerName = String(raw.flowerName || "").trim();
  const email = emailCodeService.cleanEmail(raw.email);
  const displayName = flowerName || username;
  const password = String(raw.password || "");
  const validation = validateCredentials(username, password);
  if (validation) return { status: 400, body: { error: validation } };
  if (!flowerName) return { status: 400, body: { error: "Flower name is required" } };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 400, body: { error: "Email is invalid" } };
  if (!(await emailCodeService.verifyCode({ username, email, code: raw.code }, "register"))) return { status: 400, body: { error: "Invalid email code" } };
  if (await userMapper.findByUsername(username)) return { status: 409, body: { error: "Username already exists" } };
  const passwordSalt = randomHex(16);
  const user = { id: cryptoId(), username, displayName, flowerName, email };
  await userMapper.insertUser({ ...user, passwordSalt, passwordHash: hashPassword(password, passwordSalt) });
  return createLoginResult(user);
}

async function resetPassword(raw) {
  const username = String(raw.username || "").trim();
  const email = emailCodeService.cleanEmail(raw.email);
  const password = String(raw.password || "");
  const validation = validateCredentials(username, password);
  const user = await userMapper.findByUsername(username);
  if (validation) return { status: 400, body: { error: validation } };
  if (!user) return { status: 404, body: { error: "User not found" } };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 400, body: { error: "Email is invalid" } };
  if (emailCodeService.cleanEmail(user.email) !== email) return { status: 400, body: { error: "Email does not match user" } };
  if (!(await emailCodeService.verifyCode({ username, email, code: raw.code }, "reset"))) return { status: 400, body: { error: "Invalid email code" } };
  const passwordSalt = randomHex(16);
  await userMapper.updatePassword(username, passwordSalt, hashPassword(password, passwordSalt));
  await clearSessionsForUsername(username);
  return { status: 200, body: { ok: true } };
}

async function requireAuth(req) {
  const token = bearerToken(req);
  if (!token) return null;
  if (database.isMysql || !sessions.has(token)) {
    const user = await sessionMapper.findUser(token);
    if (user) return userWithPermissions(user);
  }
  return sessions.get(token) || null;
}

async function logout(req) {
  const token = bearerToken(req);
  if (!token) return;
  sessions.delete(token);
  await sessionMapper.revoke(token);
}

function bearerToken(req) {
  const value = req.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

function publicUser(user) {
  return userWithPermissions(user);
}

function userWithPermissions(user) {
  const permissions = permissionService.getPermissions(user);
  return { id: user.id, username: user.username, displayName: user.displayName, flowerName: user.flowerName || "", email: user.email || "", isAdmin: permissions.manageUsers, permissions };
}

async function createLoginResult(user) {
  const token = randomHex(32);
  if (database.isMysql) await sessionMapper.create(token, user.id);
  else {
    await sessionMapper.create(token, user.id);
    sessions.set(token, user);
  }
  return { status: 200, body: { ok: true, token, user } };
}

function validateCredentials(username, password) {
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) return "Username must be 3-32 letters, numbers, or underscores";
  if (password.length < 6 || password.length > 64) return "Password must be 6-64 characters";
  return "";
}

async function clearSessionsForUsername(username) {
  const user = await userMapper.findByUsername(username);
  if (user) await sessionMapper.revokeByUserId(user.id);
  for (const [token, sessionUser] of sessions) if (sessionUser.username === username) sessions.delete(token);
}

module.exports = { clearSessionsForUsername, initDefaultUsers, login, logout, registerUser, requireAuth, resetPassword };
