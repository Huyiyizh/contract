const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const frontendPath = path.join(__dirname, "../frontend/app.js");
const frontend = fs.readFileSync(frontendPath, "utf8");
const pendingDeclaration = frontend.match(/^let pendingContractDeletion = null;$/m)?.[0];
assert.ok(pendingDeclaration, "The delete guard must be declared in the frontend source");
const functionNames = [
  "loadState", "applyLoadedState", "normalizeState", "needsGeneratedContractNumber",
  "contractNumberPrefix", "generateContractNumber", "assignGeneratedContractNumbers",
  "inferRatio", "normalizePaymentType", "reloadStateAfterConflict", "apiFetch", "apiJson",
  "deleteContract", "findContract",
];

function sourceForFunction(name) {
  const start = frontend.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.notEqual(start, -1, `${name} must exist in the real frontend source`);
  const tail = frontend.slice(start);
  const next = tail.search(/\n(?:async )?function [A-Za-z_$][\w$]*\(/);
  return next < 0 ? tail : tail.slice(0, next);
}

function contract(id, amount = 100) {
  return { id, no: id, company: "Company", project: id, signedDate: "2026-12-01", amount, payByRatio: true, totalInstallments: 1 };
}

function payment(id, contractId, receivedAmount = 0) {
  return {
    id, contractId, installmentNo: 1, type: "全款", ratio: "100%", amount: 100,
    paid: receivedAmount === 100, dueDate: "2026-12-31", paidDate: "", collectionRecorded: receivedAmount > 0,
    note: "Keep this note", receivedAmount,
    collections: receivedAmount > 0 ? [{ id: `${id}-receipt`, amount: receivedAmount, receivedDate: "2026-12-15", note: "Keep this receipt" }] : [],
  };
}

function initialState() {
  return { contracts: [contract("target"), contract("other")], payments: [payment("target-payment", "target"), payment("other-payment", "other")] };
}

function afterDeletion(revision = 6, received = 0) {
  return { contracts: [contract("other")], payments: [payment("other-payment", "other", received)], revision };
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

function createApp({ replies = [], state = initialState(), revision = 5, token = "original-token", confirm = true, view = "contracts", detailId = "", render } = {}) {
  const calls = [];
  const toasts = [];
  const events = [];
  const draft = { paymentId: "other-payment", amount: "12.34", date: "2026-12-18", unsavedContract: "Keep my draft" };
  let confirmations = 0;
  const sandbox = {
    structuredClone, AbortSignal, initialState: structuredClone(state), initialRevision: revision,
    initialToken: token, initialView: view, initialDetail: detailId,
    console: { error: (...args) => events.push({ error: args.map(String) }) },
    confirm: () => { confirmations += 1; return confirm; },
    showToast: (message) => toasts.push(message),
    renderAll: () => { events.push({ render: true }); if (render) render(sandbox); },
    persistViewState: () => events.push({ persistView: true }),
    fetch: async (url, options) => {
      const call = { path: new URL(url).pathname, ...options };
      calls.push(call);
      assert.ok(replies.length, `Unexpected request ${call.method || "GET"} ${call.path}`);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply(call) : reply;
    },
    els: {
      collectionPayment: { value: draft.paymentId }, collectionAmount: { value: draft.amount }, collectionDate: { value: draft.date },
    },
    fields: { projectName: { value: draft.unsavedContract } },
  };
  vm.createContext(sandbox);
  vm.runInContext(`
    const API_BASE = "http://contract.test";
    const PAYMENT_TYPES = ["全款", "首付款", "尾款"];
    const state = structuredClone(initialState);
    let stateRevision = initialRevision;
    let authToken = initialToken;
    ${pendingDeclaration}
    let contractNumberMigrationPending = false;
    let activeDetailContractId = initialDetail;
    let currentView = initialView;
    const todayString = () => "2026-12-18";
    const createId = () => { throw new Error("Fixtures must have stable IDs"); };
    function handleLoggedOut() {
      authToken = ""; stateRevision = null; state.contracts = []; state.payments = [];
    }
    function switchView(view, options) { currentView = view; persistViewState(); renderAll(); }
    ${functionNames.map(sourceForFunction).join("\n")}
    globalThis.testApp = {
      deleteContract,
      inspect: () => ({ state, revision: stateRevision, token: authToken, detailId: activeDetailContractId,
        view: currentView, pending: pendingContractDeletion && { ...pendingContractDeletion },
        collectionDraft: { paymentId: els.collectionPayment.value, amount: els.collectionAmount.value, date: els.collectionDate.value },
        contractDraft: fields.projectName.value }),
      setState: (next, revision) => { state.contracts = structuredClone(next.contracts); state.payments = structuredClone(next.payments); stateRevision = revision; },
      setSession: (token, next, revision) => { authToken = token; state.contracts = structuredClone(next.contracts); state.payments = structuredClone(next.payments); stateRevision = revision; },
    };
  `, sandbox, { filename: frontendPath });
  const inspect = () => JSON.parse(JSON.stringify(sandbox.testApp.inspect()));
  return { ...sandbox.testApp, inspect, calls, toasts, events, sandbox, confirmations: () => confirmations };
}

async function tick() { await new Promise((done) => setImmediate(done)); }

function assertUnchanged(app, before) {
  assert.deepEqual(app.inspect().state, before.state);
  assert.equal(app.inspect().revision, before.revision);
}

test("uses one targeted DELETE and changes no data until a server snapshot confirms the deletion", async () => {
  const pending = deferred();
  const app = createApp({ replies: [() => pending.promise, response(afterDeletion())] });
  const before = app.inspect();
  const deleting = app.deleteContract("target");
  assertUnchanged(app, before);
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].path, "/api/contracts/target");
  assert.equal(app.calls[0].method, "DELETE");
  assert.deepEqual(JSON.parse(app.calls[0].body), { revision: 5 });
  assert.equal(app.calls[0].headers.Authorization, "Bearer original-token");
  assert.equal(app.calls[0].headers["Content-Type"], "application/json");
  assert.ok(app.calls[0].signal instanceof AbortSignal);
  pending.resolve(response({ ok: true, contractId: "target", revision: 6 }));
  await deleting;
  assert.deepEqual(app.calls.map(({ method }) => method || "GET"), ["DELETE", "GET"]);
  assert.equal(app.calls[1].path, "/api/state");
  assert.equal(app.calls[1].cache, "no-store");
  assert.deepEqual(app.inspect().state, { contracts: afterDeletion().contracts, payments: afterDeletion().payments });
  assert.equal(app.inspect().revision, 6);
  assert.equal(app.inspect().pending, null);
  assert.match(app.toasts.at(-1), /合同及关联款项已删除/);
});

