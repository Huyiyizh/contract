const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");

process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = ":memory:";

const database = require("../backend/config/database");
const contractMapper = require("../backend/mapper/contractMapper");
const emailCodeMapper = require("../backend/mapper/emailCodeMapper");
const sessionMapper = require("../backend/mapper/sessionMapper");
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
