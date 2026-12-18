const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
function frontendFunction(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.notEqual(start, -1, `${name} must exist in the frontend source`);
  const rest = source.slice(start);
  const next = rest.search(/\n(?:async )?function [A-Za-z_$][\w$]*\(/);
  return next < 0 ? rest : rest.slice(0, next);
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => structuredClone(body) };
}
const plain = (value) => JSON.parse(JSON.stringify(value));
async function tick() { await new Promise((done) => setImmediate(done)); }

const mathFunctions = [
  "findContract", "paymentsFor", "receivedFor", "remainingFor", "sum", "paidAmountForContract",
  "receiptsFor", "recomputePayment", "isContractFullyPaid", "pendingAmountForContract", "actualCollectionDate",
  "paymentStatus", "isOverdue", "overdueDays", "pendingDueStatus", "isUpcoming", "isMonthReceivable",
  "currentMonthEndString", "dashboardDetailConfig", "contractDetailSummaryRow", "receiptDetailRow",
  "paymentDetailRow", "makeDashboardDetailRow", "companyStats", "companyRankRows", "sortByInitialAsc",
  "escapeHtml", "escapeAttribute", "money", "moneyExact", "formatDate", "getYear",
  "collectionPaymentsForCompany", "renderCollectionCompanyOptions",
];
function businessApp({ dueDate = "2026-12-20", amount = 100, received = 30 } = {}) {
  const state = {
    contracts: [{ id: "contract", no: "NO-1", company: "Company", project: "Project", amount, signedDate: "2026-12-01", totalInstallments: 1 }],
    payments: [{ id: "payment", contractId: "contract", installmentNo: 1, type: "全款", amount, dueDate,
      paid: received >= amount, receivedAmount: received, collections: received > 0 ? [{ id: "receipt", amount: received, receivedDate: "2026-12-15", note: "" }] : [] }],
  };
  const context = {
    initialState: state,
    els: { collectionCompany: { value: "Company", innerHTML: "" } },
    renderCollectionPaymentOptions: () => {},
  };
  vm.createContext(context);
  vm.runInContext(`
    const state = initialState;
    const currentCalendarYear = 2026;
    const dashboardYears = { annual: 2026, monthly: 2026 };
    const todayString = () => "2026-12-18";
    ${mathFunctions.map(frontendFunction).join("\n")}
    globalThis.app = { state, dashboardDetailConfig, remainingFor, isUpcoming, isMonthReceivable, paymentStatus,
      collectionPaymentsForCompany, renderCollectionCompanyOptions, isContractFullyPaid, companyStats, pendingAmountForContract };
  `, context);
  return { ...context.app, context };
}

test("receivable dialog rows show the outstanding balance after partial receipts", () => {
  const app = businessApp();
  for (const type of ["pending", "upcoming", "monthReceivable"]) {
    const config = app.dashboardDetailConfig(type);
    assert.equal(config.rows.length, 1);
    assert.equal(config.rows[0].sortValues.amount, 70, type);
    assert.equal(config.rows[0].sortValues.status, "部分回款", type);
    assert.equal(config.headers.find(({ key }) => key === "amount").label, "剩余应收");
  }
  assert.equal(app.dashboardDetailConfig("paid").rows[0].sortValues.amount, 30);
  assert.equal(app.dashboardDetailConfig("annualPaid", { year: 2026 }).rows[0].sortValues.amount, 30);
  assert.equal(app.dashboardDetailConfig("monthly", { year: 2026, month: 12 }).rows[0].sortValues.amount, 30);
  assert.equal(app.dashboardDetailConfig("total").rows[0].sortValues.amount, 100);
});

test("overdue dialog shows the remaining balance and the partial-payment status", () => {
  const app = businessApp({ dueDate: "2026-12-10" });
  const config = app.dashboardDetailConfig("overdue");
  assert.equal(config.rows[0].sortValues.amount, 70);
  assert.equal(config.rows[0].sortValues.status, "部分回款・逾期 8 天");
  assert.equal(config.rows[0].sortValues.amount, app.remainingFor(app.state.payments[0]));
});