test("ignores repeated delete clicks while the request is pending", async () => {
  const pending = deferred();
  const app = createApp({ replies: [() => pending.promise, response(afterDeletion())] });
  const deleting = app.deleteContract("target");
  await app.deleteContract("target");
  await app.deleteContract("other");
  assert.equal(app.calls.length, 1);
  assert.equal(app.confirmations(), 1);
  pending.resolve(response({ ok: true, contractId: "target", revision: 6 }));
  await deleting;
  assert.equal(app.inspect().pending, null);
});

test("does not issue a request when cancelled, signed out, stale locally, or missing a revision", async (t) => {
  for (const options of [{ confirm: false }, { token: "" }, { revision: null }, { revision: -1 }, { revision: "5" }]) {
    await t.test(JSON.stringify(options), async () => {
      const app = createApp(options);
      const before = app.inspect();
      await app.deleteContract("target");
      assert.equal(app.calls.length, 0);
      assertUnchanged(app, before);
    });
  }
  const app = createApp();
  await app.deleteContract("missing");
  assert.equal(app.calls.length, 0);
  assert.equal(app.confirmations(), 0);
});

test("keeps the current state and revision when a confirmed deletion cannot refresh the list", async () => {
  const app = createApp({ replies: [response({ ok: true, contractId: "target", revision: 6 }), new Error("offline")] });
  const before = app.inspect();
  await app.deleteContract("target");
  assertUnchanged(app, before);
  assert.match(app.toasts.at(-1), /合同已删除，列表暂未刷新/);
  assert.doesNotMatch(app.toasts.join(" "), /已恢复/);
});

test("loads newer concurrent receipt changes without applying a stale local snapshot", async () => {
  const pending = deferred();
  const app = createApp({ replies: [() => pending.promise, response(afterDeletion(8, 35))] });
  const deleting = app.deleteContract("target");
  const concurrent = initialState();
  concurrent.payments[1] = payment("other-payment", "other", 35);
  app.setState(concurrent, 7);
  pending.resolve(response({ ok: true, contractId: "target", revision: 6 }));
  await deleting;
  assert.equal(app.inspect().revision, 8);
  assert.equal(app.inspect().state.payments[0].receivedAmount, 35);
  assert.equal(app.inspect().state.payments[0].collections[0].note, "Keep this receipt");
  assert.equal(app.inspect().contractDraft, "Keep my draft");
});

