const assert = require("node:assert/strict");
const test = require("node:test");

process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = ":memory:";

const database = require("../backend/config/database");
const mailService = require("../backend/service/mailService");
const messages = [];
test.mock.method(mailService, "sendEmail", async (message) => { messages.push(message); });
const authService = require("../backend/service/authService");
const emailCodeService = require("../backend/service/emailCodeService");
const emailCodeMapper = require("../backend/mapper/emailCodeMapper");
const { hashPassword } = require("../backend/utils/cryptoUtil");

// The deployed MySQL schema uses utf8mb4_unicode_ci. SQLite NOCASE reproduces
// its ASCII username case matching while keeping these tests entirely local.
database.db.exec(`
  DROP TABLE users;
  CREATE TABLE users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL, flower_name TEXT, email TEXT,
    password_salt TEXT NOT NULL, password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'member', status INTEGER DEFAULT 1, deleted_at TEXT
  );
  DROP TABLE email_codes;
  CREATE TABLE email_codes (
    id TEXT PRIMARY KEY, username TEXT COLLATE NOCASE, email TEXT COLLATE NOCASE,
    purpose TEXT, code TEXT, expires_at TEXT, used_at TEXT, used INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

test.after(() => database.closeDatabase());

const password = "ValidPassword_123";
async function account(username) {
  await database.execute(
    `INSERT INTO users (id, username, display_name, email, password_salt, password_hash)
     VALUES (?, ?, ?, ?, 'salt', ?)`,
    [username, username, username, `${username.toLowerCase()}@example.invalid`, hashPassword(password, "salt")]
  );
}

test("login case variants share the account cap even across distinct client IPs", async () => {
  await account("LoginCase");
  for (let index = 0; index < 10; index += 1) {
    const username = index % 2 ? "LOGINCASE" : "logincase";
    const result = await authService.login({ username, password: "WrongPassword" }, { ip: `test-login-${index}` });
    assert.equal(result.status, 401);
  }
  for (const username of ["LoginCase", "LOGINCASE", "logincase"]) {
    const result = await authService.login({ username, password }, { ip: `test-login-blocked-${username}` });
    assert.equal(result.status, 429);
  }
});

test("successful case-insensitive login preserves the stored username and display name", async () => {
  await account("ActualCase");
  const result = await authService.login({ username: "ACTUALCASE", password }, { ip: "test-case-success" });
  assert.equal(result.status, 200);
  assert.equal(result.body.user.username, "ActualCase");
  assert.equal(result.body.user.displayName, "ActualCase");
  assert.ok(result.body.token);
});

test("verification case variants cannot reset the twenty-attempt cap or consume a blocked code", async () => {
  await emailCodeMapper.insertCode({
    id: "verification-case-code", username: "VerifyCase", email: "verifycase@example.invalid",
    purpose: "reset", code: "123456", expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });
  for (let index = 0; index < 20; index += 1) {
    const username = index % 2 ? "VERIFYCASE" : "verifycase";
    assert.equal(await emailCodeService.verifyCode({ username, email: "verifycase@example.invalid", code: "000000" }, "reset"), false);
  }
  for (const username of ["VerifyCase", "VERIFYCASE", "verifycase"]) {
    assert.equal(await emailCodeService.verifyCode({ username, email: "verifycase@example.invalid", code: "123456" }, "reset"), false);
  }
  const stored = await database.queryOne("SELECT username, used FROM email_codes WHERE id = 'verification-case-code'");
  assert.equal(stored.username, "VerifyCase");
  assert.equal(stored.used, 0);
});

test("verification below the cap still accepts the same identity under a case-insensitive lookup", async () => {
  await emailCodeMapper.insertCode({
    id: "valid-case-code", username: "ValidCase", email: "validcase@example.invalid",
    purpose: "reset", code: "654321", expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });
  assert.equal(await emailCodeService.verifyCode({ username: "VALIDCASE", email: "validcase@example.invalid", code: "654321" }, "reset"), true);
});

test("email requests share their identity cap across case variants without external SMTP", async () => {
  const email = "sendcase@example.invalid";
  const beforeMessages = messages.length;
  for (const [index, username] of ["SendCase", "SENDCASE", "sendcase"].entries()) {
    const result = await emailCodeService.sendCode({ username, email, purpose: "register" }, { ip: `test-send-${index}` });
    assert.equal(result.status, 200);
  }
  const blocked = await emailCodeService.sendCode({ username: "sEnDcAsE", email, purpose: "register" }, { ip: "test-send-blocked" });
  assert.equal(blocked.status, 429);
  assert.equal(messages.length, beforeMessages + 3);
  const usernames = (await database.queryAll("SELECT username FROM email_codes WHERE email = ? ORDER BY rowid", [email])).map((row) => row.username);
  assert.deepEqual(usernames, ["SendCase", "SENDCASE", "sendcase"]);
});
