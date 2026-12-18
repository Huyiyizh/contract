const database = require("../config/database");
const stateRevisionMapper = require("./stateRevisionMapper");
const auditLogMapper = require("./auditLogMapper");
const { cryptoId } = require("../utils/cryptoUtil");

async function readState(userId, reader = null) {
  const queryAll = reader ? reader.all : database.queryAll;
  const contracts = await queryAll(
    database.isMysql
      ? `SELECT id, no, company, project,
                DATE_FORMAT(signed_date, '%Y-%m-%d') AS signedDate,
                amount, pay_by_ratio AS payByRatio, total_installments AS totalInstallments
         FROM contracts
         WHERE user_id = ? AND deleted_at IS NULL
         ORDER BY signed_date DESC, no ASC`
      : `SELECT id, no, company, project, signed_date AS signedDate, amount,
                pay_by_ratio AS payByRatio, total_installments AS totalInstallments
         FROM contracts
         WHERE user_id = ? AND deleted_at IS NULL
         ORDER BY signed_date DESC, no ASC`,
    [userId]
  );

  const payments = await queryAll(
    database.isMysql
      ? `SELECT p.id, p.contract_id AS contractId, p.installment_no AS installmentNo,
                p.type, p.ratio, p.amount, p.paid,
                DATE_FORMAT(p.due_date, '%Y-%m-%d') AS dueDate,
                DATE_FORMAT(p.paid_date, '%Y-%m-%d') AS paidDate,
                p.collection_recorded AS collectionRecorded, p.note
         FROM payments p
         INNER JOIN contracts c ON c.id = p.contract_id
         WHERE c.user_id = ? AND c.deleted_at IS NULL
         ORDER BY p.contract_id ASC, p.installment_no ASC`
      : `SELECT p.id, p.contract_id AS contractId, p.installment_no AS installmentNo,
                p.type, p.ratio, p.amount, p.paid, p.due_date AS dueDate,
                p.paid_date AS paidDate, p.collection_recorded AS collectionRecorded, p.note
         FROM payments p
         INNER JOIN contracts c ON c.id = p.contract_id
         WHERE c.user_id = ? AND c.deleted_at IS NULL
         ORDER BY p.contract_id ASC, p.installment_no ASC`,
    [userId]
  );

  const collectionRows = await queryAll(
    database.isMysql
      ? `SELECT pc.id, pc.payment_id AS paymentId, pc.contract_id AS contractId,
                pc.amount, DATE_FORMAT(pc.received_date, '%Y-%m-%d') AS receivedDate, pc.note
         FROM payment_collections pc
         INNER JOIN contracts c ON c.id = pc.contract_id
         WHERE c.user_id = ? AND c.deleted_at IS NULL
         ORDER BY pc.received_date ASC, pc.id ASC`
      : `SELECT pc.id, pc.payment_id AS paymentId, pc.contract_id AS contractId,
                pc.amount, pc.received_date AS receivedDate, pc.note
         FROM payment_collections pc
         INNER JOIN contracts c ON c.id = pc.contract_id
         WHERE c.user_id = ? AND c.deleted_at IS NULL
         ORDER BY pc.received_date ASC, pc.id ASC`,
    [userId]
  );

  const collectionsByPayment = new Map();
  for (const record of collectionRows) {
    const list = collectionsByPayment.get(record.paymentId) || [];
    list.push({
      id: String(record.id),
      amount: Number(record.amount || 0),
      receivedDate: normalizeDate(record.receivedDate),
      note: record.note || "",
    });
    collectionsByPayment.set(record.paymentId, list);
  }

  return {
    contracts: contracts.map((contract) => ({
      ...contract,
      signedDate: normalizeDate(contract.signedDate),
      payByRatio: Boolean(contract.payByRatio),
      totalInstallments: Number(contract.totalInstallments || 1),
      amount: Number(contract.amount || 0),
    })),
    payments: payments.map((payment) => {
      const planned = Number(payment.amount || 0);
      const list = collectionsByPayment.get(payment.id) || [];
      const hasLedger = list.length > 0;
      const ledgerReceived = sumMoney(list.map((item) => item.amount));
      const legacyPaid = Boolean(payment.paid);
      const paid = hasLedger ? planned > 0 && ledgerReceived + 0.005 >= planned : legacyPaid;
      const received = hasLedger ? ledgerReceived : legacyPaid ? planned : 0;
      const lastReceived = list.reduce((latest, item) => (item.receivedDate > latest ? item.receivedDate : latest), "");
      return {
        ...payment,
        dueDate: normalizeDate(payment.dueDate),
        paidDate: normalizeDate(payment.paidDate) || (paid ? lastReceived : ""),
        installmentNo: Number(payment.installmentNo || 1),
        amount: planned,
        paid,
        receivedAmount: received,
        collections: list,
        collectionRecorded: Boolean(payment.collectionRecorded),
      };
    }),
  };
}

