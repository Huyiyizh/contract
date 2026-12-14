const assert = require("node:assert/strict");
const test = require("node:test");

process.env.DB_DRIVER = "sqlite";
process.env.DB_PATH = ":memory:";

const database = require("../backend/config/database");
const contractMapper = require("../backend/mapper/contractMapper");
const contractService = require("../backend/service/contractService");

const receivedDate = "2026-12-11";

test.after(() => database.closeDatabase());

async function insertAccount(id) {
  await database.execute(
    `INSERT INTO users (id, username, display_name, password_salt, password_hash, role, status)
     VALUES (?, ?, ?, 'salt', 'hash', 'member', 1)`,
    [id, id, id]
  );
}

async function insertContract(userId, id, amount, deletedAt = null) {
  await database.execute(
    `INSERT INTO contracts (id, user_id, no, company, project, amount, deleted_at)
     VALUES (?, ?, ?, 'Company', 'Project', ?, ?)`,
    [id, userId, id, amount, deletedAt]
  );
}

async function insertInstallment(contractId, id, amount, number = 1) {
  await database.execute(
    "INSERT INTO payments (id, contract_id, amount, installment_no) VALUES (?, ?, ?, ?)",
    [id, contractId, amount, number]
  );
}

function receipt(id, paymentId, amount, revision = 0) {
  return { id, paymentId, amount, revision, receivedDate, allowOverpayment: false };
}

test("records a ¥20,000 receipt without rewriting unrelated legacy contracts or archived data", async () => {
  const userId = "legacy-account";
  await insertAccount(userId);
  await insertContract(userId, "active-contract", 25_000);
  await insertInstallment("active-contract", "target-installment", 25_000);
  await insertContract(userId, "legacy-contract", 100);
  await insertInstallment("legacy-contract", "legacy-1", 50);
  await insertInstallment("legacy-contract", "legacy-2", 50);
  await insertContract(userId, "archived-contract", 100, "2026-11-01");
  await insertInstallment("archived-contract", "archived-installment", 100);
  await database.execute(
    `INSERT INTO payment_collections (id, payment_id, contract_id, amount, received_date, note)
     VALUES ('existing-receipt', 'target-installment', 'active-contract', 5000, '2026-10-01', 'Keep this note'),
            ('archived-receipt', 'archived-installment', 'archived-contract', 100, '2026-10-15', 'Archive')`
  );

  const contractsBefore = await database.queryAll("SELECT * FROM contracts WHERE user_id = ? ORDER BY id", [userId]);
  const otherInstallmentsBefore = await database.queryAll("SELECT * FROM payments WHERE id <> ? ORDER BY id", ["target-installment"]);
  const receiptsBefore = await database.queryAll("SELECT * FROM payment_collections ORDER BY id");
  const previous = await contractService.readState(userId);
  await assert.rejects(
    contractMapper.writeState({ ...previous, revision: 0 }, userId),
    /Installment numbers must be unique per contract/
  );

  const result = await contractMapper.recordCollection(receipt("new-receipt", "target-installment", 20_000), userId);
  assert.deepEqual(result, {
    revision: 1,
    receipt: { id: "new-receipt", amount: 20_000, receivedDate, note: "" },
    paid: true,
    remainingAmount: 0,
    replayed: false,
  });

  assert.deepEqual(await database.queryAll("SELECT * FROM contracts WHERE user_id = ? ORDER BY id", [userId]), contractsBefore);
  assert.deepEqual(await database.queryAll("SELECT * FROM payments WHERE id <> ? ORDER BY id", ["target-installment"]), otherInstallmentsBefore);
  assert.deepEqual(await database.queryAll("SELECT * FROM payment_collections WHERE id <> ? ORDER BY id", ["new-receipt"]), receiptsBefore);
  const state = await contractService.readState(userId);
  const payment = state.payments.find((item) => item.id === "target-installment");
  assert.equal(payment.receivedAmount, 25_000);
  assert.equal(payment.collectionRecorded, true);
  assert.equal(payment.paidDate, receivedDate);
  assert.equal(payment.collections.length, 2);
});

