const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");

// Exercise real HTTP servers using synthetic accounts and a disposable database.
// Mail is delivered only to this test's loopback SMTP sink.
const root = path.resolve(__dirname, "..");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "contract-workflows-"));
const databasePath = path.join(directory, "isolated.sqlite");
process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = databasePath;
const database = require("../backend/config/database");
const { hashPassword, randomHex } = require("../backend/utils/cryptoUtil");
const password = "Synthetic_Workflow_2026!";
let backend;
let frontend;
let smtp;
let base;
let localDatabase;
const messages = [];
const tokens = {};
let logs = "";

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

function createMailSink() {
  return net.createServer((socket) => {
    let buffer = "";
    let authentication = 0;
    let readingMessage = false;
    setTimeout(() => { if (!socket.destroyed) socket.write("220 local-test\r\n"); }, 5);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (buffer) {
        if (readingMessage) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          messages.push(buffer.slice(0, end));
          buffer = buffer.slice(end + 5);
          readingMessage = false;
          socket.write("250 Message accepted locally\r\n");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const command = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (authentication) {
          authentication -= 1;
          socket.write(authentication ? "334 UGFzc3dvcmQ6\r\n" : "235 Authenticated\r\n");
        } else if (command.startsWith("EHLO")) socket.write("250 local-test\r\n");
        else if (command === "AUTH LOGIN") {
          authentication = 2;
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (/^(MAIL FROM|RCPT TO):/.test(command)) socket.write("250 OK\r\n");
        else if (command === "DATA") {
          readingMessage = true;
          socket.write("354 End with dot\r\n");
        } else if (command === "QUIT") socket.end("221 Bye\r\n");
        else socket.write("500 Unexpected test command\r\n");
      }
    });
  });
}