async function recordCollection(raw, userId) {
  const { id, paymentId, amount, receivedDate, revision, allowOverpayment } = raw || {};
  if (![id, paymentId].every((value) => typeof value === "string" && value.length > 0 && value.length <= 64 && value === value.trim())) {
    throw validationError("Collection and payment IDs are required");
  }
  if (typeof amount !== "number") throw validationError("Collection amount is invalid");
  assertMoney(amount, "Collection amount", true);
  if (typeof receivedDate !== "string" || !receivedDate || !isValidDate(receivedDate)) {
    throw validationError("Collection date is invalid");
  }
  if (!Number.isSafeInteger(revision) || revision < 0) throw validationError("State revision is invalid");

  return database.withTransaction(async (tx) => {
    const current = await stateRevisionMapper.lockRevision(tx, userId);
    const payment = await tx.get(
      `SELECT p.id, p.contract_id AS contractId, p.amount, p.paid
         FROM payments p JOIN contracts c ON c.id = p.contract_id
        WHERE p.id = ? AND c.user_id = ? AND c.deleted_at IS NULL`,
      [paymentId, userId]
    );
    if (!payment || payment.id !== paymentId) throw validationError("Payment not found", 404);

    const existing = await tx.get(
      `SELECT id, payment_id AS paymentId, contract_id AS contractId, amount, received_date AS receivedDate, note
         FROM payment_collections WHERE id = ?`,
      [id]
    );
    if (existing && (
      existing.id !== id || existing.paymentId !== paymentId || existing.contractId !== payment.contractId ||
      Number(existing.amount) !== amount || normalizeDate(existing.receivedDate) !== receivedDate || existing.note
    )) {
      throw validationError("Collection ID is already in use", 409);
    }
    if (!existing && current !== revision) return { conflict: true, revision: current };

    const ledger = await tx.get(
      `SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS received, MAX(received_date) AS lastReceived
         FROM payment_collections WHERE payment_id = ? AND contract_id = ?`,
      [paymentId, payment.contractId]
    );
    const plannedCents = Math.round(Number(payment.amount) * 100);
    const receivedCents = Math.round(Number(ledger.received) * 100);
    const remainingCents = Math.max(plannedCents - receivedCents, 0);
    const receipt = { id, amount, receivedDate, note: "" };
    const alreadyPaid = Number(ledger.count) > 0 ? plannedCents > 0 && remainingCents === 0 : Boolean(payment.paid);
    if (existing) {
      return { revision: current, receipt, paid: alreadyPaid, remainingAmount: remainingCents / 100, replayed: true };
    }
    if (alreadyPaid) {
      throw validationError("Payment is already fully received", 409);
    }
    const amountCents = Math.round(amount * 100);
    if (amountCents > remainingCents && allowOverpayment !== true) {
      throw validationError("Confirm the amount above the outstanding balance", 400);
    }
    if (await tx.get("SELECT id FROM payments WHERE id = ?", [id])) {
      throw validationError("Collection ID is already in use", 409);
    }

    const remainingAmount = Math.max(remainingCents - amountCents, 0) / 100;
    const paid = plannedCents > 0 && remainingAmount === 0;
    const previousDate = normalizeDate(ledger.lastReceived);
    const paidDate = paid ? (receivedDate > previousDate ? receivedDate : previousDate) : null;
    await tx.run(
      `INSERT INTO payment_collections (id, payment_id, contract_id, amount, received_date, note)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, paymentId, payment.contractId, amount, receivedDate, receipt.note]
    );
    await tx.run("UPDATE payments SET paid = ?, paid_date = ?, collection_recorded = 1 WHERE id = ?", [paid ? 1 : 0, paidDate, paymentId]);
    const nextRevision = current + 1;
    await stateRevisionMapper.setRevision(tx, userId, nextRevision);
    await auditLogMapper.record(tx, userId, "record_collection", "payment_collection", id, { paymentId, amount, receivedDate });
    return { revision: nextRevision, receipt, paid, remainingAmount, replayed: false };
  });
}

async function deleteContract(contractId, raw, userId) {
  if (typeof contractId !== "string" || !contractId || contractId.length > 64 || contractId !== contractId.trim()) {
    throw validationError("Contract ID is invalid");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      !Number.isSafeInteger(raw.revision) || raw.revision < 0) {
    throw validationError("State revision is invalid");
  }

  return database.withTransaction(async (tx) => {
    const current = await stateRevisionMapper.lockRevision(tx, userId);
    const contract = await tx.get(
      "SELECT id FROM contracts WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
      [contractId, userId]
    );
    if (!contract || contract.id !== contractId) throw validationError("Contract not found", 404);
    if (raw.revision !== current) return { conflict: true, revision: current };

    // Older databases may have foreign keys without cascading deletes. Remove
    // children explicitly, within the same transaction, before their parent.
    await tx.run(
      `DELETE FROM payment_collections
        WHERE contract_id = ? OR payment_id IN (SELECT id FROM payments WHERE contract_id = ?)`,
      [contractId, contractId]
    );
    await tx.run("DELETE FROM payments WHERE contract_id = ?", [contractId]);
    await tx.run("DELETE FROM contracts WHERE id = ? AND user_id = ? AND deleted_at IS NULL", [contractId, userId]);

    const revision = current + 1;
    await stateRevisionMapper.setRevision(tx, userId, revision);
    await auditLogMapper.record(tx, userId, "delete_contract", "contract", contractId, { revision });
    return { contractId, revision };
  });
}

async function writeState(raw, userId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw validationError("State body must be an object");
  if (raw.revision === undefined || raw.revision === null) throw validationError("State revision is required");
  if (!Array.isArray(raw.contracts) || !Array.isArray(raw.payments)) {
    throw validationError("Contracts and payments must be arrays");
  }
  const contracts = raw.contracts;
  const payments = raw.payments;
  const clientRevision = raw.revision === undefined || raw.revision === null ? null : Number(raw.revision);
  if (clientRevision !== null && (!Number.isSafeInteger(clientRevision) || clientRevision < 0)) {
    throw validationError("State revision is invalid");
  }
  validateState(contracts, payments);
  return writeDirectState(contracts, payments, userId, clientRevision);
}

async function writeDirectState(contracts, payments, userId, clientRevision) {
  return database.withTransaction(async (tx) => {
    const current = await stateRevisionMapper.lockRevision(tx, userId);
    if (clientRevision !== null && clientRevision !== current) {
      return { conflict: true, revision: current };
    }

    await assertRecordOwnership(tx, contracts, payments, userId);

    // Only the active records are part of the client's snapshot. Archived
    // records remain in storage, and explicit child deletes also support older
    // schemas whose foreign keys do not cascade.
    await tx.run(
      `DELETE FROM payment_collections
        WHERE contract_id IN (SELECT id FROM contracts WHERE user_id = ? AND deleted_at IS NULL)
           OR payment_id IN (
             SELECT p.id FROM payments p INNER JOIN contracts c ON c.id = p.contract_id
              WHERE c.user_id = ? AND c.deleted_at IS NULL
           )`,
      [userId, userId]
    );
    await tx.run(
      "DELETE FROM payments WHERE contract_id IN (SELECT id FROM contracts WHERE user_id = ? AND deleted_at IS NULL)",
      [userId]
    );
    await tx.run("DELETE FROM contracts WHERE user_id = ? AND deleted_at IS NULL", [userId]);

    for (const contract of contracts) {
      await tx.run(
        database.isMysql
          ? `INSERT INTO contracts
               (id, user_id, no, company, project, signed_date, amount, pay_by_ratio, total_installments)
             VALUES (?, ?, ?, ?, ?, NULLIF(?, ''), ?, ?, ?)`
          : `INSERT INTO contracts
               (id, user_id, no, company, project, signed_date, amount, pay_by_ratio, total_installments)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        contractValues(contract, userId)
      );
    }

    for (const payment of payments) {
      const paymentId = String(payment.id || cryptoId());
      const collections = collectionsForPayment(payment, paymentId);
      await tx.run(
        database.isMysql
          ? `INSERT INTO payments
               (id, contract_id, installment_no, type, ratio, amount, paid, due_date, paid_date, collection_recorded, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULLIF(?, ''), NULLIF(?, ''), ?, ?)`
          : `INSERT INTO payments
               (id, contract_id, installment_no, type, ratio, amount, paid, due_date, paid_date, collection_recorded, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        paymentValues(payment, paymentId, collections)
      );
      for (const collection of collections) {
        await tx.run(
          database.isMysql
            ? `INSERT INTO payment_collections
                 (id, payment_id, contract_id, amount, received_date, note)
               VALUES (?, ?, ?, ?, NULLIF(?, ''), ?)`
            : `INSERT INTO payment_collections
                 (id, payment_id, contract_id, amount, received_date, note)
               VALUES (?, ?, ?, ?, ?, ?)`,
          [collection.id, paymentId, String(payment.contractId || ""), collection.amount, collection.receivedDate, collection.note]
        );
      }
    }

    const next = current + 1;
    await stateRevisionMapper.setRevision(tx, userId, next);
    await auditLogMapper.record(tx, userId, "save_state", "contract", null, {
      contracts: contracts.length,
      payments: payments.length,
      revision: next,
    });
    return { revision: next };
  });
}

async function assertRecordOwnership(tx, contracts, payments, userId) {
  const contractIds = contracts.map((contract) => String(contract.id));
  const paymentIds = payments.map((payment) => String(payment.id));
  const collectionIds = payments.flatMap((payment) =>
    Array.isArray(payment.collections) ? payment.collections.map((collection) => String(collection.id)) : []
  );

  if (contractIds.length) {
    const rows = await tx.all(
      `SELECT id, user_id, deleted_at FROM contracts WHERE id IN (${contractIds.map(() => "?").join(",")})`,
      contractIds
    );
    if (rows.some((row) => String(row.user_id) !== String(userId))) {
      throw validationError("One or more contracts do not belong to the current user");
    }
    if (rows.some((row) => row.deleted_at != null)) throw validationError("Archived contracts cannot be overwritten");
  }

  if (paymentIds.length) {
    const rows = await tx.all(
      `SELECT p.id, c.user_id, c.deleted_at
         FROM payments p
         INNER JOIN contracts c ON c.id = p.contract_id
        WHERE p.id IN (${paymentIds.map(() => "?").join(",")})`,
      paymentIds
    );
    if (rows.some((row) => String(row.user_id) !== String(userId))) {
      throw validationError("One or more payments do not belong to the current user");
    }
    if (rows.some((row) => row.deleted_at != null)) throw validationError("Archived payments cannot be overwritten");
  }

  if (collectionIds.length) {
    const rows = await tx.all(
      `SELECT pc.id, c.user_id, c.deleted_at
         FROM payment_collections pc
         INNER JOIN contracts c ON c.id = pc.contract_id
        WHERE pc.id IN (${collectionIds.map(() => "?").join(",")})`,
      collectionIds
    );
    if (rows.some((row) => String(row.user_id) !== String(userId))) {
      throw validationError("One or more collections do not belong to the current user");
    }
    if (rows.some((row) => row.deleted_at != null)) throw validationError("Archived collections cannot be overwritten");
  }
}

async function countContracts() {
  const row = await database.queryOne("SELECT COUNT(*) AS count FROM contracts");
  return Number(row?.count || 0);
}

async function migrateLegacyOwners(defaultUserId) {
  if (database.isMysql) return;
  await database.execute("UPDATE contracts SET user_id = ? WHERE user_id IS NULL OR user_id = ''", [defaultUserId]);
  await database.execute("UPDATE contracts SET user_id = ? WHERE user_id = ?", [defaultUserId, "user_admin"]);
}

function contractValues(contract, userId) {
  return [
    String(contract.id || cryptoId()),
    userId,
    String(contract.no || ""),
    String(contract.company || ""),
    String(contract.project || ""),
    normalizeDate(contract.signedDate),
    Number(contract.amount || 0),
    contract.payByRatio ? 1 : 0,
    Number(contract.totalInstallments || 1),
  ];
}

function paymentValues(payment, paymentId, collections) {
  const id = paymentId || String(payment.id || cryptoId());
  const list = Array.isArray(collections) ? collections : [];
  const planned = Number(payment.amount || 0);
  const received = sumMoney(list.map((item) => item.amount));
  const paid = list.length > 0 ? planned > 0 && received + 0.005 >= planned : Boolean(payment.paid);
  const lastReceived = list.reduce((latest, item) => (item.receivedDate > latest ? item.receivedDate : latest), "");
  const paidDate = paid ? lastReceived || normalizeDate(payment.paidDate) : "";
  return [
    id,
    String(payment.contractId || ""),
    Number(payment.installmentNo || 1),
    String(payment.type || ""),
    String(payment.ratio || ""),
    planned,
    paid ? 1 : 0,
    normalizeDate(payment.dueDate),
    paidDate,
    payment.collectionRecorded ? 1 : 0,
    String(payment.note || ""),
  ];
}

function collectionsForPayment(payment, paymentId) {
  const legacyReceivedDate = normalizeDate(payment.paidDate);
  const planned = Number(payment.amount || 0);
  const raw = Array.isArray(payment.collections) ? payment.collections : [];
  const list = raw
    .map((item) => ({
      id: String(item.id || cryptoId()),
      amount: Number(item.amount || 0),
      receivedDate: normalizeDate(item.receivedDate),
      note: String(item.note || ""),
    }))
    .filter((item) => item.amount > 0 && item.receivedDate);
  if (list.length > 0) return list;
  if (payment.paid && planned > 0 && legacyReceivedDate) {
    return [{ id: cryptoId(), amount: planned, receivedDate: legacyReceivedDate, note: String(payment.note || "") }];
  }
  return [];
}

function validateState(contracts, payments) {
  if (contracts.length > 10_000 || payments.length > 50_000) {
    throw validationError("State contains too many records");
  }

  const contractIds = new Set();
  for (const contract of contracts) {
    const id = String(contract?.id || "").trim();
    if (!id || id.length > 64 || contractIds.has(id)) throw validationError("Contract ids must be unique");
    contractIds.add(id);
    if (!String(contract.no || "").trim() || String(contract.no).length > 255) throw validationError("Contract number is invalid");
    if (!String(contract.company || "").trim() || String(contract.company).length > 255) throw validationError("Company is invalid");
    if (!String(contract.project || "").trim() || String(contract.project).length > 500) throw validationError("Project is invalid");
    assertMoney(contract.amount, "Contract amount");
    if (!isValidDate(contract.signedDate)) throw validationError("Signed date is invalid");
    const totalInstallments = Number(contract.totalInstallments || 1);
    if (!Number.isInteger(totalInstallments) || totalInstallments < 1 || totalInstallments > 1000) {
      throw validationError("Installment count is invalid");
    }
  }

  const paymentIds = new Set();
  const allPaymentIds = payments.map((payment) => String(payment?.id || "").trim()).filter(Boolean);
  const allPaymentIdSet = new Set(allPaymentIds);
  if (allPaymentIds.length !== new Set(allPaymentIds).size) throw validationError("Payment ids must be unique");
  const collectionIds = new Set();
  const installmentNumbers = new Map();
  for (const payment of payments) {
    const paymentId = String(payment?.id || "").trim();
    const contractId = String(payment?.contractId || "").trim();
    if (!paymentId || paymentId.length > 64 || paymentIds.has(paymentId)) throw validationError("Payment ids must be unique");
    if (!contractIds.has(contractId)) throw validationError("Payment must belong to a submitted contract");
    paymentIds.add(paymentId);
    const installmentNo = Number(payment.installmentNo || 1);
    if (!Number.isInteger(installmentNo) || installmentNo < 1 || installmentNo > 1000) throw validationError("Installment number is invalid");
    const numbers = installmentNumbers.get(contractId) || new Set();
    if (numbers.has(installmentNo)) throw validationError("Installment numbers must be unique per contract");
    numbers.add(installmentNo);
    installmentNumbers.set(contractId, numbers);
    assertMoney(payment.amount, "Payment amount");
    if (!isValidDate(payment.dueDate) || !isValidDate(payment.paidDate)) throw validationError("Payment date is invalid");
    if (String(payment.note || "").length > 5000) throw validationError("Payment note is too long");

    const collections = Array.isArray(payment.collections) ? payment.collections : [];
    for (const collection of collections) {
      const collectionId = String(collection?.id || "").trim();
      if (!collectionId || collectionId.length > 64 || collectionIds.has(collectionId) || allPaymentIdSet.has(collectionId)) {
        throw validationError("Collection ids must be unique");
      }
      collectionIds.add(collectionId);
      assertMoney(collection.amount, "Collection amount", true);
      if (typeof collection.receivedDate !== "string" || !collection.receivedDate || !isValidDate(collection.receivedDate)) {
        throw validationError("Collection date is invalid");
      }
      if (String(collection.note || "").length > 5000) throw validationError("Collection note is too long");
    }
  }
}

function assertMoney(value, label, positive = false) {
  const number = Number(value);
  const text = String(value ?? 0).trim();
  if (!text || !Number.isFinite(number) || number < 0 || (positive && number <= 0) || number > 1_000_000_000_000) {
    throw validationError(`${label} is invalid`);
  }
  // Validate decimal places as text: float equality (e.g. 19.99 * 100) is not
  // exact in binary and wrongly rejected legitimate two-decimal amounts.
  const match = /^\d+(?:\.(\d+))?$/.exec(text);
  if (!match || /[1-9]/.test((match[1] || "").slice(2))) {
    throw validationError(`${label} has too many decimal places`);
  }
}

function isValidDate(value) {
  if (value === null || value === undefined || value === "") return true;
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function validationError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeDate(value) {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

function sumMoney(values) {
  return values.reduce((total, value) => total + Math.round(Number(value || 0) * 100), 0) / 100;
}

module.exports = { countContracts, deleteContract, migrateLegacyOwners, readState, recordCollection, writeState };
