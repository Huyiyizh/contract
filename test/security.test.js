const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const test = require("node:test");

process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = ":memory:";

const database = require("../backend/config/database");
const contractMapper = require("../backend/mapper/contractMapper");
const emailCodeMapper = require("../backend/mapper/emailCodeMapper");
const sessionMapper = require("../backend/mapper/sessionMapper");
const authService = require("../backend/service/authService");
const { getClientIp, readJson } = require("../backend/utils/http");
const { hashPassword, randomHex, verifyPassword } = require("../backend/utils/cryptoUtil");
const { checkRateLimit } = require("../backend/utils/rateLimiter");

test.after(async () => {
  await database.closeDatabase();
});

test("password hashes use scrypt and verify legacy hashes", () => {
  const salt = randomHex(16);
  const password = "StrongPassword_123";
  const modern = hashPassword(password, salt);
  assert.match(modern, /^scrypt\$/);
  assert.deepEqual(verifyPassword(password, salt, modern), { valid: true, needsUpgrade: false });

  const legacy = crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
  assert.deepEqual(verifyPassword(password, salt, legacy), { valid: true, needsUpgrade: true });
  assert.equal(verifyPassword("wrong", salt, legacy).valid, false);
});

test("rate limiter rejects requests after the configured limit", () => {
  const key = `test-${randomHex(8)}`;
  assert.equal(checkRateLimit(key, 2, 60_000).allowed, true);
  assert.equal(checkRateLimit(key, 2, 60_000).allowed, true);
  assert.equal(checkRateLimit(key, 2, 60_000).allowed, false);
});

test("state writes reject cross-user payments and invalid money", async () => {
  await database.execute(
    "INSERT INTO users (id, username, display_name, password_salt, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?, 1)",
    ["u1", "user_one", "User One", "salt", "hash", "member"]
  );
  await database.execute(
    "INSERT INTO users (id, username, display_name, password_salt, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?, 1)",
    ["u2", "user_two", "User Two", "salt", "hash", "member"]
  );
  await database.execute(
    "INSERT INTO contracts (id, user_id, no, company, project, amount, total_installments) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ["c2", "u2", "C-2", "Company", "Project", 100, 1]
  );

  await assert.rejects(
    contractMapper.writeState(
      {
        revision: 0,
        contracts: [{ id: "c2", no: "C-2", company: "Company", project: "Project", amount: 100, totalInstallments: 1 }],
        payments: [{ id: "p-cross", contractId: "c2", installmentNo: 1, amount: 100 }],
      },
      "u1"
    ),
    /contracts do not belong to the current user/
  );
  await assert.rejects(
    contractMapper.writeState(
      { revision: 0, contracts: [{ id: "c1", no: "C-1", company: "Company", project: "Project", amount: -1, totalInstallments: 1 }], payments: [] },
      "u1"
    ),
    /Contract amount is invalid/
  );
});

test("verification codes are consumed atomically", async () => {
  const codeId = `code_${randomHex(8)}`;
  const email = "user-one@example.com";
  await emailCodeMapper.insertCode({
    id: codeId,
    username: "user_one",
    email,
    purpose: "reset",
    code: "123456",
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  const results = await Promise.all([
    emailCodeMapper.consumeCode("user_one", email, "reset", "123456"),
    emailCodeMapper.consumeCode("user_one", email, "reset", "123456"),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
});

test("session expiry and revocation are enforced", async () => {
  const token = `token_${randomHex(16)}`;
  await sessionMapper.create(token, "u1", 10 * 60 * 1000);
  assert.equal(Boolean(await sessionMapper.findUser(token)), true);
  await sessionMapper.revoke(token);
  assert.equal(await sessionMapper.findUser(token), undefined);
});

test("requireAuth rejects revoked and expired sessions in sqlite mode", async () => {
  const username = "auth_probe";
  const salt = randomHex(16);
  await database.execute(
    "INSERT INTO users (id, username, display_name, password_salt, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?, 1)",
    ["u_auth", username, "Auth Probe", salt, hashPassword("StrongPass_123", salt), "member"]
  );
  const login = await authService.login({ username, password: "StrongPass_123" });
  assert.equal(login.status, 200);
  const req = { headers: { authorization: `Bearer ${login.body.token}` } };
  assert.ok(await authService.requireAuth(req));
  await sessionMapper.revoke(login.body.token);
  assert.equal(await authService.requireAuth(req), null);

  const expiredToken = `expired_${randomHex(16)}`;
  await sessionMapper.create(expiredToken, "u_auth", 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    await authService.requireAuth({ headers: { authorization: `Bearer ${expiredToken}` } }),
    null
  );
});

test("state writes accept exact two-decimal money amounts", async () => {
  const salt = randomHex(16);
  await database.execute(
    "INSERT INTO users (id, username, display_name, password_salt, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?, 1)",
    ["u_money", "money_user", "Money User", salt, hashPassword("StrongPass_123", salt), "member"]
  );
  const build = (amount) => ({
    revision: 0,
    contracts: [{ id: "c_money", no: "M-1", company: "Company", project: "Project", signedDate: "2026-01-01", amount, totalInstallments: 1 }],
    payments: [],
  });
  const result = await contractMapper.writeState(build(19.99), "u_money");
  assert.equal(result.conflict, undefined);
  assert.equal(Number.isSafeInteger(result.revision), true);
  const state = await contractMapper.readState("u_money");
  assert.equal(state.contracts[0].amount, 19.99);
  await assert.rejects(contractMapper.writeState(build(19.991), "u_money"), /too many decimal places/);
});

test("JSON body decoding preserves multi-byte characters across chunks", async () => {
  const req = new EventEmitter();
  const payload = JSON.stringify({ note: "合同回款正常进行" });
  const buffer = Buffer.from(payload, "utf8");
  const cut = Buffer.byteLength('{"note":"') + 1;
  const parsed = readJson(req);
  req.emit("data", buffer.subarray(0, cut));
  req.emit("data", buffer.subarray(cut));
  req.emit("end");
  assert.deepEqual(await parsed, { note: "合同回款正常进行" });
});

test("client IP accepts forwarded header only from a loopback proxy peer", () => {
  assert.equal(
    getClientIp({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "203.0.113.7" } }),
    "203.0.113.7"
  );
  assert.equal(
    getClientIp({ socket: { remoteAddress: "::ffff:192.168.1.20" }, headers: { "x-forwarded-for": "203.0.113.7" } }),
    "192.168.1.20"
  );
  assert.equal(getClientIp({ socket: { remoteAddress: "10.0.0.5" }, headers: {} }), "10.0.0.5");
});
