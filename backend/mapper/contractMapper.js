const database = require("../config/database");
const stateRevisionMapper = require("./stateRevisionMapper");
const auditLogMapper = require("./auditLogMapper");
const { cryptoId } = require("../utils/cryptoUtil");

async function readState(userId) {
  const contracts = await database.queryAll(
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

  const payments = await database.queryAll(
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

  const collectionRows = await database.queryAll(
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

async function writeState(raw, userId) {
  const contracts = Array.isArray(raw.contracts) ? raw.contracts : [];
  const payments = Array.isArray(raw.payments) ? raw.payments : [];
  const clientRevision = raw.revision === undefined || raw.revision === null ? null : Number(raw.revision);
  return writeDirectState(contracts, payments, userId, clientRevision);
}

async function writeDirectState(contracts, payments, userId, clientRevision) {
  return database.withTransaction(async (tx) => {
    const current = await stateRevisionMapper.lockRevision(tx, userId);
    if (clientRevision !== null && clientRevision !== current) {
      return { conflict: true, revision: current };
    }

    if (database.isMysql) {
      await tx.run("DELETE FROM contracts WHERE user_id = ?", [userId]);
    } else {
      await tx.run("DELETE FROM payments WHERE contract_id IN (SELECT id FROM contracts WHERE user_id = ?)", [userId]);
      await tx.run("DELETE FROM contracts WHERE user_id = ?", [userId]);
    }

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
  const paid = planned > 0 && received + 0.005 >= planned;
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
  const fallbackDate = normalizeDate(payment.paidDate) || normalizeDate(payment.dueDate) || "";
  const planned = Number(payment.amount || 0);
  const raw = Array.isArray(payment.collections) ? payment.collections : [];
  const list = raw
    .map((item) => ({
      id: String(item.id || cryptoId()),
      amount: Number(item.amount || 0),
      receivedDate: normalizeDate(item.receivedDate) || fallbackDate,
      note: String(item.note || ""),
    }))
    .filter((item) => item.amount > 0 && item.receivedDate);
  if (list.length > 0) return list;
  if (payment.paid && planned > 0 && fallbackDate) {
    return [{ id: `${paymentId}_collection`, amount: planned, receivedDate: fallbackDate, note: String(payment.note || "") }];
  }
  return [];
}

function normalizeDate(value) {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

function sumMoney(values) {
  return values.reduce((total, value) => total + Math.round(Number(value || 0) * 100), 0) / 100;
}

module.exports = { countContracts, migrateLegacyOwners, readState, writeState };