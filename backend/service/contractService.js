const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const { cryptoId } = require("../utils/cryptoUtil");
const { DATA_DIR, DB_PATH, DEFAULT_USER_ID } = require("../config/appConfig");
const database = require("../config/database");
const contractMapper = require("../mapper/contractMapper");
const stateRevisionMapper = require("../mapper/stateRevisionMapper");

async function initContractData() {
  await contractMapper.migrateLegacyOwners(DEFAULT_USER_ID);
  await seedDatabase();
}

async function readState(userId) {
  return database.withReadSnapshot(async (snapshot) => {
    const state = await contractMapper.readState(userId, snapshot);
    const revision = await stateRevisionMapper.getRevision(userId, snapshot);
    return { ...state, revision };
  });
}

async function writeState(raw, userId) {
  return contractMapper.writeState(raw, userId);
}

async function recordCollection(raw, userId) {
  return contractMapper.recordCollection(raw, userId);
}

async function deleteContract(contractId, raw, userId) {
  return contractMapper.deleteContract(contractId, raw, userId);
}

async function createUserDatabaseExport(user) {
  const exportPath = path.join(DATA_DIR, `contract-manager-${user.username}-${cryptoId()}.sqlite`);
  let exportDb;
  try {
    exportDb = new DatabaseSync(exportPath);
    exportDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE contracts (
        id TEXT PRIMARY KEY,
        no TEXT NOT NULL,
        company TEXT NOT NULL,
        project TEXT NOT NULL,
        signed_date TEXT,
        amount REAL NOT NULL DEFAULT 0,
        pay_by_ratio INTEGER NOT NULL DEFAULT 1,
        total_installments INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE payments (
        id TEXT PRIMARY KEY,
        contract_id TEXT NOT NULL,
        installment_no INTEGER NOT NULL,
        type TEXT,
        ratio TEXT,
        amount REAL NOT NULL DEFAULT 0,
        paid INTEGER NOT NULL DEFAULT 0,
        due_date TEXT,
        paid_date TEXT,
        collection_recorded INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE
      );
      CREATE TABLE payment_collections (
        id TEXT PRIMARY KEY,
        payment_id TEXT NOT NULL,
        contract_id TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        received_date TEXT,
        note TEXT,
        FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE,
        FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE
      );
    `);

    const state = await readState(user.id);
    const insertContract = exportDb.prepare(`
      INSERT INTO contracts (id, no, company, project, signed_date, amount, pay_by_ratio, total_installments)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertPayment = exportDb.prepare(`
      INSERT INTO payments (id, contract_id, installment_no, type, ratio, amount, paid, due_date, paid_date, collection_recorded, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertCollection = exportDb.prepare(`
      INSERT INTO payment_collections (id, payment_id, contract_id, amount, received_date, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const contract of state.contracts) {
      insertContract.run(
        contract.id, contract.no, contract.company, contract.project, contract.signedDate,
        contract.amount, contract.payByRatio ? 1 : 0, contract.totalInstallments
      );
    }
    for (const payment of state.payments) {
      insertPayment.run(
        payment.id, payment.contractId, payment.installmentNo, payment.type, payment.ratio,
        payment.amount, payment.paid ? 1 : 0, payment.dueDate, payment.paidDate,
        payment.collectionRecorded ? 1 : 0, payment.note
      );
      for (const collection of payment.collections || []) {
        insertCollection.run(
          collection.id,
          payment.id,
          payment.contractId,
          collection.amount,
          collection.receivedDate,
          collection.note || ""
        );
      }
    }
    exportDb.close();
    exportDb = null;

    return {
      filename: `contract-manager-${user.username}-${new Date().toISOString().slice(0, 10)}.sqlite`,
      path: exportPath,
    };
  } catch (error) {
    if (exportDb) {
      try { exportDb.close(); } catch {}
    }
    try { fs.rmSync(exportPath, { force: true }); } catch {}
    throw error;
  }
}

async function seedDatabase() {
  if ((await contractMapper.countContracts()) > 0) return;
  const imported = loadImportedData();
  if (imported.contracts.length) await contractMapper.writeState({ ...imported, revision: 0 }, DEFAULT_USER_ID);
}

function loadImportedData() {
  const file = path.join(__dirname, "../import-data.js");
  if (!fs.existsSync(file)) return { contracts: [], payments: [] };
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: "import-data.js" });
  const imported = sandbox.window.__CONTRACT_IMPORT__ || {};
  return {
    contracts: Array.isArray(imported.contracts) ? imported.contracts : [],
    payments: Array.isArray(imported.payments) ? imported.payments : [],
  };
}

module.exports = { createUserDatabaseExport, deleteContract, initContractData, readState, recordCollection, writeState };
