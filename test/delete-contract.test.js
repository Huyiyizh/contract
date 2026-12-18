const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const test = require("node:test");

process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = ":memory:";

const database = require("../backend/config/database");
const contractMapper = require("../backend/mapper/contractMapper");
const contractService = require("../backend/service/contractService");
const auditLogMapper = require("../backend/mapper/auditLogMapper");
const stateRevisionMapper = require("../backend/mapper/stateRevisionMapper");
const { handleContract } = require("../backend/controller/contractController");

// Exercise legacy databases whose child foreign keys do not cascade. A parent
// delete would fail here unless receipts and installments are removed first.
database.db.exec(`
  DROP TABLE payment_collections;
  DROP TABLE payments;
  CREATE TABLE payments (
    id TEXT PRIMARY KEY, contract_id TEXT NOT NULL,
    installment_no INTEGER NOT NULL, type TEXT, ratio TEXT,
    amount REAL NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0,
    due_date TEXT, paid_date TEXT, collection_recorded INTEGER NOT NULL DEFAULT 0,
    note TEXT, FOREIGN KEY (contract_id) REFERENCES contracts(id)
  );
  CREATE TABLE payment_collections (
    id TEXT PRIMARY KEY, payment_id TEXT NOT NULL, contract_id TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0, received_date TEXT, note TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (payment_id) REFERENCES payments(id),
    FOREIGN KEY (contract_id) REFERENCES contracts(id)
  );
`);

test.after(() => database.closeDatabase());

async function insertAccount(id) {
  await database.execute(
    `INSERT INTO users (id, username, display_name, password_salt, password_hash)
     VALUES (?, ?, ?, 'salt', 'hash')`, [id, id, id]
  );
}

async function insertContract(userId, id, deletedAt = null) {
  await database.execute(
    `INSERT INTO contracts
       (id, user_id, no, company, project, signed_date, amount, total_installments, deleted_at)
     VALUES (?, ?, ?, 'Company', 'Project', '2026-12-01', 100, 1, ?)`,
    [id, userId, id, deletedAt]
  );
}

async function insertInstallment(contractId, id, number = 1) {
  await database.execute(
    `INSERT INTO payments (id, contract_id, installment_no, amount, due_date, note)
     VALUES (?, ?, ?, 100, '2026-12-18', 'Preserve this installment')`,
    [id, contractId, number]
  );
}

async function insertReceipt(contractId, paymentId, id) {
  await database.execute(
    `INSERT INTO payment_collections (id, payment_id, contract_id, amount, received_date, note)
     VALUES (?, ?, ?, 20, '2026-12-18', 'Preserve this receipt')`,
    [id, paymentId, contractId]
  );
}

async function fixture(prefix) {
  const userId = `${prefix}-user`;
  const contractId = `${prefix}-contract`;
  const paymentId = `${prefix}-payment`;
  await insertAccount(userId);
  await insertContract(userId, contractId);
  await insertInstallment(contractId, paymentId);
  await insertReceipt(contractId, paymentId, `${prefix}-receipt`);
  return { userId, contractId, paymentId };
}

async function snapshot() {
  const result = {};
  for (const table of ["contracts", "payments", "payment_collections", "user_state_revisions"]) {
    result[table] = await database.queryAll(`SELECT * FROM ${table} ORDER BY ${table === "user_state_revisions" ? "user_id" : "id"}`);
  }
  return result;
}

test("deletes only the selected contract and children despite restrictive foreign keys and unrelated invalid legacy state", async () => {
  const { userId, contractId, paymentId } = await fixture("selected");
  await insertContract(userId, "legacy-contract");
  await insertInstallment("legacy-contract", "legacy-payment-first");
  await insertInstallment("legacy-contract", "legacy-payment-duplicate");
  await insertReceipt("legacy-contract", "legacy-payment-first", "legacy-receipt");
  await insertContract(userId, "archived-contract", "2026-11-01");
  await insertInstallment("archived-contract", "archived-payment");
  await insertReceipt("archived-contract", "archived-payment", "archived-receipt");
  await fixture("other-owner");
  const before = await snapshot();
  const oldState = await contractService.readState(userId);
  await assert.rejects(contractMapper.writeState(oldState, userId), /Installment numbers must be unique per contract/);

  // Without explicit child-first deletion this old schema rejects the operation.
  await assert.rejects(database.execute("DELETE FROM contracts WHERE id = ?", [contractId]), /FOREIGN KEY/);
  const result = await contractService.deleteContract(contractId, { revision: 0 }, userId);
  assert.deepEqual(result, { contractId, revision: 1 });
  const after = await snapshot();
  assert.deepEqual(after.contracts, before.contracts.filter((row) => row.id !== contractId));
  assert.deepEqual(after.payments, before.payments.filter((row) => row.contract_id !== contractId));
  assert.deepEqual(after.payment_collections, before.payment_collections.filter((row) => row.contract_id !== contractId && row.payment_id !== paymentId));
  assert.equal(await stateRevisionMapper.getRevision(userId), 1);
  assert.equal(await stateRevisionMapper.getRevision("other-owner-user"), 0);
  await assert.rejects(contractService.deleteContract(contractId, { revision: 1 }, userId), { statusCode: 404 });
  assert.equal(await stateRevisionMapper.getRevision(userId), 1);
});