async function startServer(script, environment, readyUrl) {
  const processHandle = spawn(process.execPath, [script], {
    cwd: root, windowsHide: true, env: { ...process.env, ...environment }, stdio: ["ignore", "pipe", "pipe"],
  });
  processHandle.stdout.on("data", (chunk) => { logs += chunk; });
  processHandle.stderr.on("data", (chunk) => { logs += chunk; });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (processHandle.exitCode !== null) throw new Error(`Local server exited early\n${logs}`);
    try {
      const response = await fetch(readyUrl, { signal: AbortSignal.timeout(500) });
      if (response.ok) return processHandle;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  processHandle.kill();
  throw new Error(`Local server failed to start\n${logs}`);
}

async function request(route, { method = "GET", token, body, text } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined || text !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + route, {
    method, headers, body: text !== undefined ? text : body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

async function login(username, secret = password) {
  const result = await request("/api/login", { method: "POST", body: { username, password: secret } });
  assert.equal(result.status, 200);
  assert.equal(typeof result.body.token, "string");
  return result.body.token;
}

async function state(token = tokens.e2e_a) {
  const result = await request("/api/state", { token });
  assert.equal(result.status, 200);
  return result.body;
}

function contract(id, amount = 100.1) {
  return { id, no: id, company: "Synthetic Company", project: "Synthetic Project", signedDate: "2026-12-18", amount, payByRatio: false, totalInstallments: 2 };
}

function installment(id, contractId, amount, installmentNo) {
  return { id, contractId, amount, installmentNo, type: "全款", ratio: "", paid: false, dueDate: "2026-12-30", paidDate: "", collectionRecorded: false, note: "Synthetic note", collections: [] };
}

function latestCode() {
  const match = messages.at(-1)?.match(/验证码是：(\d{6})/);
  assert.ok(match, "Local SMTP sink must contain the generated verification code");
  return match[1];
}

test.before(async () => {
  for (const username of ["admin", "baisha", "e2e_a", "e2e_b", "e2e_profile"]) {
    const salt = randomHex(16);
    await database.execute(
      "INSERT INTO users (id, username, display_name, flower_name, email, password_salt, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [username === "admin" ? "user_admin" : username === "baisha" ? "user_baisha" : username, username, username, username, `${username}@example.invalid`, salt, hashPassword(password, salt), username === "admin" ? "admin" : "member"]
    );
  }
  await database.execute("INSERT INTO contracts (id,user_id,no,company,project,amount) VALUES ('seed-a','e2e_a','SEED-A','Synthetic A','Seed',0),('seed-b','e2e_b','SEED-B','Synthetic B','Seed',20)");
  await database.closeDatabase();
  localDatabase = new DatabaseSync(databasePath);
  smtp = createMailSink();
  await new Promise((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  const backendPort = await freePort();
  let frontendPort = await freePort();
  while (frontendPort === backendPort) frontendPort = await freePort();
  base = `http://127.0.0.1:${frontendPort}`;
  const environment = {
    DB_DRIVER: "sqlite", DB_PATH: databasePath, API_PORT: String(backendPort), API_BIND_HOST: "127.0.0.1",
    FRONTEND_PORT: String(frontendPort), FRONTEND_BIND_HOST: "127.0.0.1", FRONTEND_ORIGIN: base,
    CONTRACT_API_TARGET: `http://127.0.0.1:${backendPort}`, CONTRACT_API_BASE: "",
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.address().port), SMTP_SECURE: "false",
    SMTP_USER: "local-sink@example.invalid", SMTP_PASS: "synthetic-smtp-password", SMTP_FROM: "local-sink@example.invalid",
  };
  backend = await startServer("backend/server.js", environment, `http://127.0.0.1:${backendPort}/api/health`);
  frontend = await startServer("frontend/server.js", environment, base + "/login");
  for (const username of ["admin", "e2e_a", "e2e_b", "e2e_profile"]) tokens[username] = await login(username);
});

test.after(async () => {
  for (const child of [frontend, backend]) {
    if (child && child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
  if (smtp) await new Promise((resolve) => smtp.close(resolve));
  if (localDatabase) localDatabase.close();
  assert.ok(directory.startsWith(path.join(os.tmpdir(), "contract-workflows-")));
  fs.rmSync(directory, { recursive: true, force: true });
});

test("real frontend serves every application route and all referenced local assets", async () => {
  for (const route of ["/login", "/account", "/entry", "/collection", "/contracts", "/detail", "/profile"]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    assert.match(html, /window\.CONTRACT_API_BASE = window\.location\.origin/);
    for (const match of html.matchAll(/(?:src|href)="(\.\/[^\"]+\.(?:js|css)(?:\?[^\"]*)?)"/g)) {
      const asset = await fetch(new URL(match[1], base));
      assert.equal(asset.status, 200, match[1]);
    }
  }
  const response = await fetch(base + "/%ZZ");
  assert.equal(response.status, 400);
});

test("HTTP authentication rejects unauthenticated and wrong-password requests and exposes safe session data", async () => {
  for (const route of ["/api/state", "/api/account/profile", "/api/database/download", "/api/admin/users"]) {
    assert.equal((await request(route)).status, 401, route);
  }
  assert.equal((await request("/api/login", { method: "POST", body: { username: "e2e_a", password: "wrong-password" } })).status, 401);
  const session = await request("/api/session", { token: tokens.e2e_a });
  assert.equal(session.body.user.username, "e2e_a");
  assert.equal(session.body.user.permissions.manageUsers, false);
  assert.equal(session.body.user.passwordHash, undefined);
  assert.equal(session.body.user.passwordSalt, undefined);
  assert.equal((await request("/api/admin/users", { token: tokens.e2e_a })).status, 403);
  const users = await request("/api/admin/users", { token: tokens.admin });
  assert.equal(users.status, 200);
  assert.ok(users.body.users.some((user) => user.username === "e2e_a"));
  assert.ok(users.body.users.every((user) => user.passwordHash === undefined));
});

test("creates and edits a contract, records exact partial and full receipts, then deletes only that contract", async () => {
  const previous = await state();
  const created = { ...previous, contracts: [...previous.contracts, contract("workflow-contract")], payments: [installment("workflow-first", "workflow-contract", 30.03, 1), installment("workflow-second", "workflow-contract", 70.07, 2)] };
  let result = await request("/api/state", { method: "PUT", token: tokens.e2e_a, body: created });
  assert.equal(result.status, 200);
  assert.equal(result.body.revision, 1);
  let current = await state();
  current.contracts.find((item) => item.id === "workflow-contract").project = "Synthetic Edited Project";
  result = await request("/api/state", { method: "PUT", token: tokens.e2e_a, body: current });
  assert.equal(result.status, 200);
  assert.equal(result.body.revision, 2);
  const stale = await state();
  const partial = { id: "receipt-partial", paymentId: "workflow-second", amount: 0.29, receivedDate: "2026-12-18", revision: 2, allowOverpayment: false };
  result = await request("/api/collections", { method: "POST", token: tokens.e2e_a, body: partial });
  assert.equal(result.status, 200);
  assert.equal(result.body.remainingAmount, 69.78);
  assert.equal(result.body.paid, false);
  result = await request("/api/collections", { method: "POST", token: tokens.e2e_a, body: partial });
  assert.equal(result.body.replayed, true);
  assert.equal(result.body.revision, 3);
  for (const receipt of [
    { id: "receipt-full-second", paymentId: "workflow-second", amount: 69.78, revision: 3 },
    { id: "receipt-full-first", paymentId: "workflow-first", amount: 30.03, revision: 4 },
  ]) {
    result = await request("/api/collections", { method: "POST", token: tokens.e2e_a, body: { ...receipt, receivedDate: "2026-12-18", allowOverpayment: false } });
    assert.equal(result.status, 200);
    assert.equal(result.body.paid, true);
    assert.equal(result.body.remainingAmount, 0);
  }
  assert.equal((await request("/api/state", { method: "PUT", token: tokens.e2e_a, body: stale })).status, 409);
  current = await state();
  assert.equal(current.revision, 5);
  assert.equal(current.payments.reduce((sum, payment) => sum + payment.collections.length, 0), 3);
  assert.equal(current.payments.every((payment) => payment.paid), true);
  const otherBefore = await state(tokens.e2e_b);
  result = await request("/api/contracts/workflow-contract", { method: "DELETE", token: tokens.e2e_a, body: { revision: 5 } });
  assert.equal(result.status, 200);
  assert.equal(result.body.revision, 6);
  assert.equal(result.body.contractId, "workflow-contract");
  current = await state();
  assert.deepEqual(current.contracts, previous.contracts);
  assert.deepEqual(current.payments, previous.payments);
  assert.equal(current.revision, 6);
  assert.deepEqual(await state(tokens.e2e_b), otherBefore);
  assert.equal((await request("/api/contracts/workflow-contract", { method: "DELETE", token: tokens.e2e_a, body: { revision: 6 } })).status, 404);
});

test("rejects cross-account writes and malformed contracts without corrupting either account", async () => {
  const before = await state();
  const other = await state(tokens.e2e_b);
  assert.equal(other.contracts.some((item) => item.id === "seed-a"), false);
  assert.equal((await request("/api/state", { method: "PUT", token: tokens.e2e_b, body: { ...other, contracts: [...other.contracts, before.contracts[0]] } })).status, 400);
  assert.equal((await request("/api/contracts/seed-a", { method: "DELETE", token: tokens.e2e_b, body: { revision: other.revision } })).status, 404);
  const invalid = [
    { ...contract("invalid-date"), signedDate: "2026-99-99" },
    { ...contract("invalid-day"), signedDate: "2026-02-30" },
    { ...contract("invalid-company"), company: "" },
    { ...contract("invalid-money"), amount: 0.105 },
    { ...contract("negative-money"), amount: -1 },
  ];
  for (const item of invalid) {
    const result = await request("/api/state", { method: "PUT", token: tokens.e2e_a, body: { ...before, contracts: [...before.contracts, item] } });
    assert.equal(result.status, 400, item.id);
  }
  assert.deepEqual(await state(), before);
  assert.deepEqual(await state(tokens.e2e_b), other);
});

test("exports a valid SQLite database containing only the signed-in account", async () => {
  const response = await fetch(base + "/api/database/download", { headers: { Authorization: `Bearer ${tokens.e2e_a}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /contract-manager-e2e_a-.*\.sqlite/);
  const filename = path.join(directory, "export.sqlite");
  fs.writeFileSync(filename, Buffer.from(await response.arrayBuffer()));
  const exported = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(exported.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(exported.prepare("SELECT id FROM contracts ORDER BY id").all().map((row) => row.id), ["seed-a"]);
    assert.equal(exported.prepare("SELECT COUNT(*) AS count FROM payments").get().count, 0);
    assert.equal(exported.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name = 'users'").get().count, 0);
  } finally { exported.close(); }
});

test("profile, email verification and password change work through HTTP without contacting external SMTP", async () => {
  let result = await request("/api/account/profile", { method: "PUT", token: tokens.e2e_profile, body: { displayName: "  Synthetic Display Name  " } });
  assert.equal(result.status, 200);
  assert.equal(result.body.user.displayName, "Synthetic Display Name");
  result = await request("/api/account/profile", { token: tokens.e2e_profile });
  assert.equal(result.body.user.displayName, "Synthetic Display Name");
  const email = "synthetic-updated@example.invalid";
  const count = messages.length;
  result = await request("/api/account/email-code", { method: "POST", token: tokens.e2e_profile, body: { email } });
  assert.equal(result.status, 200, JSON.stringify(result.body) + "\n" + logs);
  assert.equal(messages.length, count + 1);
  const code = latestCode();
  result = await request("/api/account/email", { method: "PUT", token: tokens.e2e_profile, body: { email, code } });
  assert.equal(result.status, 200);
  assert.equal(result.body.user.email, email);
  assert.equal((await request("/api/account/password", { method: "PUT", token: tokens.e2e_profile, body: { currentPassword: "wrong", newPassword: "Synthetic_New_2026!" } })).status, 400);
  result = await request("/api/account/password", { method: "PUT", token: tokens.e2e_profile, body: { currentPassword: password, newPassword: "Synthetic_New_2026!" } });
  assert.equal(result.status, 200);
  assert.equal(result.body.logout, true);
  assert.equal((await request("/api/session", { token: tokens.e2e_profile })).status, 401);
  tokens.e2e_profile = await login("e2e_profile", "Synthetic_New_2026!");
});

test("registration verifies email once, password reset revokes old sessions, and logout invalidates its token", async () => {
  const username = "e2e_registered";
  const email = "registered@example.invalid";
  const registration = { username, password, flowerName: "Synthetic New Member", email };
  assert.equal((await request("/api/register", { method: "POST", body: { ...registration, code: "000000" } })).status, 400);
  assert.equal((await request("/api/email/code", { method: "POST", body: { username, email, purpose: "register" } })).status, 200);
  const code = latestCode();
  let result = await request("/api/register", { method: "POST", body: { ...registration, code } });
  assert.equal(result.status, 200);
  const originalToken = result.body.token;
  assert.deepEqual((await state(originalToken)).contracts, []);
  assert.equal((await request("/api/register", { method: "POST", body: { ...registration, code } })).status, 400);
  assert.equal((await request("/api/email/code", { method: "POST", body: { username, email, purpose: "reset" } })).status, 200);
  const reset = { username, email, password: "Synthetic_Reset_2026!", code: latestCode() };
  assert.equal((await request("/api/password/reset", { method: "POST", body: reset })).status, 200);
  assert.equal((await request("/api/password/reset", { method: "POST", body: reset })).status, 400);
  assert.equal((await request("/api/session", { token: originalToken })).status, 401);
  const token = await login(username, reset.password);
  result = await request("/api/logout", { method: "POST", token });
  assert.equal(result.status, 200);
  assert.equal((await request("/api/session", { token })).status, 401);
});

test("invalid JSON gets 400 and API preflight remains available", async () => {
  assert.equal((await request("/api/state", { method: "PUT", token: tokens.e2e_a, text: "{invalid" })).status, 400);
  const response = await fetch(base + "/api/state", { method: "OPTIONS", headers: { Origin: base, "Access-Control-Request-Method": "DELETE", "Access-Control-Request-Headers": "Authorization,Content-Type" } });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), base);
  assert.match(response.headers.get("access-control-allow-methods"), /DELETE/);
});

test("null, array and primitive JSON bodies get 400 on public and authenticated endpoints", async () => {
  const before = await state();
  assert.equal((await request("/api/login", { method: "POST" })).status, 401);
  const endpoints = [
    ["/api/login", "POST"], ["/api/register", "POST"], ["/api/password/reset", "POST"],
    ["/api/email/code", "POST"], ["/api/account/profile", "PUT"], ["/api/account/password", "PUT"],
    ["/api/account/email", "PUT"], ["/api/account/email-code", "POST"],
    ["/api/state", "PUT"], ["/api/collections", "POST"], ["/api/contracts/seed-a", "DELETE"],
  ];
  for (const body of [null, [], "invalid", 1, false]) {
    for (const [route, method] of endpoints) {
      const result = await request(route, { method, token: tokens.e2e_a, body });
      assert.equal(result.status, 400, `${route} ${JSON.stringify(body)}`);
      assert.equal(result.body.error, "JSON body must be an object");
    }
  }
  assert.deepEqual(await state(), before);
});

test("the HTTP request limit is enforced in UTF-8 bytes for multi-byte input", async () => {
  const before = await state();
  const text = JSON.stringify({ message: "测".repeat(1_700_000) });
  assert.ok(text.length < 5_000_000);
  assert.ok(Buffer.byteLength(text, "utf8") > 5_000_000);
  const response = await request("/api/state", { method: "PUT", token: tokens.e2e_a, text });
  assert.equal(response.status, 413);
  assert.equal(response.body.error, "Request body too large");
  assert.deepEqual(await state(), before);
});

test("administrator reset and deletion enforce permissions and invalidate affected accounts' sessions", async () => {
  const username = "e2e_registered";
  const originalToken = await login(username, "Synthetic_Reset_2026!");
  assert.equal((await request(`/api/admin/users/${username}/password-code`, { method: "POST", token: tokens.e2e_a })).status, 403);
  assert.equal((await request(`/api/admin/users/${username}/password-code`, { method: "POST", token: tokens.admin })).status, 200);
  const updatedPassword = "Synthetic_Admin_Reset_2026!";
  assert.equal((await request(`/api/admin/users/${username}/password`, { method: "PUT", token: tokens.admin, body: { password: updatedPassword, code: "000000" } })).status, 400);
  assert.equal((await request(`/api/admin/users/${username}/password`, { method: "PUT", token: tokens.admin, body: { password: updatedPassword, code: latestCode() } })).status, 200);
  assert.equal((await request("/api/session", { token: originalToken })).status, 401);
  const newToken = await login(username, updatedPassword);
  assert.equal((await request("/api/session", { token: newToken })).status, 200);
  assert.equal((await request("/api/admin/users/admin", { method: "DELETE", token: tokens.admin })).status, 404);
  localDatabase.prepare("INSERT INTO payments (id,contract_id,installment_no,amount,paid) VALUES ('delete-member-payment','seed-b',1,20,1)").run();
  localDatabase.prepare("INSERT INTO payment_collections (id,payment_id,contract_id,amount,received_date) VALUES ('delete-member-receipt','delete-member-payment','seed-b',20,'2026-12-18')").run();
  assert.equal((await request("/api/admin/users/e2e_b", { method: "DELETE", token: tokens.e2e_a })).status, 403);
  assert.equal((await request("/api/admin/users/e2e_b", { method: "DELETE", token: tokens.admin })).status, 200);
  assert.equal((await request("/api/session", { token: tokens.e2e_b })).status, 401);
  for (const table of ["contracts", "payments", "payment_collections"]) {
    const column = table === "contracts" ? "id" : "contract_id";
    assert.equal(localDatabase.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = 'seed-b'`).get().count, 0);
  }
  const profileResult = await request("/api/account/profile", { method: "PUT", token: tokens.e2e_a, body: { displayName: "Synthetic A", role: "admin", isAdmin: true } });
  assert.equal(profileResult.status, 200);
  const session = await request("/api/session", { token: tokens.e2e_a });
  assert.equal(session.body.user.permissions.manageUsers, false);
});
