const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");

process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = ":memory:";

const database = require("../backend/config/database");
const contractMapper = require("../backend/mapper/contractMapper");
const contractService = require("../backend/service/contractService");
const { DATA_DIR } = require("../backend/config/appConfig");

// Reproduce older non-cascading schemas using real restrictive foreign keys.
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

async function fixture(prefix, archived = false) {
  const userId = `${prefix}-user`;
  await database.execute(
    "INSERT INTO users (id, username, display_name, password_salt, password_hash) VALUES (?, ?, ?, 'salt', 'hash')",
    [userId, userId, userId]
  );
  for (const suffix of archived ? ["active", "archived"] : ["active"]) {
    const contractId = `${prefix}-${suffix}`;
    const paymentId = `${contractId}-payment`;
    await database.execute(
      `INSERT INTO contracts (id, user_id, no, company, project, amount, total_installments, deleted_at)
       VALUES (?, ?, ?, 'Company', 'Project', 100, 1, ?)`,
      [contractId, userId, contractId, suffix === "archived" ? "2026-11-01" : null]
    );
    await database.execute(
      `INSERT INTO payments (id, contract_id, installment_no, amount, due_date, note)
       VALUES (?, ?, 1, 100, '2026-12-18', 'Keep installment note')`, [paymentId, contractId]
    );
    await database.execute(
      `INSERT INTO payment_collections (id, payment_id, contract_id, amount, received_date, note)
       VALUES (?, ?, ?, 20, '2026-12-18', 'Keep receipt note')`,
      [`${contractId}-receipt`, paymentId, contractId]
    );
  }
  return { userId, contractId: `${prefix}-active`, paymentId: `${prefix}-active-payment` };
}

async function snapshot() {
  const value = {};
  for (const table of ["contracts", "payments", "payment_collections", "user_state_revisions"]) {
    value[table] = await database.queryAll(`SELECT * FROM ${table} ORDER BY ${table === "user_state_revisions" ? "user_id" : "id"}`);
  }
  return value;
}

async function contractRows(contractId) {
  return {
    contracts: await database.queryAll("SELECT * FROM contracts WHERE id = ?", [contractId]),
    payments: await database.queryAll("SELECT * FROM payments WHERE contract_id = ? ORDER BY id", [contractId]),
    receipts: await database.queryAll("SELECT * FROM payment_collections WHERE contract_id = ? ORDER BY id", [contractId]),
  };
}

test("missing or malformed state arrays are rejected without deleting any data", async () => {
  const { userId } = await fixture("malformed", true);
  const current = await contractService.readState(userId);
  const before = await snapshot();
  for (const raw of [
    { revision: 0 },
    { revision: 0, contracts: current.contracts },
    { revision: 0, payments: current.payments },
    { revision: 0, contracts: null, payments: [] },
    { revision: 0, contracts: [], payments: {} },
    { revision: 0, contracts: "invalid", payments: [] },
    { revision: 0, contracts: [], payments: "invalid" },
  ]) {
    await assert.rejects(contractMapper.writeState(raw, userId), { statusCode: 400 });
    assert.deepEqual(await snapshot(), before);
  }
});

test("ordinary full saves preserve archived and other-user records under restrictive foreign keys", async () => {
  const { userId, contractId } = await fixture("roundtrip", true);
  const other = await fixture("roundtrip-other", true);
  const archived = await contractRows("roundtrip-archived");
  const otherActive = await contractRows(other.contractId);
  const otherArchived = await contractRows("roundtrip-other-archived");
  const current = await contractService.readState(userId);
  assert.equal(current.contracts.length, 1);
  current.contracts[0].project = "Updated project";
  assert.deepEqual(await contractMapper.writeState(current, userId), { revision: 1 });
  assert.deepEqual(await contractRows("roundtrip-archived"), archived);
  assert.deepEqual(await contractRows(other.contractId), otherActive);
  assert.deepEqual(await contractRows("roundtrip-other-archived"), otherArchived);
  const saved = await contractService.readState(userId);
  assert.equal(saved.revision, 1);
  assert.equal(saved.contracts[0].project, "Updated project");
  assert.equal(saved.payments[0].receivedAmount, 20);
  assert.equal(saved.payments[0].collections[0].note, "Keep receipt note");
  assert.equal((await contractRows(contractId)).contracts.length, 1);
});

test("an explicit empty active snapshot removes active children while preserving archives", async () => {
  const { userId, contractId } = await fixture("empty", true);
  const archived = await contractRows("empty-archived");
  assert.deepEqual(await contractMapper.writeState({ revision: 0, contracts: [], payments: [] }, userId), { revision: 1 });
  assert.deepEqual(await contractRows(contractId), { contracts: [], payments: [], receipts: [] });
  assert.deepEqual(await contractRows("empty-archived"), archived);
});

test("archived contract, installment and receipt IDs cannot be overwritten by an active snapshot", async () => {
  const { userId } = await fixture("archive-ids", true);
  const current = await contractService.readState(userId);
  const before = await snapshot();
  const variants = [];
  const contractVariant = structuredClone(current);
  contractVariant.contracts.push({ ...current.contracts[0], id: "archive-ids-archived" });
  variants.push([contractVariant, /Archived contracts cannot be overwritten/]);
  const paymentVariant = structuredClone(current);
  paymentVariant.payments[0].id = "archive-ids-archived-payment";
  variants.push([paymentVariant, /Archived payments cannot be overwritten/]);
  const receiptVariant = structuredClone(current);
  receiptVariant.payments[0].collections[0].id = "archive-ids-archived-receipt";
  variants.push([receiptVariant, /Archived collections cannot be overwritten/]);
  for (const [raw, error] of variants) {
    await assert.rejects(contractMapper.writeState(raw, userId), error);
    assert.deepEqual(await snapshot(), before);
  }
});