test("rejects stale revisions without deleting children or updating revision", async () => {
  const { userId, contractId } = await fixture("conflict");
  await database.withTransaction((tx) => stateRevisionMapper.setRevision(tx, userId, 35));
  const before = await snapshot();
  assert.deepEqual(await contractMapper.deleteContract(contractId, { revision: 34 }, userId), { conflict: true, revision: 35 });
  assert.deepEqual(await snapshot(), before);
});

test("missing, archived and foreign contracts all return 404 with no writes", async () => {
  const { userId } = await fixture("ownership");
  await insertContract(userId, "ownership-archived", "2026-11-01");
  await insertInstallment("ownership-archived", "ownership-archived-payment");
  await insertReceipt("ownership-archived", "ownership-archived-payment", "ownership-archived-receipt");
  const before = await snapshot();
  for (const contractId of ["unknown-contract", "ownership-archived", "other-owner-contract"]) {
    await assert.rejects(contractMapper.deleteContract(contractId, { revision: 0 }, userId), {
      statusCode: 404, message: "Contract not found",
    });
  }
  assert.deepEqual(await snapshot(), before);
});

test("validates contract ID and numeric revision before writing", async () => {
  const { userId, contractId } = await fixture("validation");
  const before = await snapshot();
  for (const id of [null, 1, {}, "", " ", " id", "id ", "id\n", "a".repeat(65)]) {
    await assert.rejects(contractMapper.deleteContract(id, { revision: 0 }, userId), { statusCode: 400 });
  }
  for (const raw of [null, [], {}, { revision: null }, { revision: "0" }, { revision: -1 }, { revision: 0.5 }, { revision: Infinity }, { revision: Number.MAX_SAFE_INTEGER + 1 }]) {
    await assert.rejects(contractMapper.deleteContract(contractId, raw, userId), { statusCode: 400 });
  }
  assert.deepEqual(await snapshot(), before);
});

test("preserves existing ID compatibility and safely binds arbitrary encoded contract IDs", async () => {
  const userId = "encoded-user";
  const contractId = "合同 / # ? ' OR 1=1";
  await insertAccount(userId);
  await insertContract(userId, contractId);
  await insertInstallment(contractId, "encoded-payment");
  await insertReceipt(contractId, "encoded-payment", "encoded-receipt");
  const before = await snapshot();
  assert.deepEqual(await route(`/api/contracts/${encodeURIComponent(contractId)}`, { revision: 0 }, userId), {
    handled: true, status: 200, body: { ok: true, contractId, revision: 1 },
  });
  const after = await snapshot();
  assert.deepEqual(after.contracts, before.contracts.filter((row) => row.id !== contractId));
  assert.deepEqual(after.payments, before.payments.filter((row) => row.contract_id !== contractId));
  assert.deepEqual(after.payment_collections, before.payment_collections.filter((row) => row.contract_id !== contractId));
});

test("removes target-linked legacy receipts before either of their referenced parents", async () => {
  const { userId, contractId, paymentId } = await fixture("legacy-links");
  const unrelatedId = "legacy-links-unrelated";
  await insertContract(userId, unrelatedId);
  await insertInstallment(unrelatedId, "legacy-links-unrelated-payment");
  await insertReceipt(unrelatedId, "legacy-links-unrelated-payment", "legacy-links-preserved-receipt");
  await insertReceipt(contractId, "legacy-links-unrelated-payment", "legacy-links-contract-only");
  await insertReceipt(unrelatedId, paymentId, "legacy-links-payment-only");
  const unrelatedBefore = await database.queryOne("SELECT * FROM payments WHERE id = 'legacy-links-unrelated-payment'");
  await contractMapper.deleteContract(contractId, { revision: 0 }, userId);
  assert.deepEqual(await database.queryOne("SELECT * FROM payments WHERE id = 'legacy-links-unrelated-payment'"), unrelatedBefore);
  assert.deepEqual(
    (await database.queryAll("SELECT id FROM payment_collections WHERE contract_id = ? OR payment_id = ? ORDER BY id", [unrelatedId, paymentId])).map((row) => row.id),
    ["legacy-links-preserved-receipt"]
  );
});

