const emailCodeMapper = require("../mapper/emailCodeMapper");
const userMapper = require("../mapper/userMapper");
const { cryptoId } = require("../utils/cryptoUtil");
const { sendEmail } = require("./mailService");
const { randomInt } = require("node:crypto");
const { checkRateLimit, hashRateLimitKey } = require("../utils/rateLimiter");

const PURPOSES = new Set(["register", "reset", "admin-reset", "profile-email"]);
const STANDARD_SEND_PURPOSES = new Set(["register", "reset", "admin-reset"]);

function cleanEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function cleanUsername(value) {
  return String(value || "").trim();
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function sendCode(raw, context = {}) {
  const username = cleanUsername(raw.username);
  const email = cleanEmail(raw.email);
  const purpose = String(raw.purpose || "register").trim();

  const validation = validateBase(username, email, purpose);
  if (validation || !STANDARD_SEND_PURPOSES.has(purpose)) {
    return { status: 400, body: { error: validation || "Invalid purpose" } };
  }
  const limited = rateLimitEmail(context.ip, username, email, purpose);
  if (limited) return limited;

  const user = await userMapper.findByUsername(username, purpose === "register");
  if (purpose === "register" && user) {
    return { status: 409, body: { error: "Username already exists" } };
  }
  if (purpose !== "register") {
    if (!user) return { status: 404, body: { error: "User not found" } };
    if (cleanEmail(user.email) !== email) return { status: 400, body: { error: "Email does not match user" } };
  }

  return issueCode({ username, email, purpose });
}

async function sendEmailChangeCode(raw, context = {}) {
  const username = cleanUsername(raw.username);
  const email = cleanEmail(raw.email);
  const purpose = "profile-email";
  const validation = validateBase(username, email, purpose);
  if (validation) return { status: 400, body: { error: validation } };
  const limited = rateLimitEmail(context.ip, username, email, purpose);
  if (limited) return limited;
  if (!(await userMapper.findByUsername(username))) {
    return { status: 404, body: { error: "User not found" } };
  }
  return issueCode({ username, email, purpose });
}

async function issueCode({ username, email, purpose }) {
  await emailCodeMapper.deleteExpired();
  const code = String(randomInt(100000, 1_000_000));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await emailCodeMapper.insertCode({ id: cryptoId(), username, email, purpose, code, expiresAt });
  await sendEmail({
    to: email,
    subject: "合同回款管理系统验证码",
    text: `您的验证码是：${code}\n\n验证码 10 分钟内有效。`,
  });

  return { status: 200, body: { ok: true } };
}

async function verifyCode(raw, expectedPurpose) {
  const username = cleanUsername(raw.username);
  const email = cleanEmail(raw.email);
  const code = String(raw.code || "").trim();
  const purpose = String(expectedPurpose || raw.purpose || "").trim();

  if (validateBase(username, email, purpose) || !/^\d{6}$/.test(code)) return false;

  const attemptLimit = checkRateLimit(
    `code-verify:${purpose}:${hashRateLimitKey(`${username.toLowerCase()}:${email}`)}`,
    20,
    10 * 60 * 1000
  );
  if (!attemptLimit.allowed) return false;

  return emailCodeMapper.consumeCode(username, email, purpose, code);
}

function rateLimitEmail(ip, username, email, purpose) {
  const ipLimit = checkRateLimit(`email-ip:${hashRateLimitKey(ip || "unknown")}`, 10, 10 * 60 * 1000);
  const identityLimit = checkRateLimit(
    `email-identity:${purpose}:${hashRateLimitKey(`${username.toLowerCase()}:${email}`)}`,
    3,
    10 * 60 * 1000
  );
  const limited = ipLimit.allowed ? identityLimit : ipLimit;
  if (limited.allowed) return null;
  return {
    status: 429,
    body: { error: "Too many verification code requests", retryAfterSeconds: limited.retryAfterSeconds },
  };
}

function validateBase(username, email, purpose) {
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) return "Invalid username";
  if (!isEmail(email)) return "Invalid email";
  if (!PURPOSES.has(purpose)) return "Invalid purpose";
  return "";
}

module.exports = { cleanEmail, sendCode, sendEmailChangeCode, verifyCode };