test("foreign contract, installment and receipt IDs cannot be moved into the current account", async () => {
  const { userId } = await fixture("owner");
  const foreign = await fixture("foreign");
  const current = await contractService.readState(userId);
  const before = await snapshot();
  for (const kind of ["contract", "payment", "receipt"]) {
    const raw = structuredClone(current);
    if (kind === "contract") raw.contracts.push({ ...raw.contracts[0], id: foreign.contractId });
    if (kind === "payment") raw.payments[0].id = foreign.paymentId;
    if (kind === "receipt") raw.payments[0].collections[0].id = "foreign-active-receipt";
    await assert.rejects(contractMapper.writeState(raw, userId), { statusCode: 400 });
    assert.deepEqual(await snapshot(), before);
  }
});

test("legacy fully paid installments without ledger or dates retain paid state and received amount", async () => {
  const { userId, paymentId } = await fixture("legacy-paid");
  await database.execute("DELETE FROM payment_collections WHERE payment_id = ?", [paymentId]);
  await database.execute("UPDATE payments SET paid = 1, paid_date = NULL, due_date = NULL, collection_recorded = 1 WHERE id = ?", [paymentId]);
  const current = await contractService.readState(userId);
  assert.equal(current.payments[0].paid, true);
  assert.equal(current.payments[0].receivedAmount, 100);
  await contractMapper.writeState(current, userId);
  const after = await contractService.readState(userId);
  assert.equal(after.payments[0].paid, true);
  assert.equal(after.payments[0].receivedAmount, 100);
  assert.equal(after.payments[0].collectionRecorded, true);
  assert.equal(after.payments[0].dueDate, "");
  assert.equal(after.payments[0].paidDate, "");
  assert.deepEqual(after.payments[0].collections, []);

  // A planned due date does not establish when a legacy payment was received.
  after.payments[0].dueDate = "2026-12-18";
  await contractMapper.writeState(after, userId);
  const withDueDate = await contractService.readState(userId);
  assert.equal(withDueDate.payments[0].paid, true);
  assert.equal(withDueDate.payments[0].receivedAmount, 100);
  assert.equal(withDueDate.payments[0].dueDate, "2026-12-18");
  assert.equal(withDueDate.payments[0].paidDate, "");
  assert.deepEqual(withDueDate.payments[0].collections, []);
});

test("explicit ledger rows require actual dates and cannot be silently discarded or given invented dates", async () => {
  const { userId } = await fixture("ledger-date");
  const current = await contractService.readState(userId);
  const before = await snapshot();
  for (const receivedDate of [undefined, null, "", 20261218, "2026-02-30", "not-a-date"]) {
    const raw = structuredClone(current);
    raw.payments[0].collections[0].receivedDate = receivedDate;
    await assert.rejects(contractMapper.writeState(raw, userId), { statusCode: 400 });
    assert.deepEqual(await snapshot(), before);
  }
});

test("a failed insert rolls back active deletions and revision without touching archives", async () => {
  const { userId, contractId } = await fixture("save-rollback", true);
  const current = await contractService.readState(userId);
  current.contracts[0].project = "Reject this update";
  database.db.exec(`CREATE TRIGGER reject_state_insert BEFORE INSERT ON contracts
    WHEN NEW.id = '${contractId}' AND NEW.project = 'Reject this update'
    BEGIN SELECT RAISE(ABORT, 'injected state failure'); END;`);
  const before = await snapshot();
  try {
    await assert.rejects(contractMapper.writeState(current, userId), /injected state failure/);
    assert.deepEqual(await snapshot(), before);
  } finally {
    database.db.exec("DROP TRIGGER reject_state_insert");
  }
});

test("same-millisecond concurrent database exports use separate files and preserve account isolation", async () => {
  const { userId, contractId, paymentId } = await fixture("export", true);
  const files = [];
  const originalNow = Date.now;
  const user = { id: userId, username: userId };
  Date.now = () => 1_800_000_000_000;
  try {
    const results = await Promise.all([
      contractService.createUserDatabaseExport(user),
      contractService.createUserDatabaseExport(user),
    ]);
    files.push(...results.map((result) => result.path));
    assert.notEqual(files[0], files[1]);
    for (const file of files) {
      const exported = new DatabaseSync(file, { readOnly: true });
      try {
        assert.deepEqual(exported.prepare("SELECT id FROM contracts").all().map((row) => row.id), [contractId]);
        assert.deepEqual(exported.prepare("SELECT id FROM payments").all().map((row) => row.id), [paymentId]);
        assert.equal(exported.prepare("SELECT COUNT(*) AS count FROM payment_collections").get().count, 1);
      } finally {
        exported.close();
      }
    }
  } finally {
    Date.now = originalNow;
    for (const file of files) fs.rmSync(file, { force: true });
  }
});

test("a failed database export closes its handle and removes its partial file", async () => {
  const { userId } = await fixture("export-failure");
  const user = { id: userId, username: userId };
  const prefix = `contract-manager-${userId}-`;
  const before = fs.readdirSync(DATA_DIR).filter((name) => name.startsWith(prefix));
  const original = database.withReadSnapshot;
  database.withReadSnapshot = async () => { throw new Error("injected export failure"); };
  try {
    await assert.rejects(contractService.createUserDatabaseExport(user), /injected export failure/);
    assert.deepEqual(fs.readdirSync(DATA_DIR).filter((name) => name.startsWith(prefix)), before);
  } finally {
    database.withReadSnapshot = original;
    for (const name of fs.readdirSync(DATA_DIR).filter((entry) => entry.startsWith(prefix) && !before.includes(entry))) {
      fs.rmSync(path.join(DATA_DIR, name), { force: true });
    }
  }
});