test("does not roll back concurrent local changes when the post-delete refresh fails", async () => {
  const pending = deferred();
  const app = createApp({ replies: [() => pending.promise, new Error("offline")] });
  const deleting = app.deleteContract("target");
  const concurrent = initialState();
  concurrent.payments[1] = payment("other-payment", "other", 35);
  app.setState(concurrent, 7);
  pending.resolve(response({ ok: true, contractId: "target", revision: 6 }));
  await deleting;
  assert.equal(app.inspect().revision, 7);
  assert.equal(app.inspect().state.payments[1].receivedAmount, 35);
});

test("rejects a snapshot older than either the delete result or the current local revision", async (t) => {
  for (const [serverRevision, localRevision] of [[5, 5], [6, 7], ["6", 5]]) {
    await t.test(`server ${serverRevision}, local ${localRevision}`, async () => {
      const app = createApp({ revision: localRevision, replies: [response({ ok: true, contractId: "target", revision: localRevision + 1 }), response(afterDeletion(serverRevision))] });
      const before = app.inspect();
      await app.deleteContract("target");
      assertUnchanged(app, before);
      assert.match(app.toasts.at(-1), /列表暂未刷新/);
    });
  }
});

test("on a revision conflict loads the latest data without retrying the deletion", async () => {
  const updated = initialState();
  updated.contracts[0].project = "Changed by another session";
  const app = createApp({ replies: [response({ ok: false, conflict: true, revision: 7 }, 409), response({ ...updated, revision: 7 })] });
  await app.deleteContract("target");
  assert.equal(app.inspect().state.contracts[0].project, "Changed by another session");
  assert.equal(app.inspect().revision, 7);
  assert.equal(app.calls.filter(({ method }) => method === "DELETE").length, 1);
  assert.match(app.toasts.at(-1), /已重新载入，请核对后再删除/);
});

test("a conflict with a failed reload leaves the original contract and related payments intact", async () => {
  const app = createApp({ replies: [response({ conflict: true, revision: 7 }, 409), new Error("offline")] });
  const before = app.inspect();
  await app.deleteContract("target");
  assertUnchanged(app, before);
  assert.match(app.toasts.at(-1), /列表刷新失败/);
  assert.equal(app.inspect().pending, null);
});

test("404 reconciles an already-removed contract and closes only its active detail view", async () => {
  const app = createApp({ view: "detail", detailId: "target", replies: [response({ error: "Contract not found" }, 404), response(afterDeletion())] });
  await app.deleteContract("target");
  assert.equal(app.inspect().detailId, "");
  assert.equal(app.inspect().view, "contracts");
  assert.match(app.toasts.at(-1), /合同已不存在/);
  assert.ok(app.events.some(({ persistView }) => persistView));
});

test("a successful delete preserves an unrelated detail view and an unsaved contract form", async () => {
  const app = createApp({ view: "entry", detailId: "other", replies: [response({ ok: true, contractId: "target", revision: 6 }), response(afterDeletion())] });
  await app.deleteContract("target");
  assert.equal(app.inspect().detailId, "other");
  assert.equal(app.inspect().view, "entry");
  assert.equal(app.inspect().contractDraft, "Keep my draft");
});

test("400 and 403 show a clear error without removing contracts or submitting a state rewrite", async (t) => {
  for (const status of [400, 403]) {
    await t.test(String(status), async () => {
      const app = createApp({ replies: [response({ error: "Rejected request" }, status)] });
      const before = app.inspect();
      await app.deleteContract("target");
      assertUnchanged(app, before);
      assert.equal(app.calls.length, 1);
      assert.match(app.toasts.at(-1), status === 400 ? /未通过校验/ : /无权删除/);
      assert.equal(app.inspect().pending, null);
    });
  }
});

test("a lost response is reconciled with current server state without claiming a rollback", async () => {
  const app = createApp({ replies: [new TypeError("connection reset after commit"), response(afterDeletion())] });
  await app.deleteContract("target");
  assert.deepEqual(app.inspect().state.contracts.map(({ id }) => id), ["other"]);
  assert.match(app.toasts.at(-1), /重新核对最新数据，该合同已不存在/);
  assert.doesNotMatch(app.toasts.join(" "), /恢复/);
});

test("a server error followed by an unavailable refresh keeps data intact and reports an uncertain result", async () => {
  const app = createApp({ replies: [response({ error: "Server error" }, 500), new Error("offline")] });
  const before = app.inspect();
  await app.deleteContract("target");
  assertUnchanged(app, before);
  assert.match(app.toasts.at(-1), /删除结果尚未确认/);
  assert.doesNotMatch(app.toasts.at(-1), /已恢复|已删除/);
});