test("future 30-day receivables include today through day 30 and exclude overdue and day 31", () => {
  const app = businessApp();
  for (const [dueDate, expected] of [["2026-12-17", false], ["2026-12-18", true], ["2027-01-17", true], ["2027-01-18", false], ["", false]]) {
    assert.equal(app.isUpcoming({ dueDate, paid: false }), expected, dueDate);
  }
  assert.equal(app.isUpcoming({ dueDate: "2026-12-20", paid: true }), false);
  app.state.payments[0].dueDate = "2026-12-17";
  assert.equal(app.dashboardDetailConfig("upcoming").rows.length, 0);
  assert.equal(app.dashboardDetailConfig("overdue").rows.length, 1);
});

test("an overpayment on one installment does not hide another unpaid installment from collection entry", () => {
  const app = businessApp({ received: 100 });
  app.state.payments[0].amount = 50;
  app.state.payments.push({ id: "unpaid", contractId: "contract", installmentNo: 2, amount: 50, paid: false, dueDate: "2026-12-31", receivedAmount: 0, collections: [] });
  assert.equal(app.isContractFullyPaid(app.state.contracts[0]), true);
  const available = app.collectionPaymentsForCompany("Company");
  assert.deepEqual(Array.from(available, ({ id }) => id), ["unpaid"]);
  app.renderCollectionCompanyOptions();
  assert.match(app.context.els.collectionCompany.innerHTML, /value="Company"/);
});

function saveApp({ replies = [], token = "account-a", migration = false, reload } = {}) {
  const input = (value) => ({ value });
  const rowFields = {
    ".payment-paid": input("false"), ".payment-due": input("2026-12-31"), ".payment-amount": input("100"),
    ".payment-type": input("全款"), ".payment-ratio": input("100"), ".payment-note": input(""),
  };
  const row = { dataset: { paymentId: "payment-a" }, querySelector: (selector) => rowFields[selector] };
  const button = { disabled: false, textContent: "保存合同" };
  const calls = [];
  const toasts = [];
  const events = [];
  const reloads = [];
  const context = {
    initialToken: token, initialMigration: migration, structuredClone,
    document: { querySelector: () => button },
    els: { form: { reportValidity: () => true }, paymentEditorRows: { querySelectorAll: (selector) => selector === ".payment-row" ? [row] : [rowFields[".payment-type"]] } },
    fields: { contractId: input("contract-a"), contractNo: input("A"), companyName: input("Account A"), projectName: input("Project A"),
      signedDate: input("2026-12-01"), contractAmount: input("100"), payByRatio: input("true"), totalInstallments: input("1") },
    renderAll: () => events.push("render"), switchView: () => events.push("switchView"), showToast: (message) => toasts.push(message),
    syncRatioMode: () => {}, recalcPaymentRows: () => {}, console: { error: () => events.push("error") },
    reloadStateAfterConflict: async (options) => { events.push("reload"); reloads.push(plain(options)); return reload ? reload(context) : true; },
    fetch: async (url, options) => {
      calls.push({ path: new URL(url).pathname, ...options });
      assert.ok(replies.length, "Unexpected additional request");
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply() : reply;
    },
  };
  vm.createContext(context);
  const names = ["cloneState", "restoreState", "persistState", "persistGeneratedContractNumbersIfNeeded", "apiFetch", "recomputePayment", "saveContractWithPayments", "normalizePaymentType", "needsGeneratedContractNumber"];
  vm.runInContext(`
    const API_BASE = "http://contract.test";
    const PAYMENT_TYPES = ["全款"];
    let authToken = initialToken;
    let stateRevision = 5;
    let contractNumberMigrationPending = initialMigration;
    const state = {
      contracts: [{ id: "contract-a", no: "A", company: "Account A", project: "Project A", amount: 100 }],
      payments: [{ id: "payment-a", contractId: "contract-a", amount: 100, collections: [] }],
    };
    const createId = () => "created-id";
    const todayString = () => "2026-12-18";
    function handleLoggedOut() { authToken = ""; stateRevision = null; state.contracts = []; state.payments = []; }
    ${names.map(frontendFunction).join("\n")}
    globalThis.app = {
      save: saveContractWithPayments, persist: persistState, migrate: persistGeneratedContractNumbersIfNeeded,
      inspect: () => ({ authToken, stateRevision, state, contractNumberMigrationPending }),
      changeAccount: (nextToken = "account-b") => {
        authToken = nextToken; stateRevision = nextToken ? 100 : null;
        state.contracts = nextToken ? [{ id: "contract-b", company: "Account B" }] : []; state.payments = [];
        contractNumberMigrationPending = true;
      },
    };
  `, context);
  return { ...context.app, inspect: () => plain(context.app.inspect()), calls, toasts, events, reloads, context, button };
}