test("concurrent retries record one receipt and competing stale writes cannot overwrite it", async () => {
  const userId = "concurrent-account";
  await insertAccount(userId);
  await insertContract(userId, "concurrent-contract", 100);
  const paymentId = "concurrent-installment";
  await insertInstallment("concurrent-contract", paymentId, 100);
  const previous = await contractService.readState(userId);

  const input = receipt("original-receipt", paymentId, 30);
  const firstAttempts = await Promise.all([
    contractMapper.recordCollection(input, userId),
    contractMapper.recordCollection(input, userId),
  ]);
  assert.deepEqual(firstAttempts.map(({ replayed }) => replayed).sort(), [false, true]);
  assert.ok(firstAttempts.every(({ revision, remainingAmount }) => revision === 1 && remainingAmount === 70));

  const competingResults = await Promise.all([
    contractMapper.recordCollection(receipt("competing-first", paymentId, 10, 1), userId),
    contractMapper.recordCollection(receipt("competing-second", paymentId, 10, 1), userId),
  ]);
  assert.equal(competingResults.filter(({ receipt: saved }) => saved).length, 1);
  assert.deepEqual(competingResults.find(({ conflict }) => conflict), { conflict: true, revision: 2 });
  assert.deepEqual(await contractMapper.writeState({ ...previous, revision: 0 }, userId), { conflict: true, revision: 2 });

  const retry = await contractMapper.recordCollection(input, userId);
  assert.equal(retry.replayed, true);
  assert.equal(retry.revision, 2);
  await assert.rejects(contractMapper.recordCollection({ ...input, amount: 31 }, userId), { statusCode: 409 });
  const final = await contractService.readState(userId);
  assert.equal(final.revision, 2);
  assert.equal(final.payments[0].receivedAmount, 40);
  assert.deepEqual(final.payments[0].collections.map(({ amount }) => amount).sort((a, b) => a - b), [10, 30]);
});

test("enforces installment ownership, date and cent precision, and explicit overpayment confirmation", async () => {
  const userId = "validation-account";
  await insertAccount(userId);
  await insertAccount("other-account");
  await insertContract(userId, "validation-contract", 0.57);
  await insertContract(userId, "removed-contract", 100, "2026-11-01");
  await insertContract("other-account", "foreign-contract", 100);
  const paymentId = "validation-installment";
  await insertInstallment("validation-contract", paymentId, 0.57);
  await insertInstallment("removed-contract", "removed-installment", 100);
  await insertInstallment("foreign-contract", "foreign-installment", 100);

  for (const paymentId of ["missing-installment", "removed-installment", "foreign-installment"]) {
    await assert.rejects(contractMapper.recordCollection(receipt("denied-receipt", paymentId, 1), userId), { statusCode: 404 });
  }
  for (const amount of [0, -0.01, 0.105]) {
    await assert.rejects(contractMapper.recordCollection(receipt("invalid-amount", paymentId, amount), userId), { statusCode: 400 });
  }
  for (const receivedDate of ["", "2026-02-30"]) {
    await assert.rejects(
      contractMapper.recordCollection({ ...receipt("invalid-date", paymentId, 0.29), receivedDate }, userId),
      { statusCode: 400 }
    );
  }

  const partial = await contractMapper.recordCollection(receipt("partial-receipt", paymentId, 0.29), userId);
  assert.equal(partial.revision, 1);
  assert.equal(partial.paid, false);
  assert.equal(partial.remainingAmount, 0.28);

  const excess = receipt("overpayment", paymentId, 0.29, 1);
  await assert.rejects(contractMapper.recordCollection(excess, userId), { statusCode: 400 });
  const confirmed = await contractMapper.recordCollection({ ...excess, allowOverpayment: true }, userId);
  assert.equal(confirmed.revision, 2);
  assert.equal(confirmed.paid, true);
  assert.equal(confirmed.remainingAmount, 0);
  const final = await contractService.readState(userId);
  assert.equal(final.payments[0].receivedAmount, 0.58);
  assert.equal(final.payments[0].collections.length, 2);
  const other = await contractService.readState("other-account");
  assert.equal(other.revision, 0);
  assert.equal(other.payments[0].collections.length, 0);
});