test("a lost response with a still-present contract remains explicitly uncertain", async () => {
  const app = createApp({ replies: [new Error("timeout"), response({ ...initialState(), revision: 5 })] });
  await app.deleteContract("target");
  assert.equal(app.inspect().state.contracts.length, 2);
  assert.match(app.toasts.at(-1), /删除结果尚未确认，已载入最新列表/);
});

test("does not trust malformed success responses", async (t) => {
  for (const body of [{}, { ok: true, revision: 6 }, { ok: true, contractId: "another-contract", revision: 6 }, { ok: false, revision: 6 }, { ok: true, contractId: "target", revision: 5 }, { ok: true, contractId: "target", revision: "6" }]) {
    await t.test(JSON.stringify(body), async () => {
      const app = createApp({ replies: [response(body), response({ ...initialState(), revision: 5 })] });
      await app.deleteContract("target");
      assert.equal(app.inspect().state.contracts.length, 2);
      assert.match(app.toasts.at(-1), /删除结果尚未确认/);
    });
  }
});

test("does not filter the target from a newer snapshot when it is still present", async () => {
  const app = createApp({ replies: [response({ ok: true, contractId: "target", revision: 6 }), response({ ...initialState(), revision: 7 })] });
  await app.deleteContract("target");
  assert.equal(app.inspect().state.contracts.length, 2);
  assert.equal(app.inspect().revision, 7);
  assert.match(app.toasts.at(-1), /最新列表中仍有该合同/);
});

test("a 401 clears the expired session and does not resurrect its data", async () => {
  const app = createApp({ replies: [response({ error: "Unauthorized" }, 401)] });
  await app.deleteContract("target");
  assert.equal(app.inspect().token, "");
  assert.deepEqual(app.inspect().state, { contracts: [], payments: [] });
  assert.equal(app.inspect().revision, null);
  assert.equal(app.calls.length, 1);
  assert.equal(app.toasts.length, 1);
});

test("ignores a deletion response after the user changes accounts", async () => {
  const pending = deferred();
  const app = createApp({ replies: [() => pending.promise] });
  const deleting = app.deleteContract("target");
  const next = { contracts: [contract("new-account")], payments: [] };
  app.setSession("new-token", next, 21);
  pending.resolve(response({ ok: true, contractId: "target", revision: 6 }));
  await deleting;
  assert.deepEqual(app.inspect().state, next);
  assert.equal(app.inspect().revision, 21);
  assert.equal(app.calls.length, 1);
  assert.equal(app.toasts.length, 1);
});

test("ignores an old state refresh after the user changes accounts", async () => {
  const pending = deferred();
  const app = createApp({ replies: [response({ ok: true, contractId: "target", revision: 6 }), () => pending.promise] });
  const deleting = app.deleteContract("target");
  await tick();
  assert.equal(app.calls.length, 2);
  const next = { contracts: [contract("new-account")], payments: [] };
  app.setSession("new-token", next, 21);
  pending.resolve(response(afterDeletion()));
  await deleting;
  assert.deepEqual(app.inspect().state, next);
  assert.equal(app.inspect().revision, 21);
  assert.equal(app.toasts.length, 1);
});

test("completion from an old session cannot clear the new session's duplicate-request guard", async () => {
  const first = deferred();
  const second = deferred();
  const app = createApp({ replies: [() => first.promise, () => second.promise, response(afterDeletion(22))] });
  const oldDeletion = app.deleteContract("target");
  app.setSession("new-token", initialState(), 21);
  const newDeletion = app.deleteContract("target");
  first.resolve(response({ ok: true, contractId: "target", revision: 6 }));
  await oldDeletion;
  assert.equal(app.inspect().pending.token, "new-token");
  await app.deleteContract("target");
  assert.equal(app.calls.length, 2);
  second.resolve(response({ ok: true, contractId: "target", revision: 22 }));
  await newDeletion;
  assert.equal(app.inspect().pending, null);
  assert.equal(app.inspect().revision, 22);
});

test("refresh preserves an in-progress collection form draft for an unrelated payment", async () => {
  const app = createApp({
    view: "collection",
    replies: [response({ ok: true, contractId: "target", revision: 6 }), response(afterDeletion(7, 25))],
    render: (sandbox) => { sandbox.els.collectionAmount.value = "75.00"; sandbox.els.collectionDate.value = "2026-12-17"; },
  });
  await app.deleteContract("target");
  assert.deepEqual(app.inspect().collectionDraft, { paymentId: "other-payment", amount: "12.34", date: "2026-12-18" });
  assert.equal(app.inspect().state.payments[0].receivedAmount, 25);
});