test("late contract save failures cannot restore the previous account's contracts into a new account", async (t) => {
  for (const nextToken of ["account-b", ""]) {
    await t.test(nextToken || "signed out", async () => {
      const pending = deferred();
      const app = saveApp({ replies: [() => pending.promise] });
      const saving = app.save();
      app.changeAccount(nextToken);
      const afterSwitch = app.inspect();
      pending.reject(new Error("Old request disconnected"));
      await saving;
      assert.deepEqual(app.inspect(), afterSwitch);
      assert.deepEqual(app.events, []);
      assert.deepEqual(app.toasts, []);
    });
  }
});

test("late save success, validation, expiry and conflict responses cannot affect another account", async (t) => {
  for (const [status, body] of [[200, { ok: true, revision: 6 }], [400, { error: "Invalid amount" }], [401, { error: "Unauthorized" }], [409, { conflict: true, revision: 6 }]]) {
    await t.test(String(status), async () => {
      const pending = deferred();
      const app = saveApp({ replies: [() => pending.promise] });
      const saving = app.save();
      app.changeAccount();
      const afterSwitch = app.inspect();
      pending.resolve(response(body, status));
      await saving;
      assert.deepEqual(app.inspect(), afterSwitch);
      assert.deepEqual(app.events, []);
      assert.deepEqual(app.toasts, []);
      assert.equal(app.calls.length, 1);
    });
  }
});

test("account switches during response decoding cannot apply an old revision or start conflict reload", async (t) => {
  for (const status of [200, 409]) {
    await t.test(String(status), async () => {
      const pendingBody = deferred();
      const app = saveApp({ replies: [{ ok: status === 200, status, json: () => pendingBody.promise }] });
      const saving = app.save();
      await tick();
      app.changeAccount();
      const afterSwitch = app.inspect();
      pendingBody.resolve({ ok: true, revision: 6 });
      await saving;
      assert.deepEqual(app.inspect(), afterSwitch);
      assert.deepEqual(app.events, []);
      assert.deepEqual(app.toasts, []);
    });
  }
});

test("generated-number persistence cannot clear a different account's migration flag or show success", async () => {
  const pending = deferred();
  const app = saveApp({ migration: true, replies: [() => pending.promise] });
  const migrating = app.migrate();
  app.changeAccount();
  const afterSwitch = app.inspect();
  pending.resolve(response({ ok: true, revision: 6 }));
  await migrating;
  assert.deepEqual(app.inspect(), afterSwitch);
  assert.deepEqual(app.toasts, []);
});

test("signed-out contract submission and state persistence make no requests", async () => {
  const app = saveApp({ token: "" });
  const before = app.inspect();
  await app.save();
  assert.equal(await app.persist(), false);
  assert.deepEqual(app.inspect(), before);
  assert.deepEqual(app.calls, []);
});

test("same-account successful saves keep their existing behavior", async () => {
  const app = saveApp({ replies: [response({ ok: true, revision: 6 })] });
  await app.save();
  assert.equal(app.inspect().stateRevision, 6);
  assert.equal(app.inspect().state.contracts[0].id, "contract-a");
  assert.equal(app.calls[0].method, "PUT");
  assert.match(app.toasts.at(-1), /合同已保存/);
  assert.deepEqual(app.events, ["render", "switchView"]);
  assert.equal(app.button.disabled, false);
});

test("same-account failed saves still restore their snapshot and retain the form draft", async () => {
  const app = saveApp({ replies: [response({ error: "Invalid data" }, 400)] });
  const before = app.inspect();
  await app.save();
  assert.deepEqual(app.inspect(), before);
  assert.equal(app.context.fields.projectName.value, "Project A");
  assert.match(app.toasts.at(-1), /合同保存失败/);
});

