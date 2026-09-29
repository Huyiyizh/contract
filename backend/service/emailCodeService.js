const emailCodeMapper = require("../mapper/emailCodeMapper");
const userMapper = require("../mapper/userMapper");
const { cryptoId } = require("../utils/cryptoUtil");
const { sendEmail } = require("./mailService");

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

async function sendCode(raw) {
  const username = cleanUsername(raw.username);
  const email = cleanEmail(raw.email);
  const purpose = String(raw.purpose || "register").trim();

  const validation = validateBase(username, email, purpose);
  if (validation || !STANDARD_SEND_PURPOSES.has(purpose)) {
    return { status: 400, body: { error: validation || "Invalid purpose" } };
  }

  const user = await userMapper.findByUsername(username);
  if (purpose === "register" && user) {
    return { status: 409, body: { error: "Username already exists" } };
  }
  if (purpose !== "register") {
    if (!user) return { status: 404, body: { error: "User not found" } };
    if (cleanEmail(user.email) !== email) return { status: 400, body: { error: "Email does not match user" } };
  }

  return issueCode({ username, email, purpose });
}

async function sendEmailChangeCode(raw) {
  const username = cleanUsername(raw.username);
  const email = cleanEmail(raw.email);
  const purpose = "profile-email";
  const validation = validateBase(username, email, purpose);
  if (validation) return { status: 400, body: { error: validation } };
  if (!(await userMapper.findByUsername(username))) {
    return { status: 404, body: { error: "User not found" } };
  }
  return issueCode({ username, email, purpose });
}

async function issueCode({ username, email, purpose }) {
  await emailCodeMapper.deleteExpired();
  const code = String(Math.floor(100000 + Math.random() * 900000));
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

  const record = await emailCodeMapper.findActiveCode(username, email, purpose, code);
  if (!record || new Date(record.expiresAt).getTime() < Date.now()) return false;

  await emailCodeMapper.markUsed(record.id);
  return true;
}

function validateBase(username, email, purpose) {
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) return "Invalid username";
  if (!isEmail(email)) return "Invalid email";
  if (!PURPOSES.has(purpose)) return "Invalid purpose";
  return "";
}

module.exports = { cleanEmail, sendCode, sendEmailChangeCode, verifyCode };