test("rolls back removed receipts if a later installment delete fails", async () => {
  const { userId, contractId } = await fixture("rollback-sql");
  database.db.exec(`CREATE TRIGGER block_installment_delete BEFORE DELETE ON payments
    WHEN OLD.id = 'rollback-sql-payment' BEGIN SELECT RAISE(ABORT, 'injected delete failure'); END;`);
  const before = await snapshot();
  try {
    await assert.rejects(contractMapper.deleteContract(contractId, { revision: 0 }, userId), /injected delete failure/);
    assert.deepEqual(await snapshot(), before);
  } finally {
    database.db.exec("DROP TRIGGER block_installment_delete");
  }
});

test("rolls back contract, installments, receipts and revision if the transaction audit call throws", async () => {
  const { userId, contractId } = await fixture("rollback-audit");
  const before = await snapshot();
  const original = auditLogMapper.record;
  auditLogMapper.record = async (...args) => {
    assert.deepEqual(args.slice(1), [userId, "delete_contract", "contract", contractId, { revision: 1 }]);
    throw new Error("injected audit failure");
  };
  try {
    await assert.rejects(contractMapper.deleteContract(contractId, { revision: 0 }, userId), /injected audit failure/);
    assert.deepEqual(await snapshot(), before);
  } finally {
    auditLogMapper.record = original;
  }
});

test("serializes competing deletes and prevents stale whole-state resurrection", async () => {
  const { userId, contractId } = await fixture("concurrency");
  await insertContract(userId, "concurrency-second");
  await insertInstallment("concurrency-second", "concurrency-second-payment");
  const previous = await contractService.readState(userId);
  const results = await Promise.all([
    contractMapper.deleteContract(contractId, { revision: 0 }, userId),
    contractMapper.deleteContract("concurrency-second", { revision: 0 }, userId),
  ]);
  assert.equal(results.filter((result) => result.contractId).length, 1);
  assert.deepEqual(results.find((result) => result.conflict), { conflict: true, revision: 1 });
  assert.deepEqual(await contractMapper.writeState(previous, userId), { conflict: true, revision: 1 });
  assert.equal(await stateRevisionMapper.getRevision(userId), 1);
  assert.equal((await contractService.readState(userId)).contracts.length, 1);
});

test("receipt and delete use the same revision lock", async () => {
  const { userId, contractId, paymentId } = await fixture("receipt-race");
  const results = await Promise.all([
    contractMapper.recordCollection({ id: "race-new-receipt", paymentId, amount: 10, receivedDate: "2026-12-18", revision: 0 }, userId),
    contractMapper.deleteContract(contractId, { revision: 0 }, userId),
  ]);
  assert.equal(results[0].revision, 1);
  assert.deepEqual(results[1], { conflict: true, revision: 1 });
  assert.equal((await contractService.readState(userId)).payments[0].receivedAmount, 30);
});

async function route(pathname, body, userId, method = "DELETE") {
  const request = Readable.from([Buffer.from(JSON.stringify(body))]);
  request.method = method;
  const response = { writeHead(status) { this.status = status; }, end(body) { this.body = JSON.parse(body); } };
  const handled = await handleContract(new URL(pathname, "http://localhost"), request, response, { id: userId });
  return { handled, status: response.status, body: response.body };
}

test("controller exposes targeted DELETE with success and conflict responses", async () => {
  const { userId, contractId } = await fixture("controller");
  assert.deepEqual(await route(`/api/contracts/${contractId}`, { revision: 3 }, userId), {
    handled: true, status: 409, body: { ok: false, conflict: true, revision: 0 },
  });
  assert.deepEqual(await route(`/api/contracts/${contractId}`, { revision: 0 }, userId), {
    handled: true, status: 200, body: { ok: true, contractId, revision: 1 },
  });
  assert.deepEqual(await route("/api/contracts/%ZZ", { revision: 0 }, userId), {
    handled: true, status: 400, body: { error: "Contract ID is invalid" },
  });
  await assert.rejects(route("/api/contracts/missing%2Fid", { revision: 0 }, userId), { statusCode: 404 });
  assert.equal((await route(`/api/contracts/${contractId}`, {}, userId, "POST")).handled, false);
});