test("calendar month arrows clamp the selected day at the end of the destination month", () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(`
    const datePicker = { active: "", month: null };
    function focusDatePickerDay(date) { globalThis.selected = isoDay(date); }
    ${["isoDay", "parseIsoDay", "shiftDatePickerMonth"].map(frontendFunction).join("\n")}
    globalThis.shift = (active, delta) => {
      datePicker.active = active;
      datePicker.month = parseIsoDay(active);
      shiftDatePickerMonth(delta);
      return selected;
    };
  `, context);
  for (const [active, delta, expected] of [
    ["2026-01-31", 1, "2026-02-28"], ["2024-01-31", 1, "2024-02-29"],
    ["2026-03-31", -1, "2026-02-28"], ["2024-03-31", -1, "2024-02-29"],
    ["2026-12-31", 1, "2027-01-31"], ["2026-01-31", -1, "2025-12-31"],
    ["2024-02-29", 12, "2025-02-28"], ["2026-05-15", 1, "2026-06-15"],
  ]) {
    assert.equal(context.shift(active, delta), expected, `${active} shifted ${delta} month(s)`);
  }
});

function applyConcurrentReceipt(app, revision = 6, replaceArrays = false) {
  vm.runInContext(`
    stateRevision = ${revision};
    state.payments[0].receivedAmount = 30;
    state.payments[0].collections = [{ id: "concurrent-receipt", amount: 30, receivedDate: "2026-12-18", note: "Keep receipt" }];
    ${replaceArrays ? "state.contracts = state.contracts.map((item) => ({...item})); state.payments = state.payments.map((item) => ({...item}));" : ""}
  `, app.context);
}

test("a failed contract save cannot roll back a concurrently committed receipt", async (t) => {
  for (const refreshed of [true, false]) {
    await t.test(`refresh ${refreshed}`, async () => {
      const pending = deferred();
      const app = saveApp({ replies: [() => pending.promise], reload: () => refreshed });
      const saving = app.save();
      applyConcurrentReceipt(app);
      const withReceipt = app.inspect();
      pending.reject(new Error("Old contract save disconnected"));
      await saving;
      assert.deepEqual(app.inspect(), withReceipt);
      assert.equal(app.reloads.length, 1);
      assert.equal(app.reloads[0].preserveCollectionDraft, true);
      assert.match(app.toasts.at(-1), /合同保存未确认/);
      assert.equal(app.inspect().state.payments[0].collections[0].id, "concurrent-receipt");
    });
  }
});

test("a failed save cannot overwrite a concurrently replaced state even at the same revision", async () => {
  const pending = deferred();
  const app = saveApp({ replies: [() => pending.promise] });
  const saving = app.save();
  applyConcurrentReceipt(app, 5, true);
  const replacement = app.inspect();
  pending.reject(new Error("Old request disconnected"));
  await saving;
  assert.deepEqual(app.inspect(), replacement);
  assert.equal(app.reloads.length, 1);
});

test("a delayed save success cannot regress a newer local revision or lose its receipt", async (t) => {
  for (const refreshed of [true, false]) {
    await t.test(`refresh ${refreshed}`, async () => {
      const pending = deferred();
      const app = saveApp({ replies: [() => pending.promise], reload: () => refreshed });
      const saving = app.save();
      applyConcurrentReceipt(app, 7);
      const newer = app.inspect();
      pending.resolve(response({ ok: true, revision: 6 }));
      await saving;
      assert.deepEqual(app.inspect(), newer);
      assert.equal(app.reloads.length, 1);
      assert.equal(app.reloads[0].minimumRevision, 6);
      assert.equal(app.reloads[0].preserveCollectionDraft, true);
      if (!refreshed) assert.match(app.toasts.at(-1), /最新列表暂未同步/);
    });
  }
});

test("an account change while a concurrent-state refresh is pending suppresses stale save completion", async () => {
  const pending = deferred();
  const refresh = deferred();
  const app = saveApp({ replies: [() => pending.promise], reload: () => refresh.promise });
  const saving = app.save();
  applyConcurrentReceipt(app, 7);
  pending.resolve(response({ ok: true, revision: 6 }));
  await tick();
  app.changeAccount();
  const switched = app.inspect();
  refresh.resolve(true);
  await saving;
  assert.deepEqual(app.inspect(), switched);
  assert.deepEqual(app.toasts, []);
  assert.deepEqual(app.events, ["reload"]);
});
