const VIEW_STATE_KEY = "contract-payment-manager-v2-view";
const AUTH_TOKEN_KEY = "contract-payment-manager-auth-token";
const API_BASE = window.CONTRACT_API_BASE || window.location.origin;
const FULL_PAYMENT_TYPE = "全款";
const PAYMENT_TYPES = [FULL_PAYMENT_TYPE, "首付款", "中间款-1", "中间款-2", "中间款-3", "尾款", "质保金"];

const state = { contracts: [], payments: [] };
let stateRevision = null;
let pendingCollection = null;
let pendingContractDeletion = null;
const adminState = { users: [] };
const savedViewState = loadViewState();
let authToken = localStorage.getItem(AUTH_TOKEN_KEY) || "";
let currentUser = null;
let authMode = "login";
const currentCalendarYear = new Date().getFullYear();
const dashboardYears = { annual: currentCalendarYear, monthly: currentCalendarYear };
let currentView = savedViewState.view;
let activeDetailContractId = savedViewState.detailId;
const VIEW_ROUTES = {
  dashboard: "/account",
  entry: "/entry",
  collection: "/collection",
  contracts: "/contracts",
  detail: "/detail",
  profile: "/profile",
  adminUsers: "/admin-users",
};
const ROUTE_VIEWS = Object.fromEntries(Object.entries(VIEW_ROUTES).map(([view, route]) => [route, view]));
const reminderFilters = {};
const autoScrollers = new Map();
let activeFilterMenu = null;
let contractSearchFrame = 0;
let contractNumberMigrationPending = false;
const contractListState = {
  sortKey: "signedDate",
  sortDirection: "desc",
};
const dashboardDetailState = {
  config: null,
  keyword: "",
  page: 1,
  pageSize: 10,
  sortKey: "",
  sortDirection: "asc",
};
let localIdCounter = 0;

const els = {
  pageTitle: document.querySelector("#pageTitle"),
  pageEyebrow: document.querySelector("#pageEyebrow"),
  pageDescription: document.querySelector("#pageDescription"),
  navItems: document.querySelectorAll(".nav-item"),
  views: {
    dashboard: document.querySelector("#dashboardView"),
    entry: document.querySelector("#entryView"),
    collection: document.querySelector("#collectionView"),
    contracts: document.querySelector("#contractsView"),
    detail: document.querySelector("#detailView"),
    profile: document.querySelector("#profileView"),
    adminUsers: document.querySelector("#adminUsersView"),
  },
  form: document.querySelector("#contractForm"),
  collectionForm: document.querySelector("#collectionForm"),
  saveCollectionBtn: document.querySelector("#saveCollectionBtn"),
  entryTitle: document.querySelector("#entryTitle"),
  paymentEditorRows: document.querySelector("#paymentEditorRows"),
  contractRows: document.querySelector("#contractRows"),
  contractCompanyFilter: document.querySelector("#contractCompanyFilter"),
  contractStatusFilter: document.querySelector("#contractStatusFilter"),
  contractPayModeFilter: document.querySelector("#contractPayModeFilter"),
  reminderRows: document.querySelector("#reminderRows"),
  companyRank: document.querySelector("#companyRank"),
  collectionCompany: document.querySelector("#collectionCompany"),
  collectionPayment: document.querySelector("#collectionPayment"),
  collectionAmount: document.querySelector("#collectionAmount"),
  collectionDate: document.querySelector("#collectionDate"),
  collectionDetail: document.querySelector("#collectionDetail"),
  contractDetailFields: document.querySelector("#contractDetailFields"),
  detailPaymentRows: document.querySelector("#detailPaymentRows"),
  detailPaymentSummary: document.querySelector("#detailPaymentSummary"),
  upcomingDialog: document.querySelector("#upcomingDialog"),
  dashboardDetailTitle: document.querySelector("#dashboardDetailTitle"),
  dashboardDetailHead: document.querySelector("#dashboardDetailHead"),
  dashboardDetailRows: document.querySelector("#dashboardDetailRows"),
  dashboardDetailSearch: document.querySelector("#dashboardDetailSearch"),
  dashboardDetailPageSize: document.querySelector("#dashboardDetailPageSize"),
  dashboardDetailPrev: document.querySelector("#dashboardDetailPrev"),
  dashboardDetailNext: document.querySelector("#dashboardDetailNext"),
  dashboardDetailPageInfo: document.querySelector("#dashboardDetailPageInfo"),
  monthlyChart: document.querySelector("#monthlyChart"),
  annualYearFilter: document.querySelector("#annualYearFilter"),
  monthlyYearFilter: document.querySelector("#monthlyYearFilter"),
  companyPieChart: document.querySelector("#companyPieChart"),
  companyBarChart: document.querySelector("#companyBarChart"),
  profileForm: document.querySelector("#profileForm"),
  profileEmailForm: document.querySelector("#profileEmailForm"),
  profilePasswordForm: document.querySelector("#profilePasswordForm"),
  profileUsername: document.querySelector("#profileUsername"),
  profileDisplayName: document.querySelector("#profileDisplayName"),
  profileCurrentEmail: document.querySelector("#profileCurrentEmail"),
  profileNewEmail: document.querySelector("#profileNewEmail"),
  profileEmailCode: document.querySelector("#profileEmailCode"),
  sendProfileEmailCodeBtn: document.querySelector("#sendProfileEmailCodeBtn"),
  profileCurrentPassword: document.querySelector("#profileCurrentPassword"),
  profileNewPassword: document.querySelector("#profileNewPassword"),
  profileConfirmPassword: document.querySelector("#profileConfirmPassword"),
  profileAvatar: document.querySelector("#profileAvatar"),
  profileHeroName: document.querySelector("#profileHeroName"),
  adminUserRows: document.querySelector("#adminUserRows"),
  refreshAdminUsersBtn: document.querySelector("#refreshAdminUsersBtn"),
};

const authEls = createAuthUi();

const fields = {
  contractId: document.querySelector("#contractId"),
  contractNo: document.querySelector("#contractNo"),
  companyName: document.querySelector("#companyName"),
  projectName: document.querySelector("#projectName"),
  signedDate: document.querySelector("#signedDate"),
  contractAmount: document.querySelector("#contractAmount"),
  payByRatio: document.querySelector("#payByRatio"),
  totalInstallments: document.querySelector("#totalInstallments"),
};

document.querySelector("#listNewContractBtn").addEventListener("click", () => startNewContract());
document.querySelector("#addPaymentRowBtn").addEventListener("click", () => {
  addPaymentEditorRow();
  syncInstallmentCountFromRows();
  recalcPaymentRows();
});
document.querySelector("#saveContractBtn").addEventListener("click", saveContractWithPayments);
document.querySelector("#resetFormBtn").addEventListener("click", () => resetContractForm());
els.saveCollectionBtn.addEventListener("click", saveCollection);
document.querySelector("#contractSearch").addEventListener("input", scheduleContractsRender);
els.contractCompanyFilter.addEventListener("change", renderContracts);
els.contractStatusFilter.addEventListener("change", renderContracts);
els.contractPayModeFilter.addEventListener("change", renderContracts);
document.querySelectorAll("[data-contract-sort]").forEach((button) => {
  button.addEventListener("click", () => {
    setContractSort(button.dataset.contractSort);
  });
});
document.querySelector("#upcomingDetailBtn").addEventListener("click", openUpcomingDialog);
document.querySelector("#closeUpcomingDialog").addEventListener("click", () => els.upcomingDialog.close());
document.querySelectorAll("[data-dashboard-detail]").forEach((button) => {
  button.addEventListener("click", () => {
    const type = button.dataset.dashboardDetail;
    const options = type === "annualPaid" ? { year: dashboardYears.annual } : {};
    openDashboardDetail(type, options);
  });
});
els.dashboardDetailSearch.addEventListener("input", () => {
  dashboardDetailState.keyword = els.dashboardDetailSearch.value.trim().toLowerCase();
  dashboardDetailState.page = 1;
  renderDashboardDetailTable();
});
els.dashboardDetailPageSize.addEventListener("change", () => {
  dashboardDetailState.pageSize = Number(els.dashboardDetailPageSize.value || 10);
  dashboardDetailState.page = 1;
  renderDashboardDetailTable();
});
els.dashboardDetailPrev.addEventListener("click", () => {
  dashboardDetailState.page = Math.max(1, dashboardDetailState.page - 1);
  renderDashboardDetailTable();
});
els.dashboardDetailNext.addEventListener("click", () => {
  dashboardDetailState.page += 1;
  renderDashboardDetailTable();
});
document.querySelectorAll("[data-reminder-filter]").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    openReminderFilterMenu(button.dataset.reminderFilter, button);
  });
});
document.querySelector("#detailBackBtn").addEventListener("click", () => switchView("contracts"));
document.querySelector("#detailEditBtn").addEventListener("click", () => {
  if (activeDetailContractId) editContract(activeDetailContractId);
});
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const id = target.dataset.id || "";
  switch (target.dataset.action) {
    case "quick-collect":
      quickCollect(id);
      break;
    case "open-detail":
      openContractDetail(id);
      break;
    case "edit-contract":
      editContract(id);
      break;
    case "delete-contract":
      deleteContract(id);
      break;
    default:
      break;
  }
});
els.refreshAdminUsersBtn?.addEventListener("click", loadAdminUsers);
els.annualYearFilter?.addEventListener("change", () => {
  dashboardYears.annual = Number(els.annualYearFilter.value) || currentCalendarYear;
  renderDashboard();
});
els.monthlyYearFilter?.addEventListener("change", () => {
  dashboardYears.monthly = Number(els.monthlyYearFilter.value) || currentCalendarYear;
  renderDashboard();
});
els.profileForm?.addEventListener("submit", saveProfile);
els.profileEmailForm?.addEventListener("submit", saveProfileEmail);
els.profilePasswordForm?.addEventListener("submit", saveProfilePassword);
els.sendProfileEmailCodeBtn?.addEventListener("click", sendProfileEmailCode);

fields.payByRatio.addEventListener("change", () => {
  syncRatioMode();
  recalcPaymentRows();
});
fields.contractAmount.addEventListener("input", () => {
  applyFullPaymentTypes();
  recalcPaymentRows();
});
fields.totalInstallments.addEventListener("input", syncRowsToInstallmentCount);
fields.totalInstallments.addEventListener("change", syncRowsToInstallmentCount);
els.collectionCompany.addEventListener("change", renderCollectionPaymentOptions);
els.collectionPayment.addEventListener("change", updateCollectionDetail);
bindDatePlaceholder(fields.signedDate);
bindDatePlaceholder(els.collectionDate);

els.navItems.forEach((button) => {
  button.addEventListener("click", () => switchView(button.dataset.view));
});

initApp();

async function initApp() {
  document.body.classList.add("auth-locked");
  authEls.form.addEventListener("submit", handleLogin);
  authEls.userMenuTrigger.addEventListener("click", toggleUserMenu);
  authEls.profile.addEventListener("click", () => {
    setUserMenuOpen(false);
    switchView("profile");
  });
  authEls.logout.addEventListener("click", handleLogout);
  document.addEventListener("click", closeUserMenuFromOutside);
  document.addEventListener("keydown", closeUserMenuOnEscape);
  authEls.showRegister.addEventListener("click", () => setAuthMode("register"));
  authEls.showReset.addEventListener("click", () => setAuthMode("reset"));
  authEls.backToLogin.addEventListener("click", () => setAuthMode("login"));
  authEls.sendRegisterCode.addEventListener("click", sendRegisterEmailCode);

  if (!authToken) {
    showLogin();
    return;
  }

  try {
    const session = await apiJson("/api/session");
    currentUser = session.user;
  } catch {
    handleLoggedOut();
    return;
  }

  if (isAdminUser()) {
    showApp();
    if (viewFromPath(location.pathname) === "profile") {
      switchView("profile", { skipScroll: true, replaceRoute: true });
    } else {
      await loadAdminUsers();
      switchView("adminUsers", { skipScroll: true, replaceRoute: true });
    }
    return;
  }
  try {
    applyLoadedState(await loadState());
  } catch {
    state.contracts = [];
    state.payments = [];
    showToast("数据库连接失败，请确认服务端已启动。");
  }
  showApp();
  await persistGeneratedContractNumbersIfNeeded();
  restoreView({ preferRoute: true });
  resetContractForm();
}

async function loadState() {
  const token = authToken;
  const response = await apiFetch("/api/state", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load database state");
  const raw = await response.json();
  if (authToken !== token || !Array.isArray(raw?.contracts) || !Array.isArray(raw.payments)) {
    throw new Error("Unable to use the loaded database state");
  }
  return { ...normalizeState(raw), revision: raw.revision ?? null };
}

function applyLoadedState(loaded) {
  state.contracts = loaded.contracts;
  state.payments = loaded.payments;
  stateRevision = loaded.revision;
  contractNumberMigrationPending = loaded.contractNumbersChanged;
}

function normalizeState(raw) {
  const rawPayments = Array.isArray(raw.payments) ? raw.payments : [];
  const paymentCountByContract = rawPayments.reduce((counts, payment) => {
    const contractId = payment.contractId || "";
    counts.set(contractId, (counts.get(contractId) || 0) + 1);
    return counts;
  }, new Map());
  const contracts = (raw.contracts || []).map((contract) => ({
    id: contract.id || createId(),
    no: contract.no || "",
    company: contract.company || "",
    project: contract.project || "",
    signedDate: contract.signedDate || "",
    amount: Number(contract.amount || 0),
    payByRatio: contract.payByRatio ?? true,
    totalInstallments: Number(contract.totalInstallments || contract.shareRatio || paymentCountByContract.get(contract.id) || 1),
  }));
  const contractNumbersChanged = assignGeneratedContractNumbers(contracts);
  const contractById = Object.fromEntries(contracts.map((contract) => [contract.id, contract]));

  const payments = rawPayments.map((payment, index) => {
    const amount = Number(payment.amount || 0);
    const collections = Array.isArray(payment.collections)
      ? payment.collections.map((item) => ({
          id: item.id || createId(),
          amount: Number(item.amount || 0),
          receivedDate: item.receivedDate || "",
          note: item.note || "",
        }))
      : [];
    const receivedAmount =
      payment.receivedAmount !== undefined && payment.receivedAmount !== null
        ? Number(payment.receivedAmount || 0)
        : collections.reduce((totalCents, item) => totalCents + Math.round(Number(item.amount || 0) * 100), 0) / 100;
    return {
      id: payment.id || createId(),
      contractId: payment.contractId || "",
      installmentNo: Number(payment.installmentNo || index + 1),
      type: normalizePaymentType(payment.type),
      ratio: payment.ratio || inferRatio(payment, contractById[payment.contractId]),
      amount,
      paid: Boolean(payment.paid),
      dueDate: payment.dueDate || "",
      paidDate: payment.paidDate || "",
      collectionRecorded: Boolean(payment.collectionRecorded),
      note: payment.note || "",
      collections,
      receivedAmount,
    };
  });

  return { contracts, payments, contractNumbersChanged };
}

function needsGeneratedContractNumber(value) {
  const number = String(value || "").trim();
  return !number || number === "\\";
}

function contractNumberPrefix(signedDate) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(signedDate || "")) ? String(signedDate) : todayString();
  return `SHJ${date.replaceAll("-", "")}`;
}

function generateContractNumber(signedDate, excludeId = "", contracts = state.contracts) {
  const prefix = contractNumberPrefix(signedDate);
  const pattern = new RegExp(`^${prefix}-(\\d{3,})$`);
  const maxSequence = contracts.reduce((maximum, contract) => {
    if (contract.id === excludeId) return maximum;
    const match = String(contract.no || "").trim().match(pattern);
    return match ? Math.max(maximum, Number(match[1]) || 0) : maximum;
  }, 0);
  return `${prefix}-${String(maxSequence + 1).padStart(3, "0")}`;
}

function assignGeneratedContractNumbers(contracts) {
  const candidates = contracts
    .filter((contract) => needsGeneratedContractNumber(contract.no))
    .sort((a, b) => (a.signedDate || "").localeCompare(b.signedDate || "") || String(a.id).localeCompare(String(b.id)));
  candidates.forEach((contract) => {
    contract.no = generateContractNumber(contract.signedDate, contract.id, contracts);
  });
  return candidates.length > 0;
}

function inferRatio(payment, contract) {
  if (!contract?.amount) return "";
  const ratio = (Number(payment.amount || 0) / Number(contract.amount || 0)) * 100;
  return Number.isFinite(ratio) && ratio > 0 ? `${Number(ratio.toFixed(2))}%` : "";
}

function normalizePaymentType(type) {
  if (PAYMENT_TYPES.includes(type)) return type;
  return "";
}

function persist() {
  return persistState();
}

function cloneState() {
  return {
    contracts: state.contracts.map((contract) => ({ ...contract })),
    payments: state.payments.map((payment) => ({
      ...payment,
      collections: Array.isArray(payment.collections) ? payment.collections.map((item) => ({ ...item })) : [],
    })),
  };
}

function restoreState(snapshot) {
  state.contracts = snapshot.contracts;
  state.payments = snapshot.payments;
}

async function persistState() {
  const token = authToken;
  if (!token) return false;
  const revision = stateRevision;
  const contracts = state.contracts;
  const payments = state.payments;
  const response = await apiFetch("/api/state", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...state, revision: stateRevision }),
  });
  if (authToken !== token) return false;
  if (response.status === 409) {
    const latest = await response.json().catch(() => null);
    if (authToken !== token) return false;
    const refreshed = await reloadStateAfterConflict({ minimumRevision: latest?.revision, preserveCollectionDraft: true });
    if (authToken === token) {
      showToast(refreshed
        ? "数据已被其他设备或标签页更新，已重新载入最新数据，请重新确认后再保存。"
        : "数据已被其他设备或标签页更新，请刷新页面后再保存。");
    }
    return false;
  }
  if (!response.ok) {
    showToast("数据保存失败，请检查登录状态和服务端。");
    throw new Error("Failed to save database state");
  }
  const body = await response.json().catch(() => ({}));
  if (authToken !== token) return false;
  if (stateRevision !== revision || state.contracts !== contracts || state.payments !== payments) {
    const refreshed = await reloadStateAfterConflict({ minimumRevision: body?.revision, preserveCollectionDraft: true });
    if (authToken !== token) return false;
    if (!refreshed) showToast("数据已保存，最新列表暂未同步，请刷新页面核对。");
    return refreshed;
  }
  if (body && body.revision !== undefined) stateRevision = body.revision;
  return true;
}

async function persistGeneratedContractNumbersIfNeeded() {
  if (!contractNumberMigrationPending) return;
  const token = authToken;
  try {
    if (await persistState() && authToken === token) {
      contractNumberMigrationPending = false;
      showToast("原空白合同编号已按新规则自动补齐。");
    }
  } catch (error) {
    console.error("自动补齐合同编号失败：", error);
  }
}

async function reloadStateAfterConflict({ minimumRevision = 0, preserveCollectionDraft = false } = {}) {
  const token = authToken;
  let loaded;
  try {
    loaded = await loadState();
  } catch {
    return false;
  }
  if (authToken !== token || !Number.isSafeInteger(loaded.revision) ||
      loaded.revision < Math.max(minimumRevision, stateRevision ?? 0)) {
    return false;
  }

  const draft = preserveCollectionDraft && currentView === "collection" && els.collectionPayment.value
    ? { paymentId: els.collectionPayment.value, amount: els.collectionAmount.value, date: els.collectionDate.value }
    : null;
  applyLoadedState(loaded);
  renderAll();
  if (draft && els.collectionPayment.value === draft.paymentId) {
    els.collectionAmount.value = draft.amount;
    els.collectionDate.value = draft.date;
  }
  return true;
}

function createAuthUi() {
  const shell = document.createElement("section");
  shell.className = "login-screen";
  shell.innerHTML = `
    <div class="login-showcase" aria-hidden="true">
      <div class="showcase-brand"><span class="showcase-mark">¥</span><strong>合同回款管理</strong></div>
      <div class="showcase-copy">
        <span>CONTRACT RECEIVABLES</span>
        <h2>让合同更清晰，<br />让回款更有数。</h2>
        <p>从合同计划到每一笔实际到账，在同一处掌握全局。</p>
      </div>
      <div class="showcase-features">
        <span><i></i>合同与分期集中管理</span>
        <span><i></i>部分回款逐笔可追溯</span>
        <span><i></i>多端保存冲突保护</span>
      </div>
    </div>
    <form class="login-card" id="loginForm">
      <div class="login-card-brand"><div class="login-mark">¥</div><strong>合同回款管理</strong></div>
      <span class="login-kicker">欢迎使用</span>
      <h1 id="authTitle">登录工作台</h1>
      <p id="authDescription">请输入账号密码登录，不同账号只显示自己的合同数据。</p>
      <label>账号<input id="loginUsername" autocomplete="username" required /></label>
      <label id="passwordFieldLabel">密码<input id="loginPassword" type="password" autocomplete="current-password" required /></label>
      <button class="primary" id="authSubmitBtn" type="submit">登录</button>
      <div class="auth-links">
        <button id="showRegisterBtn" type="button">注册账号</button>
        <button id="showResetBtn" type="button">忘记密码</button>
      </div>
      <button class="ghost auth-back" id="backToLoginBtn" type="button">返回登录</button>
      <div class="login-error" id="loginError"></div>
    </form>
  `;
  document.body.prepend(shell);
  shell.querySelector("#passwordFieldLabel").insertAdjacentHTML(
    "beforebegin",
    `
      <label class="register-only">花名<input id="loginFlowerName" autocomplete="nickname" /></label>
      <label class="email-code-only">邮箱<input id="loginEmail" type="email" autocomplete="email" /></label>
      <label class="email-code-only">邮箱验证码
        <span class="code-row">
          <input id="loginEmailCode" inputmode="numeric" maxlength="6" />
          <button class="ghost" id="sendRegisterCodeBtn" type="button">发送验证码</button>
        </span>
      </label>
    `
  );

  const userbar = document.createElement("div");
  userbar.className = "userbar";
  userbar.innerHTML = `
    <button class="user-menu-trigger" id="userMenuTrigger" type="button" aria-haspopup="menu" aria-expanded="false">
      <span class="user-avatar" id="currentUserAvatar" aria-hidden="true">用</span>
      <span id="currentUserName"></span>
      <svg class="user-menu-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m6.5 8 3.5 3.5L13.5 8" /></svg>
    </button>
    <div class="user-menu" id="userMenu" role="menu" hidden>
      <button class="user-menu-item profile-menu-item" id="profileMenuBtn" type="button" role="menuitem">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.2" /><path d="M4.5 17c.6-3.2 2.4-4.8 5.5-4.8s4.9 1.6 5.5 4.8" /></svg>
        <span>个人资料设置</span>
      </button>
      <div class="user-menu-separator" aria-hidden="true"></div>
      <button class="user-menu-item logout-menu-item" id="logoutBtn" type="button" role="menuitem">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 3.5H4.5v13H8M11.5 6.5 15 10l-3.5 3.5M7 10h8" /></svg>
        <span>退出登录</span>
      </button>
    </div>
  `;
  document.querySelector(".topbar-actions")?.prepend(userbar);

  return {
    shell,
    form: shell.querySelector("#loginForm"),
    username: shell.querySelector("#loginUsername"),
    flowerName: shell.querySelector("#loginFlowerName"),
    email: shell.querySelector("#loginEmail"),
    emailCode: shell.querySelector("#loginEmailCode"),
    sendRegisterCode: shell.querySelector("#sendRegisterCodeBtn"),
    password: shell.querySelector("#loginPassword"),
    passwordLabel: shell.querySelector("#passwordFieldLabel"),
    title: shell.querySelector("#authTitle"),
    description: shell.querySelector("#authDescription"),
    submit: shell.querySelector("#authSubmitBtn"),
    showRegister: shell.querySelector("#showRegisterBtn"),
    showReset: shell.querySelector("#showResetBtn"),
    backToLogin: shell.querySelector("#backToLoginBtn"),
    error: shell.querySelector("#loginError"),
    userbar,
    userMenuTrigger: userbar.querySelector("#userMenuTrigger"),
    userMenu: userbar.querySelector("#userMenu"),
    profile: userbar.querySelector("#profileMenuBtn"),
    logout: userbar.querySelector("#logoutBtn"),
    currentUserName: userbar.querySelector("#currentUserName"),
    currentUserAvatar: userbar.querySelector("#currentUserAvatar"),
  };
}

async function handleLogin(event) {
  event.preventDefault();
  authEls.error.textContent = "";
  const username = authEls.username.value.trim();
  const password = authEls.password.value;

  try {
    if (authMode === "register") {
      const result = await publicApiJson("/api/register", {
        username,
        password,
        flowerName: authEls.flowerName.value.trim(),
        email: authEls.email.value.trim(),
        code: authEls.emailCode.value.trim(),
      });
      await finishLogin(result);
      showToast("账号注册成功。");
      return;
    }

    if (authMode === "reset") {
      await publicApiJson("/api/password/reset", {
        username,
        password,
        email: authEls.email.value.trim(),
        code: authEls.emailCode.value.trim(),
      });
      authEls.password.value = "";
      authEls.emailCode.value = "";
      setAuthMode("login");
      showToast("密码已重置，请使用新密码登录。");
      return;
    }

    const result = await publicApiJson("/api/login", { username, password });
    await finishLogin(result);
  } catch (error) {
    authEls.error.dataset.lastError = error?.message || "";
    authEls.error.textContent = authErrorText();
  }
}

async function sendRegisterEmailCode() {
  authEls.error.textContent = "";
  const username = authEls.username.value.trim();
  const email = authEls.email.value.trim();
  if (!username || !email) {
    authEls.error.textContent = "请先填写账号和邮箱。";
    return;
  }

  authEls.sendRegisterCode.disabled = true;
  try {
    await publicApiJson("/api/email/code", { username, email, purpose: authMode === "reset" ? "reset" : "register" });
    showToast("验证码已发送，请查看邮箱。");
  } catch {
    authEls.error.textContent = authMode === "reset" ? "验证码发送失败，请确认账号和绑定邮箱正确。" : "验证码发送失败，请确认账号未注册且邮箱正确。";
  } finally {
    authEls.sendRegisterCode.disabled = false;
  }
}

async function publicApiJson(path, body) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.error || `API request failed: ${path}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function finishLogin(result) {
  authToken = result.token;
  currentUser = result.user;
  resetDashboardYears();
  localStorage.setItem(AUTH_TOKEN_KEY, authToken);
  if (isAdminUser()) {
    state.contracts = [];
    state.payments = [];
    showApp();
    await loadAdminUsers();
    switchView("adminUsers", { replaceRoute: true });
    return;
  }
  applyLoadedState(await loadState());
  showApp();
  await persistGeneratedContractNumbersIfNeeded();
  restoreView({ preferRoute: true });
  resetContractForm();
}

function authErrorText() {
  const rawError = authEls.error.dataset.lastError || "";
  delete authEls.error.dataset.lastError;
  if (rawError === "Default password is disabled; reset it using the registered email") {
    return "默认密码已禁用，请通过绑定邮箱重置密码。";
  }
  if (rawError === "Too many login attempts") return "登录尝试过于频繁，请稍后再试。";
  if (authMode === "register") return "注册失败：账号已存在，或账号/密码格式不正确。";
  if (authMode === "reset") return "重置失败：账号不存在，或新密码格式不正确。";
  return "账号或密码不正确。";
}

function toggleUserMenu(event) {
  event.stopPropagation();
  setUserMenuOpen(authEls.userMenu.hidden);
}

function setUserMenuOpen(open) {
  authEls.userMenu.hidden = !open;
  authEls.userMenuTrigger.setAttribute("aria-expanded", String(open));
  authEls.userbar.classList.toggle("menu-open", open);
}

function closeUserMenuFromOutside(event) {
  if (!authEls.userMenu.hidden && !authEls.userbar.contains(event.target)) setUserMenuOpen(false);
}

function closeUserMenuOnEscape(event) {
  if (event.key !== "Escape" || authEls.userMenu.hidden) return;
  setUserMenuOpen(false);
  authEls.userMenuTrigger.focus();
}

async function handleLogout() {
  if (authToken) {
    try {
      await apiFetch("/api/logout", { method: "POST" });
    } catch {
      // Local logout should still proceed if the server is already down.
    }
  }
  handleLoggedOut();
}

function handleLoggedOut() {
  setUserMenuOpen(false);
  authToken = "";
  currentUser = null;
  pendingCollection = null;
  stateRevision = null;
  state.contracts = [];
  state.payments = [];
  localStorage.removeItem(AUTH_TOKEN_KEY);
  showLogin();
}

function showLogin() {
  setUserMenuOpen(false);
  setAuthMode("login");
  document.body.classList.add("auth-locked");
  document.body.classList.remove("admin-mode");
  authEls.shell.classList.add("active");
  authEls.password.value = "";
  if (location.pathname !== "/" && location.pathname !== "/login") {
    history.replaceState({}, "", "/login");
  }
  authEls.username.focus();
  window.dispatchEvent(new CustomEvent("contract:authchange"));
}

function showApp() {
  document.body.classList.remove("auth-locked");
  authEls.shell.classList.remove("active");
  setUserMenuOpen(false);
  const displayName = currentUser?.displayName || currentUser?.username || "用户";
  authEls.currentUserName.textContent = displayName;
  authEls.currentUserAvatar.textContent = [...displayName][0]?.toUpperCase() || "用";
  const admin = isAdminUser();
  document.body.classList.toggle("admin-mode", admin);
  els.navItems.forEach((item) => {
    const adminItem = item.classList.contains("admin-only");
    item.hidden = admin ? !adminItem : adminItem;
  });
  window.dispatchEvent(new CustomEvent("contract:authchange"));
}

function resetDashboardYears() {
  dashboardYears.annual = currentCalendarYear;
  dashboardYears.monthly = currentCalendarYear;
}

function populateProfile() {
  if (!currentUser || !els.profileForm) return;
  const displayName = currentUser.displayName || currentUser.flowerName || currentUser.username || "用户";
  els.profileUsername.value = currentUser.username || "";
  els.profileDisplayName.value = displayName;
  els.profileCurrentEmail.value = currentUser.email || "";
  els.profileCurrentEmail.placeholder = currentUser.email ? "" : "未绑定邮箱";
  els.profileHeroName.textContent = `${displayName}的个人资料`;
  els.profileAvatar.textContent = [...displayName][0]?.toUpperCase() || "用";
}

function applyProfileUser(user) {
  currentUser = { ...currentUser, ...user };
  showApp();
  populateProfile();
}

async function saveProfile(event) {
  event.preventDefault();
  const button = document.querySelector("#saveProfileBtn");
  const displayName = els.profileDisplayName.value.trim();
  if (!displayName) {
    els.profileDisplayName.reportValidity();
    return;
  }

  button.disabled = true;
  try {
    const result = await apiJson("/api/account/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName }),
    });
    applyProfileUser(result.user);
    showToast("个人资料已保存。");
  } catch (error) {
    showToast(profileErrorText(error, "资料保存失败，请稍后重试。"));
  } finally {
    button.disabled = false;
  }
}

async function sendProfileEmailCode() {
  const email = els.profileNewEmail.value.trim();
  if (!email || !els.profileNewEmail.checkValidity()) {
    els.profileNewEmail.reportValidity();
    return;
  }

  els.sendProfileEmailCodeBtn.disabled = true;
  try {
    await apiJson("/api/account/email-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    showToast("验证码已发送到新邮箱。");
  } catch (error) {
    showToast(profileErrorText(error, "验证码发送失败，请检查邮箱后重试。"));
  } finally {
    els.sendProfileEmailCodeBtn.disabled = false;
  }
}

async function saveProfileEmail(event) {
  event.preventDefault();
  const button = document.querySelector("#saveProfileEmailBtn");
  const email = els.profileNewEmail.value.trim();
  const code = els.profileEmailCode.value.trim();

  button.disabled = true;
  try {
    const result = await apiJson("/api/account/email", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    applyProfileUser(result.user);
    els.profileNewEmail.value = "";
    els.profileEmailCode.value = "";
    showToast("邮箱已修改。");
  } catch (error) {
    showToast(profileErrorText(error, "邮箱修改失败，请确认验证码正确且未过期。"));
  } finally {
    button.disabled = false;
  }
}

async function saveProfilePassword(event) {
  event.preventDefault();
  const button = document.querySelector("#saveProfilePasswordBtn");
  const currentPassword = els.profileCurrentPassword.value;
  const newPassword = els.profileNewPassword.value;
  const confirmPassword = els.profileConfirmPassword.value;
  if (newPassword !== confirmPassword) {
    showToast("两次输入的新密码不一致。");
    els.profileConfirmPassword.focus();
    return;
  }

  button.disabled = true;
  try {
    await apiJson("/api/account/password", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    els.profilePasswordForm.reset();
    showToast("密码已修改，请使用新密码重新登录。");
    handleLoggedOut();
  } catch (error) {
    showToast(profileErrorText(error, "密码修改失败，请稍后重试。"));
  } finally {
    button.disabled = false;
  }
}

function profileErrorText(error, fallback) {
  const messages = {
    "Display name must be 1-100 characters": "姓名需填写 1 至 100 个字符。",
    "Email is unchanged": "新邮箱与当前邮箱相同。",
    "Invalid email": "邮箱格式不正确。",
    "Invalid email code": "邮箱验证码不正确或已过期。",
    "Current password is incorrect": "当前密码不正确。",
    "Password must be 6-64 characters": "新密码需为 6 至 64 个字符。",
    "New password must be different": "新密码不能与当前密码相同。",
  };
  return messages[error?.message] || fallback;
}

function setAuthMode(mode) {
  authMode = mode;
  authEls.shell.dataset.mode = mode;
  authEls.error.textContent = "";
  authEls.password.required = true;
  const needsEmailCode = mode === "register" || mode === "reset";
  authEls.flowerName.required = mode === "register";
  authEls.email.required = needsEmailCode;
  authEls.emailCode.required = needsEmailCode;
  authEls.password.autocomplete = mode === "reset" ? "new-password" : "current-password";
  authEls.passwordLabel.childNodes[0].textContent = mode === "reset" ? "新密码" : "密码";
  authEls.title.textContent = mode === "register" ? "创建独立账号" : mode === "reset" ? "重置登录密码" : "登录工作台";
  authEls.description.textContent =
    mode === "register"
      ? "注册后会创建一个独立账号，只看到自己的合同数据。"
      : mode === "reset"
        ? "输入账号、绑定邮箱、验证码和新密码后重置登录密码。"
        : "请输入账号密码登录，不同账号只显示自己的合同数据。";
  authEls.submit.textContent = mode === "register" ? "注册并登录" : mode === "reset" ? "重置密码" : "登录";
}

function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = authToken;
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${API_BASE}${path}`, { ...options, headers }).then((response) => {
    if (response.status === 401 && authToken === token) handleLoggedOut();
    return response;
  });
}

async function apiJson(path, options = {}) {
  const response = await apiFetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || `API request failed: ${path}`);
    error.status = response.status;
    throw error;
  }
  return body;
}


function loadViewState() {
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_STATE_KEY) || "{}");
    const view = ["dashboard", "entry", "collection", "contracts", "detail", "profile", "adminUsers"].includes(saved.view)
      ? saved.view
      : "dashboard";
    return { view, detailId: saved.detailId || "" };
  } catch {
    return { view: "dashboard", detailId: "" };
  }
}

function persistViewState() {
  localStorage.setItem(VIEW_STATE_KEY, JSON.stringify({ view: currentView, detailId: activeDetailContractId }));
}

function restoreView(options = {}) {
  if (options.preferRoute) {
    currentView = viewFromPath(location.pathname) || "dashboard";
  }
  if (isAdminUser() && currentView !== "profile") {
    currentView = "adminUsers";
    activeDetailContractId = "";
  }
  if (currentView === "detail" && !findContract(activeDetailContractId)) {
    currentView = "contracts";
    activeDetailContractId = "";
  }
  switchView(currentView, { skipScroll: true });
}

function switchView(view, options = {}) {
  if (isAdminUser() && !["adminUsers", "profile"].includes(view)) view = "adminUsers";
  if (!isAdminUser() && view === "adminUsers") view = "dashboard";
  currentView = view;
  const viewMeta = {
    dashboard: { title: "总览", eyebrow: "回款工作台", description: "" },
    entry: { title: "合同录入", eyebrow: "合同管理", description: "录入合同主体信息，并拆分每一笔应收计划。" },
    collection: { title: "回款录入", eyebrow: "到账登记", description: "逐笔登记实际到账金额，系统自动累计回款进度。" },
    contracts: { title: "合同列表", eyebrow: "合同管理", description: "筛选、查看和维护全部合同及回款状态。" },
    detail: { title: "合同详情", eyebrow: "合同管理", description: "查看合同主体、分期计划与实际到账明细。" },
    profile: { title: "个人资料设置", eyebrow: "个人账号", description: "维护姓名、登录邮箱和密码。" },
    adminUsers: { title: "用户管理", eyebrow: "系统管理", description: "管理注册账号与用户密码。" },
  };
  const meta = viewMeta[view] || viewMeta.dashboard;
  els.pageTitle.textContent = meta.title;
  if (els.pageEyebrow) els.pageEyebrow.textContent = meta.eyebrow;
  if (els.pageDescription) els.pageDescription.textContent = meta.description;
  els.navItems.forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  Object.entries(els.views).forEach(([name, section]) => section.classList.toggle("active", name === view));
  if (!options.skipScroll) {
    document.querySelector(".app")?.scrollTo?.({ top: 0 });
    window.scrollTo({ top: 0 });
  }
  updateRouteForView(view, options);
  persistViewState();
  renderAll();
  window.dispatchEvent(new CustomEvent("contract:viewchange"));
}

function viewFromPath(pathname) {
  if (pathname === "/" || pathname === "/login") return "";
  return ROUTE_VIEWS[pathname] || "";
}

function updateRouteForView(view, options = {}) {
  const route = VIEW_ROUTES[view] || VIEW_ROUTES.dashboard;
  if (location.pathname === route) return;
  const method = options.replaceRoute ? "replaceState" : "pushState";
  history[method]({}, "", route);
}

window.addEventListener("popstate", () => {
  if (!authToken) {
    showLogin();
    return;
  }
  const nextView = viewFromPath(location.pathname) || "dashboard";
  switchView(nextView, { skipScroll: true, replaceRoute: true });
});

function renderAll() {
  if (currentView === "profile") {
    populateProfile();
  } else if (isAdminUser()) {
    renderAdminUsers();
  } else if (currentView === "dashboard") {
    renderDashboard();
  } else if (currentView === "contracts") {
    renderContractFilterOptions();
    renderContracts();
  } else if (currentView === "collection") {
    renderCollectionCompanyOptions();
  } else if (currentView === "detail") {
    renderContractDetail(activeDetailContractId);
  }
  window.dispatchEvent(new CustomEvent("contract:contentchange", { detail: { view: currentView } }));
}

function scheduleContractsRender() {
  cancelAnimationFrame(contractSearchFrame);
  contractSearchFrame = requestAnimationFrame(() => {
    contractSearchFrame = 0;
    renderContracts();
  });
}

function isAdminUser() {
  return Boolean(currentUser?.permissions?.manageUsers || currentUser?.isAdmin);
}

async function loadAdminUsers() {
  if (!isAdminUser()) return;
  try {
    const data = await apiJson("/api/admin/users", { cache: "no-store" });
    adminState.users = data.users || [];
    renderAdminUsers();
  } catch {
    showToast("用户列表加载失败，请确认管理员登录状态。");
  }
}

function renderAdminUsers() {
  if (!els.adminUserRows) return;
  if (!adminState.users.length) {
    els.adminUserRows.innerHTML = `<tr><td colspan="5" class="empty-cell">暂无注册用户</td></tr>`;
    return;
  }

  els.adminUserRows.innerHTML = adminState.users
    .map(
      (user) => `
        <tr data-username="${escapeAttribute(user.username)}">
          <td>${escapeHtml(user.username)}</td>
          <td>${escapeHtml(user.flowerName || user.displayName || "")}</td>
          <td>${escapeHtml(user.email || "")}</td>
          <td>${escapeHtml((user.createdAt || "").slice(0, 19).replace("T", " "))}</td>
          <td>
            <div class="admin-password-tools">
              <input class="admin-new-password" type="password" placeholder="新密码" />
              <input class="admin-email-code" inputmode="numeric" maxlength="6" placeholder="验证码" />
              <button class="ghost admin-send-code" type="button">发验证码</button>
              <button class="primary admin-reset-password" type="button">保存</button>
            </div>
          </td>
        </tr>
      `
    )
    .join("");

  els.adminUserRows.querySelectorAll(".admin-send-code").forEach((button) => {
    button.addEventListener("click", () => sendAdminPasswordCode(button.closest("tr")?.dataset.username, button));
  });
  els.adminUserRows.querySelectorAll(".admin-reset-password").forEach((button) => {
    button.addEventListener("click", () => resetAdminPassword(button.closest("tr"), button));
  });
}

async function sendAdminPasswordCode(username, button) {
  if (!username) return;
  button.disabled = true;
  try {
    await apiJson(`/api/admin/users/${encodeURIComponent(username)}/password-code`, { method: "POST" });
    showToast("验证码已发送到该用户邮箱。");
  } catch {
    showToast("验证码发送失败，请确认该用户已绑定邮箱。");
  } finally {
    button.disabled = false;
  }
}

async function resetAdminPassword(row, button) {
  const username = row?.dataset.username;
  const password = row?.querySelector(".admin-new-password")?.value || "";
  const code = row?.querySelector(".admin-email-code")?.value || "";
  if (!username || !password || !code) {
    showToast("请填写新密码和邮箱验证码。");
    return;
  }

  button.disabled = true;
  try {
    await apiJson(`/api/admin/users/${encodeURIComponent(username)}/password`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, code }),
    });
    row.querySelector(".admin-new-password").value = "";
    row.querySelector(".admin-email-code").value = "";
    showToast("密码已修改。");
  } catch {
    showToast("修改失败，请确认验证码正确且未过期。");
  } finally {
    button.disabled = false;
  }
}

function renderDashboard() {
  syncDashboardYearFilters();
  const annualYear = dashboardYears.annual;
  const monthlyYear = dashboardYears.monthly;
  const companies = companyStats();
  const total = sum(companies, "total");
  const paid = sum(companies, "paid");
  const pending = sum(companies, "pending");
  const upcoming = state.payments.filter((payment) => isUpcoming(payment)).reduce((totalAmount, payment) => totalAmount + remainingFor(payment), 0);
  const monthReceivable = state.payments.filter((payment) => isMonthReceivable(payment)).reduce((totalAmount, payment) => totalAmount + remainingFor(payment), 0);
  const overduePayments = state.payments.filter((payment) => isOverdue(payment));
  const overdue = overduePayments.reduce((totalAmount, payment) => totalAmount + remainingFor(payment), 0);
  const annualPaid =
    state.payments.reduce((totalCents, payment) => {
      return receiptsFor(payment).reduce((runningCents, receipt) => {
        return getYear(receipt.receivedDate) === annualYear ? runningCents + Math.round(Number(receipt.amount || 0) * 100) : runningCents;
      }, totalCents);
    }, 0) / 100;
  const rate = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;

  setText("#metricTotal", money(total));
  setText("#metricPaid", money(paid));
  setText("#metricPending", money(pending));
  setText("#metricAnnualPaid", money(annualPaid));
  setText("#metricAnnualPeriod", annualYear === currentCalendarYear ? "本年度累计到账" : `${annualYear} 年累计到账`);
  setText("#metricUpcoming", money(upcoming));
  setText("#metricMonthReceivable", money(monthReceivable));
  setText("#metricOverdue", overduePayments.length ? `${money(overdue)}（${overduePayments.length} 笔）` : "¥0");
  setText("#metricContracts", state.contracts.length);
  const overdueButton = document.querySelector('[data-dashboard-detail="overdue"]');
  if (overdueButton) overdueButton.classList.toggle("has-overdue", overduePayments.length > 0);
  setText("#collectionRate", `${rate}%`);
  document.querySelector("#collectionBar").style.width = `${rate}%`;
  renderMonthlyChart(monthlyYear);
  renderCompanyPieChart(companies);
  renderCompanyBarChart(companies);
  setupDashboardAutoScroll();

  const rank = companyRankRows(companies);

  els.companyRank.innerHTML = rank.length
    ? rankTable(rank)
    : `<div class="empty">暂无已回款数据</div>`;

  renderReminders();
}

function availableReceiptYears() {
  const years = new Set([currentCalendarYear, dashboardYears.annual, dashboardYears.monthly]);
  state.payments.forEach((payment) => {
    receiptsFor(payment).forEach((receipt) => {
      const year = getYear(receipt.receivedDate);
      if (year > 0) years.add(year);
    });
  });
  return [...years].sort((a, b) => b - a);
}

function syncDashboardYearFilters() {
  const options = availableReceiptYears()
    .map((year) => `<option value="${year}">${year} 年</option>`)
    .join("");
  for (const [select, year] of [
    [els.annualYearFilter, dashboardYears.annual],
    [els.monthlyYearFilter, dashboardYears.monthly],
  ]) {
    if (!select) continue;
    if (select.innerHTML !== options) select.innerHTML = options;
    select.value = String(year);
  }
}

function renderReminders() {
  let reminders = state.payments.filter((payment) => !payment.paid);
  reminders = applyReminderFilters(reminders);
  reminders.sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));

  els.reminderRows.innerHTML = reminders.length
    ? reminders.map(reminderRow).join("")
    : `<tr><td class="empty" colspan="7">暂无待提醒款项</td></tr>`;
}

function applyReminderFilters(payments) {
  return payments.filter((payment) => {
    const contract = findContract(payment.contractId);
    return Object.entries(reminderFilters).every(([field, value]) => {
      if (!value) return true;
      return reminderFilterValue(field, payment, contract) === value;
    });
  });
}

function reminderFilterValue(field, payment, contract) {
  const map = {
    contractNo: contract?.no || "",
    company: contract?.company || "",
    project: contract?.project || "",
    type: payment.type || "",
    dueMonth: payment.dueDate ? payment.dueDate.slice(0, 7) : "",
  };
  return map[field] || "";
}

function openReminderFilterMenu(field, target) {
  if (activeFilterMenu?.target === target) {
    closeReminderFilterMenu();
    return;
  }
  closeReminderFilterMenu();
  const options = reminderFilterOptions(field);
  const selected = reminderFilters[field] || "";
  const menu = document.createElement("div");
  menu.className = "filter-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", `${target.textContent.trim()}筛选`);
  const optionButton = (value, label) => `
    <button class="${value === selected ? "is-selected" : ""}" type="button" role="option" aria-selected="${value === selected}" data-value="${escapeAttribute(value)}">
      <span>${escapeHtml(label)}</span><i aria-hidden="true">✓</i>
    </button>`;
  menu.innerHTML = optionButton("", "全部") + options.map((value) => optionButton(value, formatReminderFilterOption(field, value))).join("");
  document.body.appendChild(menu);
  activeFilterMenu = { menu, target };
  target.setAttribute("aria-expanded", "true");
  positionReminderFilterMenu();
  menu.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      reminderFilters[field] = button.dataset.value;
      target.classList.toggle("active-filter", Boolean(button.dataset.value));
      closeReminderFilterMenu();
      renderReminders();
    });
  });
  setTimeout(() => {
    document.addEventListener("click", closeReminderFilterMenu, { once: true });
  });
  window.addEventListener("scroll", positionReminderFilterMenu, true);
  window.addEventListener("resize", positionReminderFilterMenu);
}

function reminderFilterOptions(field) {
  const values = state.payments
    .filter((payment) => !payment.paid)
    .map((payment) => reminderFilterValue(field, payment, findContract(payment.contractId)))
    .filter(Boolean);
  return [...new Set(values)].sort(sortByInitialAsc);
}

function formatReminderFilterOption(field, value) {
  if (field === "dueMonth") return `${value.slice(0, 4)}年${value.slice(5, 7)}月`;
  return value;
}

function closeReminderFilterMenu() {
  activeFilterMenu?.target?.setAttribute("aria-expanded", "false");
  document.querySelector(".filter-menu")?.remove();
  activeFilterMenu = null;
  window.removeEventListener("scroll", positionReminderFilterMenu, true);
  window.removeEventListener("resize", positionReminderFilterMenu);
}

function positionReminderFilterMenu() {
  if (!activeFilterMenu) return;
  const { menu, target } = activeFilterMenu;
  const rect = target.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) {
    closeReminderFilterMenu();
    return;
  }
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - menu.offsetHeight - 8)}px`;
}

function setupDashboardAutoScroll() {
  stopAutoScroll(els.companyBarChart);
  stopAutoScroll(els.companyRank);
}

function stopAutoScroll(element) {
  if (!element) return;
  const old = autoScrollers.get(element);
  if (old) cancelAnimationFrame(old.frame);
  autoScrollers.delete(element);
  if (element.dataset.autoScrollOriginal !== undefined) {
    element.innerHTML = element.dataset.autoScrollOriginal;
    delete element.dataset.autoScrollOriginal;
  }
  element.classList.remove("auto-scroll-playing");
  element.scrollTop = 0;
}

function setupAutoScroll(element, options = {}) {
  if (!element) return;
  const old = autoScrollers.get(element);
  if (old) cancelAnimationFrame(old.frame);
  if (element.dataset.autoScrollOriginal !== undefined) {
    element.innerHTML = element.dataset.autoScrollOriginal;
    delete element.dataset.autoScrollOriginal;
  }
  element.classList.remove("auto-scroll-playing");

  if (element.scrollHeight <= element.clientHeight + 1) return;

  const state = {
    frame: 0,
    paused: false,
    wait: options.startDelay ?? 0,
    speed: options.speed ?? 0.35,
    loopHeight: element.scrollHeight,
  };

  element.dataset.autoScrollOriginal = element.innerHTML;
  element.insertAdjacentHTML("beforeend", element.innerHTML);
  autoScrollers.set(element, state);
  element.classList.add("auto-scroll-playing");
  if (options.resetOnStart) element.scrollTop = 0;
  element.onmouseenter = () => {
    state.paused = true;
  };
  element.onmouseleave = () => {
    state.paused = false;
  };
  element.onfocusin = () => {
    state.paused = true;
  };
  element.onfocusout = () => {
    state.paused = false;
  };

  const step = () => {
    if (element.scrollHeight > element.clientHeight && !state.paused) {
      if (state.wait > 0) {
        state.wait -= 1;
      } else {
        element.scrollTop += state.speed;
        if (element.scrollTop >= state.loopHeight) {
          element.scrollTop -= state.loopHeight;
        }
      }
    }
    state.frame = requestAnimationFrame(step);
  };
  state.frame = requestAnimationFrame(() => {
    state.frame = requestAnimationFrame(step);
  });
}

function companyRankRows(companies = companyStats()) {
  return companies
    .map((item) => ({
      ...item,
      amount: item.paid,
      progress: item.total > 0 ? Math.round((item.paid / item.total) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount || sortByInitialAsc(a.company, b.company));
}

function rankTable(rows) {
  return `
    <div class="rank-table">
      <div class="rank-table-head">
        <span>序号</span>
        <span>公司名称</span>
        <span>已回款金额</span>
        <span>已回款进度</span>
        <span>待回款笔数</span>
      </div>
      ${rows
        .map(
          (item, index) => `
            <div class="rank-table-row">
              <span>${index + 1}</span>
              <strong title="${escapeAttribute(item.company)}">${escapeHtml(item.company)}</strong>
              <span>${money(item.amount)}</span>
              <span class="rank-progress-cell">
                <i class="mini-progress"><b style="width:${Math.min(100, item.progress)}%"></b></i>
                ${item.progress}%
              </span>
              <span>${item.pendingPayments.length}</span>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function chartTheme() {
  const styles = getComputedStyle(document.documentElement);
  const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  return {
    grid: read("--chart-grid", "#e8e8ed"),
    axis: read("--chart-axis", "#c6c6cb"),
    barTop: read("--chart-bar-top", "#0071e3"),
    barBottom: read("--chart-bar-bottom", "#0071e3"),
    palette: Array.from({ length: 10 }, (_, index) => read(`--chart-${index + 1}`, "#0071e3")),
  };
}

function renderMonthlyChart(year) {
  const monthlyCents = Array.from({ length: 12 }, () => 0);
  state.payments.forEach((payment) => {
    receiptsFor(payment).forEach((receipt) => {
      if (getYear(receipt.receivedDate) !== year) return;
      const month = Number((receipt.receivedDate || "").slice(5, 7));
      if (month >= 1 && month <= 12) monthlyCents[month - 1] += Math.round(Number(receipt.amount || 0) * 100);
    });
  });
  const monthly = monthlyCents.map((cents) => cents / 100);

  const max = Math.max(...monthly, 1);
  const yMax = monthlyAxisMax(max);
  const theme = chartTheme();
  const ticks = Array.from({ length: 5 }, (_, index) => Math.round((yMax / 4) * index));
  const bars = monthly
    .map((value, index) => {
      const month = index + 1;
      const height = Math.round((value / yMax) * 118);
      const x = 66 + index * 43;
      const y = 132 - height;
      return `
        <g class="monthly-bar-group" data-month="${month}" tabindex="0" role="button" aria-label="${year}年${month}月回款明细">
          <rect class="monthly-bar-bg" x="${x}" y="14" width="26" height="118" rx="13"></rect>
          <rect class="monthly-bar" x="${x}" y="${y}" width="26" height="${height}" rx="13" fill="url(#monthlyGradient)">
            <title>${month}月：${numberText(value)}</title>
          </rect>
          <text x="${x + 13}" y="156" text-anchor="middle" class="chart-label">${month}月</text>
          <g class="monthly-tooltip">
            <rect x="${x - 17}" y="${Math.max(4, y - 32)}" width="60" height="22" rx="6"></rect>
            <text x="${x + 13}" y="${Math.max(19, y - 17)}" text-anchor="middle">${numberText(value)}</text>
          </g>
        </g>
      `;
    })
    .join("");
  const tickLines = ticks
    .map((tick) => {
      const y = 132 - (tick / yMax) * 118;
      return `
        <g>
          <line x1="54" y1="${y}" x2="596" y2="${y}" stroke="${theme.grid}"></line>
          <text x="48" y="${y + 4}" text-anchor="end" class="chart-label">${axisNumberText(tick)}</text>
        </g>
      `;
    })
    .join("");

  els.monthlyChart.innerHTML = `
    <svg viewBox="0 0 620 170" preserveAspectRatio="none" role="img" aria-label="${year}年每月回款金额柱状图">
      <defs>
        <linearGradient id="monthlyGradient" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="${theme.barTop}"></stop>
          <stop offset="100%" stop-color="${theme.barBottom}"></stop>
        </linearGradient>
      </defs>
      ${tickLines}
      <line x1="54" y1="132" x2="596" y2="132" stroke="${theme.axis}"></line>
      ${bars}
    </svg>
  `;
  bindMonthlyChartDetail(year);
}

function bindMonthlyChartDetail(year) {
  els.monthlyChart.querySelectorAll(".monthly-bar-group").forEach((group) => {
    const open = () => openDashboardDetail("monthly", { year, month: Number(group.dataset.month || 0) });
    group.addEventListener("click", open);
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
  });
}

function renderCompanyPieChart(companies) {
  const data = companies.filter((item) => item.total > 0);
  if (!data.length) {
    els.companyPieChart.innerHTML = `<div class="empty">暂无合同金额数据</div>`;
    return;
  }

  const total = sum(data, "total");
  const colors = chartTheme().palette;
  const cx = 170;
  const cy = 170;
  const radius = 132;
  let start = 0;
  const pieItems = data.map((item, index) => {
    const end = start + item.total / total;
    const startAngle = start * 360;
    const endAngle = end * 360;
    const midAngle = (startAngle + endAngle) / 2;
    start = end;
    return {
      ...item,
      color: colors[index % colors.length],
      percent: total > 0 ? (item.total / total) * 100 : 0,
      path: describeArc(cx, cy, radius, startAngle, endAngle),
    };
  });

  const sectors = pieItems
    .map((item) => {
      return `
        <g class="pie-sector-group">
          <path class="pie-sector" d="${item.path}" fill="${item.color}" fill-opacity="0.96" stroke="#fff" stroke-width="2" data-name="${escapeAttribute(item.company)}" data-value="${numberText(item.total)}" data-percent="${item.percent.toFixed(1)}%">
            <title>${escapeHtml(item.company)}：${numberText(item.total)} (${item.percent.toFixed(1)}%)</title>
          </path>
        </g>
      `;
    })
    .join("");
  const legend = pieItems
    .map(
      (item, index) => `
        <button class="pie-compass-item" type="button" style="--legend-color:${item.color}" data-name="${escapeAttribute(item.company)}" data-value="${numberText(item.total)}" data-percent="${item.percent.toFixed(1)}%">
          <i></i>
          <span>${escapeHtml(item.company)}</span>
          <strong>${item.percent.toFixed(1)}%</strong>
        </button>
      `
    )
    .join("");

  els.companyPieChart.innerHTML = `
    <div class="pie-chart-layout pie-tooltip-layout">
      <svg viewBox="0 0 340 340" role="img" aria-label="合作客户总计饼图">
        <g class="pie-sector-layer">${sectors}</g>
      </svg>
      <div class="pie-compass-legend">${legend}</div>
      <div class="pie-hover-tooltip" id="pieHoverTooltip"></div>
    </div>
  `;
  bindPieTooltip();
}

function bindPieTooltip() {
  const tooltip = els.companyPieChart.querySelector("#pieHoverTooltip");
  if (!tooltip) return;
  let tooltipFrame = 0;
  let pointer = null;

  const show = (target) => {
    tooltip.innerHTML = `
      <strong>${escapeHtml(target.dataset.name || "")}</strong>
      <span>合同金额：${escapeHtml(target.dataset.value || "0")}</span>
      <span>占比：${escapeHtml(target.dataset.percent || "0%")}</span>
    `;
    tooltip.classList.add("show");
  };
  const schedulePosition = (clientX, clientY) => {
    pointer = { clientX, clientY };
    if (tooltipFrame) return;
    tooltipFrame = requestAnimationFrame(() => {
      tooltipFrame = 0;
      if (!pointer) return;
      const box = els.companyPieChart.getBoundingClientRect();
      tooltip.style.left = `${Math.max(8, Math.min(pointer.clientX - box.left + 14, box.width - 190))}px`;
      tooltip.style.top = `${Math.max(8, pointer.clientY - box.top - 18)}px`;
    });
  };
  const hide = () => {
    pointer = null;
    tooltip.classList.remove("show");
  };

  els.companyPieChart.querySelectorAll(".pie-sector, .pie-compass-item").forEach((target) => {
    target.addEventListener("pointerenter", (event) => {
      show(target);
      schedulePosition(event.clientX, event.clientY);
    });
    target.addEventListener("pointermove", (event) => schedulePosition(event.clientX, event.clientY));
    target.addEventListener("pointerleave", hide);
    target.addEventListener("focus", () => {
      const rect = target.getBoundingClientRect();
      show(target);
      schedulePosition(rect.left + rect.width / 2, rect.top + rect.height / 2);
    });
    target.addEventListener("blur", hide);
  });
}

function renderCompanyBarChart(companies) {
  const data = companies
    .filter((item) => item.total > 0 && item.pending > 0)
    .sort((a, b) => b.pending - a.pending || sortByInitialAsc(a.company, b.company));
  if (!data.length) {
    els.companyBarChart.innerHTML = `<div class="empty">暂无待回款公司明细</div>`;
    return;
  }
  const max = Math.max(...data.map((item) => item.total), 1);
  els.companyBarChart.innerHTML = data
    .map((item) => {
      const paidWidth = Math.max(2, Math.round((item.paid / max) * 100));
      const pendingWidth = Math.max(2, Math.round((item.pending / max) * 100));
      const totalWidth = Math.max(2, Math.round((item.total / max) * 100));
      return `
        <div class="company-bar-row">
          <div class="company-bar-name">${escapeHtml(item.company)}</div>
          <div class="company-bar-lines">
            <div class="company-bar-line"><span class="bar paid-bar" style="width:${paidWidth}%" title="已回款总额：${money(item.paid)}"></span><strong>${money(item.paid)}</strong></div>
            <div class="company-bar-line"><span class="bar pending-bar" style="width:${pendingWidth}%" title="待回款总额：${money(item.pending)}"></span><strong>${money(item.pending)}</strong></div>
            <div class="company-bar-line"><span class="bar total-bar" style="width:${totalWidth}%" title="合同总价：${money(item.total)}"></span><strong>${money(item.total)}</strong></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function companyStats() {
  const stats = new Map();
  const contractById = new Map();
  const receivedCentsByContract = new Map();

  state.contracts.forEach((contract) => {
    const company = contract.company || "未填写公司";
    const item =
      stats.get(company) ||
      {
        company,
        totalCents: 0,
        paidCents: 0,
        pendingCents: 0,
        contractCount: 0,
        pendingPayments: [],
      };
    item.totalCents += Math.round(Number(contract.amount || 0) * 100);
    item.contractCount += 1;
    stats.set(company, item);
    contractById.set(contract.id, contract);
  });

  state.payments.forEach((payment) => {
    const contract = contractById.get(payment.contractId);
    if (!contract) return;
    receivedCentsByContract.set(
      contract.id,
      (receivedCentsByContract.get(contract.id) || 0) + Math.round(receivedFor(payment) * 100)
    );
    if (!payment.paid) stats.get(contract.company || "未填写公司").pendingPayments.push(payment);
  });

  state.contracts.forEach((contract) => {
    const item = stats.get(contract.company || "未填写公司");
    const contractCents = Math.round(Number(contract.amount || 0) * 100);
    const paidCents = receivedCentsByContract.get(contract.id) || 0;
    item.paidCents += paidCents;
    item.pendingCents += Math.max(contractCents - paidCents, 0);
  });

  return [...stats.values()].map(({ totalCents, paidCents, pendingCents, ...item }) => ({
    ...item,
    total: totalCents / 100,
    paid: paidCents / 100,
    pending: pendingCents / 100,
  }));
}

function renderContracts() {
  const keyword = document.querySelector("#contractSearch").value.trim().toLowerCase();
  const companyFilter = els.contractCompanyFilter.value;
  const statusFilter = els.contractStatusFilter.value;
  const payModeFilter = els.contractPayModeFilter.value;
  const rows = state.contracts
    .filter((contract) => `${contract.no} ${contract.company} ${contract.project}`.toLowerCase().includes(keyword))
    .filter((contract) => !companyFilter || contract.company === companyFilter)
    .filter((contract) => !statusFilter || contractStatusKey(contract) === statusFilter)
    .filter((contract) => !payModeFilter || contractPayModeKey(contract) === payModeFilter)
    .sort(compareContracts);

  els.contractRows.innerHTML = rows.length
    ? rows.map(contractRow).join("")
    : `<tr><td class="empty" colspan="9">暂无合同，点击“新增合同”开始录入</td></tr>`;
  renderContractSortHeads();
}

function renderContractFilterOptions() {
  const current = els.contractCompanyFilter.value;
  const companies = [...new Set(state.contracts.map((contract) => contract.company).filter(Boolean))].sort(sortByInitialAsc);
  els.contractCompanyFilter.innerHTML = `
    <option value="">全部公司</option>
    ${companies.map((company) => `<option value="${escapeAttribute(company)}">${escapeHtml(company)}</option>`).join("")}
  `;
  els.contractCompanyFilter.value = companies.includes(current) ? current : "";
}

function setContractSort(key) {
  if (contractListState.sortKey === key) {
    contractListState.sortDirection = contractListState.sortDirection === "asc" ? "desc" : "asc";
  } else {
    contractListState.sortKey = key;
    contractListState.sortDirection = ["amount", "installments", "rate", "signedDate"].includes(key) ? "desc" : "asc";
  }
  renderContracts();
}

function renderContractSortHeads() {
  document.querySelectorAll("[data-contract-sort]").forEach((button) => {
    const active = button.dataset.contractSort === contractListState.sortKey;
    button.classList.toggle("active-sort", active);
    button.dataset.direction = active ? contractListState.sortDirection : "";
  });
}

function compareContracts(a, b) {
  const direction = contractListState.sortDirection === "asc" ? 1 : -1;
  const key = contractListState.sortKey;
  const aValue = contractSortValue(a, key);
  const bValue = contractSortValue(b, key);
  if (typeof aValue === "number" || typeof bValue === "number") {
    return ((Number(aValue) || 0) - (Number(bValue) || 0)) * direction;
  }
  return String(aValue || "").localeCompare(String(bValue || ""), "zh-Hans-CN", { sensitivity: "base" }) * direction;
}

function contractSortValue(contract, key) {
  const paid = paidAmountForContract(contract.id);
  const rate = contract.amount > 0 ? Math.min(100, Math.round((paid / contract.amount) * 100)) : 0;
  const map = {
    no: contract.no,
    company: contract.company,
    project: contract.project,
    signedDate: contract.signedDate,
    amount: Number(contract.amount || 0),
    payMode: contract.payByRatio ? "按比例支付" : "按金额支付",
    installments: Number(contract.totalInstallments || paymentsFor(contract.id).length || 0),
    rate,
  };
  return map[key] ?? "";
}

function contractPayModeKey(contract) {
  return contract.payByRatio ? "ratio" : "amount";
}

function contractStatusKey(contract) {
  return contractStatus(contract).key;
}

function contractStatus(contract) {
  const payments = paymentsFor(contract.id);
  const unpaid = payments.filter((payment) => !payment.paid);
  if (!unpaid.length) return { key: "paid", label: "已结清" };
  const maxOverdueDays = Math.max(0, ...unpaid.map(overdueDays));
  if (maxOverdueDays > 0) return { key: "overdue", label: `逾期 ${maxOverdueDays} 天` };
  return { key: "pending", label: "待回款" };
}

function renderContractDetail(id) {
  const contract = findContract(id);
  if (!contract) {
    els.contractDetailFields.innerHTML = `<div class="empty">未找到合同</div>`;
    els.detailPaymentRows.innerHTML = `<tr><td class="empty" colspan="9">暂无回款明细</td></tr>`;
    els.detailPaymentSummary.textContent = "";
    return;
  }

  const payments = paymentsFor(contract.id).sort((a, b) => a.installmentNo - b.installmentNo);
  const paidAmount = paidAmountForContract(contract.id);
  const pendingAmount = pendingAmountForContract(contract.id);

  els.contractDetailFields.innerHTML = [
    detailField("合同编号", contract.no),
    detailField("公司名称", contract.company),
    detailField("项目名称", contract.project),
    detailField("合同签订时间", formatDate(contract.signedDate)),
    detailField("合同总金额", moneyExact(contract.amount)),
    detailField("是否按照比例支付", contract.payByRatio ? "是" : "否"),
    detailField("总计笔数", contract.totalInstallments || payments.length),
    detailField("已回款金额", moneyExact(paidAmount)),
    detailField("待回款金额", moneyExact(pendingAmount)),
  ].join("");

  els.detailPaymentSummary.textContent = `共 ${payments.length} 笔，已回款 ${moneyExact(paidAmount)}，待回款 ${moneyExact(pendingAmount)}`;
  els.detailPaymentRows.innerHTML = payments.length
    ? payments.map(detailPaymentRow).join("")
    : `<tr><td class="empty" colspan="9">暂无回款明细</td></tr>`;
}

function detailField(label, value) {
  return `<div class="detail-field"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function detailPaymentRow(payment) {
  const status = paymentStatus(payment);
  const received = receivedFor(payment);
  const receivedText = payment.paid
    ? moneyExact(received)
    : received > 0
      ? `${moneyExact(received)}（还差 ${moneyExact(remainingFor(payment))}）`
      : "未收款";
  return `
    <tr>
      <td>第 ${payment.installmentNo} 笔</td>
      <td>${escapeHtml(payment.type || "-")}</td>
      <td>${escapeHtml(payment.ratio || "-")}</td>
      <td>${moneyExact(payment.amount)}</td>
      <td>${receivedText}</td>
      <td>${formatDate(payment.dueDate)}</td>
      <td>${formatDate(actualCollectionDate(payment))}</td>
      <td>${escapeHtml(payment.note || "-")}</td>
      <td><span class="status ${status.key}">${status.label}</span></td>
    </tr>
  `;
}

function openContractDetail(id) {
  activeDetailContractId = id;
  switchView("detail");
  renderContractDetail(id);
}

function renderCollectionCompanyOptions() {
  const currentCompany = els.collectionCompany.value;
  const companies = [
    ...new Set(
      state.contracts
        .filter((contract) => contract.company)
        .filter((contract) => paymentsFor(contract.id).some((payment) => !payment.paid))
        .map((contract) => contract.company)
    ),
  ].sort();
  els.collectionCompany.innerHTML = companies.length
    ? `<option value="">请选择公司</option>${companies.map((company) => `<option value="${escapeAttribute(company)}">${escapeHtml(company)}</option>`).join("")}`
    : `<option value="">暂无公司，请先录入合同</option>`;
  if (companies.includes(currentCompany)) els.collectionCompany.value = currentCompany;
  renderCollectionPaymentOptions();
}

function renderCollectionPaymentOptions() {
  const company = els.collectionCompany.value;
  const payments = collectionPaymentsForCompany(company);
  const currentPayment = els.collectionPayment.value;

  els.collectionPayment.innerHTML = payments.length
    ? `<option value="">请选择对应笔数</option>${payments.map(collectionPaymentOption).join("")}`
    : `<option value="">暂无可选款项</option>`;
  if (payments.some((payment) => payment.id === currentPayment)) els.collectionPayment.value = currentPayment;
  updateCollectionDetail();
}

function collectionPaymentOption(payment) {
  const contract = findContract(payment.contractId);
  const status = payment.paid ? "已回款" : "待回款";
  const label = `${contract?.project || "未命名项目"}｜第 ${payment.installmentNo} 笔｜${payment.type || "款项"}｜${status}`;
  return `<option value="${escapeAttribute(payment.id)}">${escapeHtml(label)}</option>`;
}

function collectionPaymentsForCompany(company) {
  if (!company) return [];
  const contractIds = state.contracts
    .filter((contract) => contract.company === company)
    .map((contract) => contract.id);
  return state.payments
    .filter((payment) => contractIds.includes(payment.contractId) && !payment.paid)
    .sort((a, b) => Number(a.paid) - Number(b.paid) || (a.dueDate || "").localeCompare(b.dueDate || "") || a.installmentNo - b.installmentNo);
}

function updateCollectionDetail() {
  const payment = state.payments.find((item) => item.id === els.collectionPayment.value);
  const contract = payment ? findContract(payment.contractId) : null;

  if (!payment || !contract) {
    els.collectionAmount.value = "";
    els.collectionDate.value = "";
    els.collectionDate.type = "text";
    els.collectionDetail.textContent = "请选择公司和对应笔数";
    return;
  }

  const remaining = remainingFor(payment);
  els.collectionAmount.value = remaining > 0 ? remaining.toFixed(2) : "";
  els.collectionDate.value = todayString();
  els.collectionDate.type = "date";
  const status = paymentStatus(payment);
  els.collectionDetail.innerHTML = `
    <span>合同编号：${escapeHtml(contract.no)}</span>
    <span>项目名称：${escapeHtml(contract.project)}</span>
    <span>本期应收：${moneyExact(payment.amount)}</span>
    <span>已收：${moneyExact(receivedFor(payment))}</span>
    <span>剩余应收：${moneyExact(remaining)}</span>
    <span>预计回款：${formatDate(payment.dueDate)}</span>
    <span>当前状态：${status.label}</span>
  `;
}

async function saveCollection() {
  const button = els.saveCollectionBtn;
  const token = authToken;
  if (button.disabled || !token) return;
  const payments = state.payments;
  const payment = payments.find((item) => item.id === els.collectionPayment.value);
  if (!payment) {
    showToast("请选择需要录入回款的笔数。");
    return;
  }
  const amount = Number(els.collectionAmount.value);
  const receivedDate = els.collectionDate.value;
  if (!(amount > 0 && amount <= 1_000_000_000_000) || Math.round(amount * 100) / 100 !== amount) {
    showToast("请输入有效的到账金额，最多两位小数。");
    return;
  }
  if (!receivedDate) {
    showToast("请选择本次到账日期。");
    return;
  }
  if (!els.collectionForm.reportValidity()) return;
  const revision = stateRevision;
  if (!Number.isSafeInteger(revision) || revision < 0) {
    showToast("请刷新回款数据后再保存。");
    return;
  }

  const previous = pendingCollection?.token === token ? pendingCollection.request : null;
  const retry = previous && previous.paymentId === payment.id && previous.amount === amount &&
    previous.receivedDate === receivedDate;
  const remaining = remainingFor(payment);
  const allowOverpayment = retry ? previous.allowOverpayment : Math.round(amount * 100) > Math.round(remaining * 100);
  if (!retry && allowOverpayment && !confirm(`本次到账 ${moneyExact(amount)} 超过本期剩余应收 ${moneyExact(remaining)}，仍要记录吗？`)) {
    return;
  }
  const request = { id: retry ? previous.id : createId(), paymentId: payment.id, amount, receivedDate, revision, allowOverpayment };
  pendingCollection = { token, request };

  const buttonText = button.textContent;
  button.disabled = true;
  button.textContent = "保存中…";
  try {
    const result = await apiJson("/api/collections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(20_000),
    });
    if (authToken !== token) return;

    const receipt = result?.receipt;
    if (result?.ok !== true || receipt?.id !== request.id || receipt.amount !== amount ||
        receipt.receivedDate !== receivedDate || typeof receipt.note !== "string" ||
        !Number.isSafeInteger(result.revision) || result.revision < 0 || typeof result.replayed !== "boolean" ||
        typeof result.paid !== "boolean" || !Number.isFinite(result.remainingAmount) || result.remainingAmount < 0) {
      showToast("回款保存结果未确认，请保持款项、金额和日期不变后重试。");
      return;
    }

    let synced = false;
    // A replay or a newer revision may include changes outside this form.
    if (!result.replayed && stateRevision === revision && state.payments === payments && result.revision === revision + 1 &&
        !payment.collections.some((item) => item.id === receipt.id)) {
      const updated = recomputePayment({ ...payment, collections: [...payment.collections, receipt] });
      if (updated.paid === result.paid && Math.round(remainingFor(updated) * 100) === Math.round(result.remainingAmount * 100)) {
        Object.assign(payment, updated);
        stateRevision = result.revision;
        renderAll();
        synced = true;
      }
    }
    if (!synced) synced = await reloadStateAfterConflict({ minimumRevision: result.revision });
    if (authToken !== token) return;
    if (!synced) {
      showToast("回款已保存，列表暂未刷新，请刷新页面核对。");
      return;
    }
    pendingCollection = null;
    showToast(result.paid ? "回款已保存，本期已收满。" : `回款已保存，本期还差 ${moneyExact(result.remainingAmount)}。`);
  } catch (error) {
    if (authToken !== token) return;
    if (error.status === 400) {
      pendingCollection = null;
      showToast(error.message === "Confirm the amount above the outstanding balance"
        ? "本次到账金额超过剩余应收，请核对后再确认保存。"
        : "回款未保存，请检查到账金额和回款日期。");
    } else if (error.status === 404 || error.status === 409) {
      pendingCollection = null;
      const refreshed = await reloadStateAfterConflict({ preserveCollectionDraft: true });
      if (authToken !== token) return;
      showToast(refreshed
        ? error.status === 404 ? "该款项已不可登记，请重新选择。" : "回款数据已更新，请核对最新余额后再保存。"
        : "回款数据有变化，请刷新页面后重新核对。");
    } else {
      showToast("回款保存结果未确认，请保持款项、金额和日期不变后重试。");
    }
  } finally {
    button.disabled = false;
    button.textContent = buttonText;
  }
}

function reminderRow(payment) {
  const contract = findContract(payment.contractId);
  const status = paymentStatus(payment);
  const rowClass = isOverdue(payment) ? "row-overdue" : "";
  return `
    <tr class="${rowClass}">
      <td>${escapeHtml(contract?.no || "-")}</td>
      <td>${escapeHtml(contract?.company || "-")}</td>
      <td>${escapeHtml(contract?.project || "-")}</td>
      <td>${escapeHtml(payment.type || "-")}</td>
      <td>${formatDate(payment.dueDate)}</td>
      <td>${money(payment.amount)}</td>
      <td>
        <span class="status ${status.key}">${status.label}</span>
        <button class="link-btn" type="button" data-action="quick-collect" data-id="${escapeAttribute(payment.id)}">收款</button>
      </td>
    </tr>
  `;
}

// Jump straight to the 回款录入 view with this installment preselected, so a
// receipt can be recorded in one click from the dashboard reminder list.
function quickCollect(paymentId) {
  const payment = state.payments.find((item) => item.id === paymentId);
  if (!payment) return;
  const contract = findContract(payment.contractId);
  if (els.upcomingDialog?.open) els.upcomingDialog.close();
  switchView("collection");
  if (contract?.company) {
    els.collectionCompany.value = contract.company;
    renderCollectionPaymentOptions();
  }
  els.collectionPayment.value = paymentId;
  updateCollectionDetail();
  if (els.collectionAmount && typeof els.collectionAmount.focus === "function") els.collectionAmount.focus();
}

function contractRow(contract) {
  const paid = paidAmountForContract(contract.id);
  const rate = contract.amount > 0 ? Math.min(100, Math.round((paid / contract.amount) * 100)) : 0;
  const status = contractStatus(contract);
  const installments = contract.totalInstallments || paymentsFor(contract.id).length;
  return `
    <tr>
      <td><strong class="contract-no">${escapeHtml(contract.no)}</strong></td>
      <td><span class="company-name" title="${escapeAttribute(contract.company)}">${escapeHtml(contract.company)}</span></td>
      <td><span class="project-name" title="${escapeAttribute(contract.project)}">${escapeHtml(contract.project)}</span></td>
      <td>${formatDate(contract.signedDate)}</td>
      <td>${money(contract.amount)}</td>
      <td><span class="pay-mode">${contract.payByRatio ? "按比例支付" : "按金额支付"}</span></td>
      <td>${installments}</td>
      <td>
        <div class="rate-cell">
          <span class="status ${status.key}">${status.label}</span>
          <div class="mini-progress"><b style="width:${rate}%"></b></div>
          <strong>${rate}%</strong>
        </div>
      </td>
      <td>
        <div class="row-actions">
          <button type="button" data-action="open-detail" data-id="${escapeAttribute(contract.id)}">查看</button>
          <button type="button" data-action="edit-contract" data-id="${escapeAttribute(contract.id)}">编辑</button>
          <button class="danger-btn" type="button" data-action="delete-contract" data-id="${escapeAttribute(contract.id)}">删除</button>
        </div>
      </td>
    </tr>
  `;
}

function startNewContract() {
  activeDetailContractId = "";
  resetContractForm();
  switchView("entry");
}

function editContract(id) {
  const contract = findContract(id);
  if (!contract) return;
  activeDetailContractId = "";
  resetContractForm(false);
  els.entryTitle.textContent = "编辑合同";
  fields.contractId.value = contract.id;
  fields.contractNo.value = contract.no;
  fields.companyName.value = contract.company;
  fields.projectName.value = contract.project;
  fields.signedDate.value = contract.signedDate;
  fields.contractAmount.value = contract.amount;
  fields.payByRatio.value = String(Boolean(contract.payByRatio));
  fields.totalInstallments.value = contract.totalInstallments || paymentsFor(contract.id).length || 1;
  els.paymentEditorRows.innerHTML = "";
  paymentsFor(contract.id)
    .sort((a, b) => a.installmentNo - b.installmentNo)
    .forEach((payment) => addPaymentEditorRow(payment));
  syncRatioMode();
  recalcPaymentRows();
  switchView("entry");
}

function resetContractForm(fillDefault = true) {
  els.entryTitle.textContent = "新增合同";
  els.form.reset();
  fields.contractId.value = "";
  fields.signedDate.value = todayString();
  fields.payByRatio.value = "true";
  fields.totalInstallments.value = "3";
  els.paymentEditorRows.innerHTML = "";
  if (fillDefault) {
    for (let index = 1; index <= 3; index += 1) {
      addPaymentEditorRow({ installmentNo: index });
    }
  }
  syncRatioMode();
  recalcPaymentRows();
}

function syncRowsToInstallmentCount() {
  const target = Number(fields.totalInstallments.value || 0);
  if (!target || target < 1) return;
  let rows = [...els.paymentEditorRows.querySelectorAll(".payment-row")];
  while (rows.length < target) {
    addPaymentEditorRow({ installmentNo: rows.length + 1 });
    rows = [...els.paymentEditorRows.querySelectorAll(".payment-row")];
  }
  while (rows.length > target) {
    rows.at(-1).remove();
    rows = [...els.paymentEditorRows.querySelectorAll(".payment-row")];
  }
  renumberPaymentRows();
  recalcPaymentRows();
}

function addPaymentEditorRow(payment = {}) {
  const index = els.paymentEditorRows.querySelectorAll(".payment-row").length + 1;
  const row = document.createElement("div");
  row.className = "payment-row";
  row.innerHTML = `
    <select class="payment-type" required>
      <option value="">请选择款项类型</option>
      ${paymentTypeOptions(payment.type)}
    </select>
    <input class="payment-ratio ratio-column" type="number" min="0" max="100" step="0.01" placeholder="%" value="${escapeAttribute(stripPercent(payment.ratio || ""))}" />
    <input class="payment-amount" type="number" min="0" step="0.01" required placeholder="0.00" value="${Number(payment.amount || 0) || ""}" />
    <select class="payment-paid">
      <option value="false">否</option>
      <option value="true">是</option>
    </select>
    <input class="payment-due" type="${payment.dueDate ? "date" : "text"}" required placeholder="请选择时间" value="${escapeAttribute(payment.dueDate || "")}" />
    <input class="payment-note" placeholder="备注" value="${escapeAttribute(payment.note || "")}" />
    <button class="danger-btn remove-payment" type="button">删除</button>
  `;
  row.dataset.paymentId = payment.id || "";
  row.querySelector(".payment-type").setAttribute("aria-label", `第 ${index} 笔款项类型`);
  row.querySelector(".payment-ratio").setAttribute("aria-label", `第 ${index} 笔款项比例`);
  row.querySelector(".payment-amount").setAttribute("aria-label", `第 ${index} 笔款项金额`);
  row.querySelector(".payment-paid").setAttribute("aria-label", `第 ${index} 笔是否已回款`);
  row.querySelector(".payment-due").setAttribute("aria-label", `第 ${index} 笔预计回款时间`);
  row.querySelector(".payment-note").setAttribute("aria-label", `第 ${index} 笔备注`);
  row.querySelector(".payment-type").value = normalizePaymentType(payment.type);
  row.querySelector(".payment-paid").value = String(Boolean(payment.paid));
  row.querySelector(".remove-payment").addEventListener("click", () => {
    row.remove();
    syncInstallmentCountFromRows();
    renumberPaymentRows();
    recalcPaymentRows();
  });
  row.querySelector(".payment-type").addEventListener("change", () => {
    applyFullPaymentType(row);
    recalcPaymentRows();
  });
  row.querySelector(".payment-ratio").addEventListener("input", recalcPaymentRows);
  row.querySelector(".payment-amount").addEventListener("input", recalcPaymentRows);
  row.querySelector(".payment-paid").addEventListener("change", recalcPaymentRows);
  bindDatePlaceholder(row.querySelector(".payment-due"));
  els.paymentEditorRows.appendChild(row);
  syncRatioMode();
  applyFullPaymentType(row);
}

function paymentTypeOptions(selectedType = "") {
  const selected = normalizePaymentType(selectedType);
  return PAYMENT_TYPES.map((type) => `<option value="${type}" ${type === selected ? "selected" : ""}>${type}</option>`).join("");
}

function syncInstallmentCountFromRows() {
  fields.totalInstallments.value = els.paymentEditorRows.querySelectorAll(".payment-row").length || 1;
}

function applyFullPaymentType(row) {
  if (row.querySelector(".payment-type").value !== FULL_PAYMENT_TYPE) return;
  const ratioInput = row.querySelector(".payment-ratio");
  const amountInput = row.querySelector(".payment-amount");
  ratioInput.value = "100";
  amountInput.value = Number(fields.contractAmount.value || 0).toFixed(2);
}

function applyFullPaymentTypes() {
  els.paymentEditorRows.querySelectorAll(".payment-row").forEach((row) => applyFullPaymentType(row));
}

/* Apple 风格日期弹层：系统日历弹窗无法用 CSS 定制，这里自建一层，
   选中后仍写回原 <input type="date"> 的 YYYY-MM-DD 值，数据契约不变。 */
const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];
const datePicker = { root: null, input: null, month: null, active: "" };

function isoDay(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseIsoDay(value) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return isoDay(date) === String(value) ? date : null;
}

function labelDay(date) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function mondayOffset(date) {
  return (date.getDay() + 6) % 7;
}

function commitDate(value) {
  const input = datePicker.input;
  if (!input) return;
  input.type = value ? "date" : "text";
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function closeDatePicker({ focus = true } = {}) {
  if (!datePicker.root || datePicker.root.hidden) return;
  const input = datePicker.input;
  datePicker.root.hidden = true;
  datePicker.input = null;
  if (focus && input) input.focus({ preventScroll: true });
}

function renderDatePicker() {
  const root = datePicker.root;
  const view = datePicker.month;
  const selectedIso = datePicker.input ? String(datePicker.input.value || "") : "";
  const todayIso = todayString();
  root.querySelector(".date-pop-title").textContent = `${view.getFullYear()}年${view.getMonth() + 1}月`;

  const start = new Date(view.getFullYear(), view.getMonth(), 1 - mondayOffset(view));
  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const iso = isoDay(day);
    const classes = ["date-pop-day"];
    if (day.getMonth() !== view.getMonth()) classes.push("is-outside");
    if (iso === todayIso) classes.push("is-today");
    if (iso === selectedIso) classes.push("is-selected");
    const tabbable = iso === datePicker.active ? "" : ' tabindex="-1"';
    cells.push(`<button type="button" class="${classes.join(" ")}" data-day="${iso}" aria-label="${labelDay(day)}"${tabbable}>${day.getDate()}</button>`);
  }
  root.querySelector(".date-pop-grid").innerHTML = cells.join("");
}

function focusDatePickerDay(date) {
  datePicker.active = isoDay(date);
  datePicker.month = new Date(date.getFullYear(), date.getMonth(), 1);
  renderDatePicker();
  const cell = datePicker.root.querySelector(`[data-day="${datePicker.active}"]`);
  if (cell) cell.focus({ preventScroll: true });
}

function shiftDatePickerMonth(delta) {
  const base = parseIsoDay(datePicker.active) || datePicker.month;
  const shifted = new Date(base.getFullYear(), base.getMonth() + delta, 1);
  const lastDay = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
  focusDatePickerDay(new Date(shifted.getFullYear(), shifted.getMonth(), Math.min(base.getDate(), lastDay)));
}

function onDatePickerKeydown(event) {
  const current = parseIsoDay(datePicker.active);
  if (!current) return;
  const dayOffsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  const { key } = event;

  if (key in dayOffsets) {
    event.preventDefault();
    focusDatePickerDay(new Date(current.getFullYear(), current.getMonth(), current.getDate() + dayOffsets[key]));
  } else if (key === "PageUp" || key === "PageDown") {
    event.preventDefault();
    const months = key === "PageUp" ? -1 : 1;
    const shifted = new Date(current.getFullYear(), current.getMonth() + months, 1);
    const lastDay = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
    focusDatePickerDay(new Date(shifted.getFullYear(), shifted.getMonth(), Math.min(current.getDate(), lastDay)));
  } else if (key === "Home" || key === "End") {
    event.preventDefault();
    const offset = key === "Home" ? -mondayOffset(current) : 6 - mondayOffset(current);
    focusDatePickerDay(new Date(current.getFullYear(), current.getMonth(), current.getDate() + offset));
  } else if (key === "Enter" || key === " ") {
    event.preventDefault();
    commitDate(datePicker.active);
    closeDatePicker();
  } else if (key === "Escape") {
    event.preventDefault();
    closeDatePicker();
  } else if (key === "Tab") {
    closeDatePicker({ focus: false });
  }
}

function positionDatePicker(input) {
  const root = datePicker.root;
  const rect = input.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const margin = 8;
  const gap = 6;
  let top = rect.bottom + gap;
  if (top + box.height > window.innerHeight - margin) top = Math.max(margin, rect.top - gap - box.height);
  const left = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - box.width - margin));
  root.style.left = `${Math.round(left)}px`;
  root.style.top = `${Math.round(top)}px`;
}

function ensureDatePicker() {
  if (datePicker.root) return datePicker.root;
  const root = document.createElement("div");
  root.className = "date-pop";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "选择日期");
  root.hidden = true;
  root.innerHTML = `
    <header class="date-pop-head">
      <button class="date-pop-step" type="button" data-shift="-1" aria-label="上个月">‹</button>
      <span class="date-pop-title"></span>
      <button class="date-pop-step" type="button" data-shift="1" aria-label="下个月">›</button>
    </header>
    <div class="date-pop-week" aria-hidden="true">${WEEKDAY_LABELS.map((label) => `<span>${label}</span>`).join("")}</div>
    <div class="date-pop-grid"></div>
    <footer class="date-pop-foot">
      <button class="date-pop-clear" type="button">清除</button>
      <button class="date-pop-today" type="button">今天</button>
    </footer>
  `;

  root.addEventListener("click", (event) => {
    const step = event.target.closest(".date-pop-step");
    if (step) {
      shiftDatePickerMonth(Number(step.dataset.shift));
      return;
    }
    if (event.target.closest(".date-pop-today")) {
      commitDate(todayString());
      closeDatePicker();
      return;
    }
    if (event.target.closest(".date-pop-clear")) {
      commitDate("");
      closeDatePicker();
      return;
    }
    const cell = event.target.closest("[data-day]");
    if (cell) {
      commitDate(cell.dataset.day);
      closeDatePicker();
    }
  });
  root.addEventListener("keydown", onDatePickerKeydown);

  document.addEventListener("pointerdown", (event) => {
    if (root.hidden || root.contains(event.target) || event.target === datePicker.input) return;
    closeDatePicker({ focus: false });
  }, true);
  window.addEventListener("scroll", () => {
    if (!root.hidden && datePicker.input) positionDatePicker(datePicker.input);
  }, true);
  window.addEventListener("resize", () => closeDatePicker({ focus: false }));

  document.body.appendChild(root);
  datePicker.root = root;
  return root;
}

function openDatePicker(input) {
  const root = ensureDatePicker();
  datePicker.input = input;
  const current = parseIsoDay(input.value) || parseIsoDay(todayString());
  datePicker.active = isoDay(current);
  datePicker.month = new Date(current.getFullYear(), current.getMonth(), 1);
  root.hidden = false;
  renderDatePicker();
  positionDatePicker(input);
  const cell = root.querySelector(`[data-day="${datePicker.active}"]`);
  if (cell) cell.focus({ preventScroll: true });
}

function bindDatePlaceholder(input) {
  if (!input || input.dataset.datePickerBound === "true") return;
  input.dataset.datePickerBound = "true";
  input.classList.add("date-picker-input");

  // 空值时保持 text 以显示占位符；切换 type 会打断这次点击，因此只在写值时才切成 date。
  input.addEventListener("click", () => openDatePicker(input));
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openDatePicker(input);
  });
  input.addEventListener("blur", () => {
    if (!input.value) input.type = "text";
  });
}

/* 自绘下拉面板：Chrome 的 <select> 展开列表由系统绘制、吃不了 CSS，这里拦下展开动作
   自己画一层；选中值仍写回原 select 并派发 input/change，required 与既有监听都不变。 */
const selectPicker = { root: null, select: null, active: -1 };

function selectPopHost(select) {
  // dialog 在顶层渲染，面板必须挂进同一个宿主才不会被压在弹层下面。
  return select.closest("dialog") || document.body;
}

function selectFromTarget(target) {
  const select = target.closest("select");
  if (select) return select;
  const label = target.closest("label");
  if (!label) return null;
  const bound = label.htmlFor ? document.getElementById(label.htmlFor) : null;
  const control = bound || label.querySelector("select");
  return control instanceof HTMLSelectElement ? control : null;
}

function renderSelectPop() {
  const select = selectPicker.select;
  if (!select) return;
  selectPicker.root.innerHTML = Array.from(select.options)
    .map((option, index) => {
      const classes = ["select-pop-item"];
      if (index === select.selectedIndex) classes.push("is-selected");
      if (index === selectPicker.active) classes.push("is-active");
      if (option.disabled) classes.push("is-disabled");
      return `<div class="${classes.join(" ")}" data-index="${index}"><span>${escapeHtml(option.textContent.trim())}</span><i aria-hidden="true">✓</i></div>`;
    })
    .join("");
}

function highlightSelectItem(index, shouldScroll) {
  selectPicker.active = index;
  const items = selectPicker.root.querySelectorAll(".select-pop-item");
  for (const item of items) item.classList.toggle("is-active", Number(item.dataset.index) === index);
  if (shouldScroll) items[index]?.scrollIntoView({ block: "nearest" });
}

function moveSelectHighlight(delta) {
  const total = selectPicker.select.options.length;
  let next = selectPicker.active;
  for (let step = 0; step < total; step += 1) {
    next = (next + delta + total) % total;
    if (!selectPicker.select.options[next].disabled) break;
  }
  highlightSelectItem(next, true);
}

function positionSelectPop() {
  const { root, select } = selectPicker;
  if (root && !root.hidden && select?.isConnected) {
    const rect = select.getBoundingClientRect();
    if (rect.bottom >= 0 && rect.top <= window.innerHeight) {
      const gap = 6;
      root.style.width = `${Math.min(Math.max(rect.width, 140), window.innerWidth - 16)}px`;
      const popHeight = root.offsetHeight;
      const upward = rect.bottom + gap + popHeight > window.innerHeight - 8 && rect.top - gap - popHeight >= 8;
      root.classList.toggle("is-upward", upward);
      root.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - root.offsetWidth - 8))}px`;
      const top = upward ? rect.top - gap - popHeight : rect.bottom + gap;
      root.style.top = `${Math.max(8, Math.min(top, window.innerHeight - popHeight - 8))}px`;
      return;
    }
  }
  closeSelectPop();
}

function closeSelectPop() {
  const select = selectPicker.select;
  selectPicker.select = null;
  selectPicker.active = -1;
  select?.removeAttribute("aria-expanded");
  if (selectPicker.root) {
    selectPicker.root.hidden = true;
    selectPicker.root.innerHTML = "";
  }
}

function commitSelectOption(index) {
  const select = selectPicker.select;
  closeSelectPop();
  const option = select?.options?.[index];
  if (!select?.isConnected || !option || option.disabled) return;
  const changed = select.selectedIndex !== index;
  select.selectedIndex = index;
  if (changed) {
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  select.focus({ preventScroll: true });
}

function ensureSelectPop() {
  if (selectPicker.root) return selectPicker.root;
  const root = document.createElement("div");
  root.className = "select-pop";
  root.setAttribute("aria-hidden", "true");
  root.hidden = true;
  root.addEventListener("click", (event) => {
    const item = event.target.closest(".select-pop-item");
    if (item) commitSelectOption(Number(item.dataset.index));
  });
  root.addEventListener("pointermove", (event) => {
    const item = event.target.closest(".select-pop-item");
    if (!item) return;
    highlightSelectItem(Number(item.dataset.index), false);
  });
  document.body.appendChild(root);
  selectPicker.root = root;
  return root;
}

function openSelectPop(select) {
  if (selectPicker.select === select) {
    closeSelectPop();
    return;
  }
  closeSelectPop();
  const root = ensureSelectPop();
  selectPicker.select = select;
  selectPicker.active = Math.max(select.selectedIndex, 0);
  const host = selectPopHost(select);
  if (root.parentNode !== host) host.appendChild(root);
  root.hidden = false;
  select.setAttribute("aria-expanded", "true");
  renderSelectPop();
  positionSelectPop();
  highlightSelectItem(selectPicker.active, true);
}

document.addEventListener("pointerdown", (event) => {
  if (!(event.target instanceof Element)) return;
  const select = selectFromTarget(event.target);
  if (select) {
    if (select.disabled || !select.options.length) return;
    event.preventDefault();
    select.focus({ preventScroll: true });
    openSelectPop(select);
    return;
  }
  if (selectPicker.select && !event.target.closest(".select-pop")) closeSelectPop();
}, true);

document.addEventListener("keydown", (event) => {
  if (!(event.target instanceof Element)) return;
  const select = event.target.closest("select");
  if (!select) return;
  if (selectPicker.select !== select) {
    if (event.key === " " || (event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp"))) {
      event.preventDefault();
      openSelectPop(select);
    }
    return;
  }
  const last = select.options.length - 1;
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      moveSelectHighlight(1);
      break;
    case "ArrowUp":
      event.preventDefault();
      moveSelectHighlight(-1);
      break;
    case "Home":
      event.preventDefault();
      highlightSelectItem(0, true);
      break;
    case "End":
      event.preventDefault();
      highlightSelectItem(last, true);
      break;
    case "Enter":
    case " ":
      event.preventDefault();
      commitSelectOption(selectPicker.active);
      break;
    case "Escape":
      event.preventDefault();
      event.stopPropagation();
      closeSelectPop();
      break;
    case "Tab":
      closeSelectPop();
      break;
    default:
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) closeSelectPop();
  }
}, true);

window.addEventListener("scroll", positionSelectPop, true);
window.addEventListener("resize", closeSelectPop);

function syncRatioMode() {
  const byRatio = fields.payByRatio.value === "true";
  document.body.classList.toggle("amount-mode", !byRatio);
  els.paymentEditorRows.querySelectorAll(".payment-row").forEach((row) => {
    const ratioInput = row.querySelector(".payment-ratio");
    const amountInput = row.querySelector(".payment-amount");
    ratioInput.required = byRatio;
    ratioInput.disabled = !byRatio;
    amountInput.readOnly = byRatio;
  });
}

function recalcPaymentRows() {
  const contractAmount = Number(fields.contractAmount.value || 0);
  const byRatio = fields.payByRatio.value === "true";
  let total = 0;

  els.paymentEditorRows.querySelectorAll(".payment-row").forEach((row) => {
    const ratioInput = row.querySelector(".payment-ratio");
    const amountInput = row.querySelector(".payment-amount");
    if (byRatio) {
      const ratio = Number(ratioInput.value || 0);
      const amount = Math.round(contractAmount * ratio) / 100;
      amountInput.value = amount ? amount.toFixed(2) : "";
    }
    total += Number(amountInput.value || 0);
  });

  const diff = contractAmount - total;
  setText("#paymentTotal", money(total));
  setText("#paymentDiff", money(diff));
  document.querySelector("#paymentDiff").classList.toggle("diff-warn", Math.abs(diff) > 0.01);
}

function renumberPaymentRows() {
  els.paymentEditorRows.querySelectorAll(".payment-row").forEach(() => {});
}

async function saveContractWithPayments() {
  const token = authToken;
  if (!token) return;
  syncRatioMode();
  recalcPaymentRows();
  els.paymentEditorRows.querySelectorAll(".payment-type").forEach((select) => {
    const normalized = normalizePaymentType(select.value);
    if (normalized) select.value = normalized;
  });
  if (!els.form.reportValidity()) {
    const invalidField = els.form.querySelector(":invalid");
    invalidField?.classList.add("field-invalid");
    invalidField?.scrollIntoView({ behavior: "smooth", block: "center" });
    invalidField?.focus({ preventScroll: true });
    const fieldName = invalidField?.getAttribute("aria-label") || invalidField?.closest("label")?.childNodes[0]?.textContent?.trim() || "必填信息";
    showToast(`请检查：${fieldName}`);
    return;
  }

  const paymentRows = [...els.paymentEditorRows.querySelectorAll(".payment-row")];
  if (!paymentRows.length) {
    showToast("请至少录入一笔款项。");
    return;
  }
  const saveButton = document.querySelector("#saveContractBtn");
  saveButton.disabled = true;
  const originalButtonText = saveButton.textContent;
  saveButton.textContent = "保存中...";

  const previousState = cloneState();
  const revision = stateRevision;
  let optimisticContracts;
  let optimisticPayments;
  try {
    const id = fields.contractId.value || createId();
    const byRatio = fields.payByRatio.value === "true";
    const contract = {
      id,
      no: needsGeneratedContractNumber(fields.contractNo.value)
        ? generateContractNumber(fields.signedDate.value, id)
        : fields.contractNo.value.trim(),
      company: fields.companyName.value.trim(),
      project: fields.projectName.value.trim(),
      signedDate: fields.signedDate.value,
      amount: Number(fields.contractAmount.value || 0),
      payByRatio: byRatio,
      totalInstallments: Number(fields.totalInstallments.value || paymentRows.length),
    };
    fields.contractNo.value = contract.no;

    const nextPayments = paymentRows.map((row, index) => {
      const paid = row.querySelector(".payment-paid").value === "true";
      const existingPayment = row.dataset.paymentId ? state.payments.find((payment) => payment.id === row.dataset.paymentId) : null;
      const dueDate = row.querySelector(".payment-due").value;
      const paymentId = row.dataset.paymentId || createId();
      const amount = Number(row.querySelector(".payment-amount").value || 0);
      // Preserve any manually-recorded receipts (those are managed in 回款录入).
      // The entry form only edits the installment plan, so keep the existing
      // ledger; if there is none yet, honor the simple 已回款 toggle as one full receipt.
      const existingCollections = existingPayment && Array.isArray(existingPayment.collections) ? existingPayment.collections : [];
      const collections = existingCollections.length
        ? existingCollections
        : paid && amount > 0
          ? [{ id: createId(), amount, receivedDate: dueDate || todayString(), note: "" }]
          : [];
      return recomputePayment({
        id: paymentId,
        contractId: id,
        installmentNo: index + 1,
        type: row.querySelector(".payment-type").value.trim(),
        ratio: byRatio ? `${Number(row.querySelector(".payment-ratio").value || 0)}%` : "",
        amount,
        paid,
        dueDate,
        paidDate: paid ? existingPayment?.paidDate || dueDate || "" : "",
        collectionRecorded: paid ? Boolean(existingPayment?.collectionRecorded) : false,
        note: row.querySelector(".payment-note").value.trim(),
        collections,
      });
    });

    const index = state.contracts.findIndex((item) => item.id === id);
    if (index >= 0) state.contracts[index] = contract;
    else state.contracts.push(contract);
    state.payments = state.payments.filter((payment) => payment.contractId !== id).concat(nextPayments);
    optimisticContracts = state.contracts;
    optimisticPayments = state.payments;
    const saved = await persistState();
    if (!saved || authToken !== token) return;
    renderAll();
    showToast("合同已保存，款项明细已同步更新。");
    switchView("contracts");
  } catch (error) {
    if (authToken !== token) return;
    if (stateRevision !== revision || state.contracts !== optimisticContracts || state.payments !== optimisticPayments) {
      const refreshed = await reloadStateAfterConflict({ preserveCollectionDraft: true });
      if (authToken !== token) return;
      showToast(refreshed
        ? "合同保存未确认，已载入最新数据，请核对后重试。"
        : "合同保存未确认，已保留当前数据，请刷新页面核对。");
      console.error(error);
      return;
    }
    restoreState(previousState);
    renderAll();
    console.error(error);
    showToast("合同保存失败，请检查登录状态和数据库连接。");
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = originalButtonText;
  }
}

async function deleteContract(id) {
  const token = authToken;
  if (!token || pendingContractDeletion?.token === token) return;
  if (!findContract(id)) {
    showToast("合同已不在当前列表，请刷新后核对。");
    return;
  }
  const revision = stateRevision;
  if (!Number.isSafeInteger(revision) || revision < 0) {
    showToast("合同版本尚未载入，请刷新页面后再删除。");
    return;
  }
  if (!confirm("删除合同会同时删除它下面的款项和回款记录，确定继续吗？")) return;

  const operation = { token, id };
  pendingContractDeletion = operation;
  const refresh = async (minimumRevision = 0) => {
    const refreshed = await reloadStateAfterConflict({ minimumRevision, preserveCollectionDraft: true });
    if (authToken !== token) return false;
    if (refreshed && !findContract(id) && activeDetailContractId === id) {
      activeDetailContractId = "";
      if (currentView === "detail") switchView("contracts", { skipScroll: true, replaceRoute: true });
      else persistViewState();
    }
    return refreshed;
  };
  let confirmedDeleted = false;
  showToast("正在删除合同…");
  try {
    const result = await apiJson(`/api/contracts/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision }),
      signal: AbortSignal.timeout(20_000),
    });
    if (authToken !== token) return;
    if (result?.ok !== true || result.contractId !== id || !Number.isSafeInteger(result.revision) || result.revision <= revision) {
      throw new Error("Unable to confirm contract deletion");
    }
    confirmedDeleted = true;
    const refreshed = await refresh(result.revision);
    if (authToken !== token) return;
    showToast(refreshed
      ? findContract(id) ? "服务器已处理删除，但最新列表中仍有该合同，请重新核对。" : "合同及关联款项已删除。"
      : "合同已删除，列表暂未刷新，请刷新页面核对。");
  } catch (error) {
    if (authToken !== token) return;
    if (error.status === 400) {
      showToast("删除请求未通过校验，请刷新合同列表后重试。");
    } else if (error.status === 403) {
      showToast("当前账号无权删除该合同，请核对登录账号。");
    } else {
      const refreshed = await refresh().catch(() => false);
      if (authToken !== token) return;
      if (confirmedDeleted) {
        showToast("合同已删除，列表暂未刷新，请刷新页面核对。");
      } else if (error.status === 404) {
        showToast(refreshed
          ? findContract(id) ? "该合同暂不可删除，已载入最新数据，请重新核对。" : "该合同已不存在，已载入最新数据。"
          : "该合同暂不可删除，列表刷新失败，请刷新页面核对。");
      } else if (error.status === 409) {
        showToast(refreshed
          ? "合同数据已更新，已重新载入，请核对后再删除。"
          : "合同数据已更新，列表刷新失败，请刷新页面后再操作。");
      } else {
        showToast(refreshed
          ? findContract(id) ? "删除结果尚未确认，已载入最新列表，请稍后刷新核对。" : "已重新核对最新数据，该合同已不存在。"
          : "删除结果尚未确认，列表刷新失败，请稍后刷新核对。");
      }
    }
  } finally {
    if (pendingContractDeletion === operation) pendingContractDeletion = null;
  }
}

function findContract(id) {
  return state.contracts.find((contract) => contract.id === id);
}

function paymentsFor(contractId) {
  return state.payments.filter((payment) => payment.contractId === contractId);
}

function paidAmountForContract(contractId) {
  // Sum actually-received money (the collection ledger), not just fully-paid
  // installments — a partially collected installment still contributes.
  return sum(paymentsFor(contractId), "receivedAmount");
}

function receivedFor(payment) {
  return Number(payment?.receivedAmount || 0);
}

function remainingFor(payment) {
  return Math.max(Number(payment?.amount || 0) - receivedFor(payment), 0);
}

// Flatten a payment into its dated receipts. Falls back to a single synthetic
// receipt for legacy paid installments that have no ledger rows yet.
function receiptsFor(payment) {
  if (Array.isArray(payment.collections) && payment.collections.length) return payment.collections;
  if (payment.paid) return [{ amount: Number(payment.amount || 0), receivedDate: actualCollectionDate(payment), note: "" }];
  return [];
}

// Recompute the derived fields (receivedAmount / paid / paidDate) from the local
// collection ledger so in-memory state stays consistent before the next save.
function recomputePayment(payment) {
  const collections = Array.isArray(payment.collections) ? payment.collections : [];
  const received = collections.reduce((totalCents, item) => totalCents + Math.round(Number(item.amount || 0) * 100), 0) / 100;
  payment.receivedAmount = received;
  payment.paid = Number(payment.amount || 0) > 0 && received + 0.005 >= Number(payment.amount || 0);
  const lastDate = collections.reduce((latest, item) => (item.receivedDate > latest ? item.receivedDate : latest), "");
  payment.paidDate = payment.paid ? lastDate || payment.paidDate || "" : "";
  if (collections.length) payment.collectionRecorded = true;
  return payment;
}

function isContractFullyPaid(contract) {
  return Number(contract?.amount || 0) > 0 && paidAmountForContract(contract.id) >= Number(contract.amount || 0);
}

function pendingAmountForContract(contractId) {
  const contract = findContract(contractId);
  if (!contract) return 0;
  return Math.max(Number(contract.amount || 0) - paidAmountForContract(contractId), 0);
}

function actualCollectionDate(payment) {
  if (!payment?.paid) return "";
  if (payment.collectionRecorded && payment.paidDate) return payment.paidDate;
  if (payment.paidDate && payment.paidDate !== todayString()) return payment.paidDate;
  return payment.dueDate || payment.paidDate || "";
}

function paymentStatus(payment) {
  if (payment.paid) return { key: "paid", label: "已回款" };
  if (receivedFor(payment) > 0) {
    const days = overdueDays(payment);
    if (days > 0) return { key: "overdue", label: `部分回款・逾期 ${days} 天` };
    return { key: "partial", label: "部分回款" };
  }
  return pendingDueStatus(payment);
}

function isOverdue(payment) {
  return !payment.paid && payment.dueDate && payment.dueDate < todayString();
}

function overdueDays(payment) {
  if (!isOverdue(payment)) return 0;
  const today = new Date(todayString());
  const due = new Date(payment.dueDate);
  return Math.max(0, Math.floor((today - due) / 86400000));
}

function pendingDueStatus(payment) {
  const days = overdueDays(payment);
  return days > 0 ? { key: "overdue", label: `逾期 ${days} 天` } : { key: "pending", label: "待回款" };
}

function isUpcoming(payment) {
  if (payment.paid || !payment.dueDate) return false;
  const today = new Date(todayString());
  const due = new Date(payment.dueDate);
  const diff = (due - today) / 86400000;
  return diff >= 0 && diff <= 30;
}

function isMonthReceivable(payment) {
  if (payment.paid || !payment.dueDate) return false;
  return payment.dueDate <= currentMonthEndString();
}

function currentMonthEndString() {
  const today = new Date(todayString());
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const local = new Date(monthEnd.getTime() - monthEnd.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function openUpcomingDialog() {
  openDashboardDetail("upcoming");
}

function openDashboardDetail(type, options = {}) {
  const config = dashboardDetailConfig(type, options);
  dashboardDetailState.config = config;
  dashboardDetailState.keyword = "";
  dashboardDetailState.page = 1;
  dashboardDetailState.sortKey = config.defaultSortKey || config.headers[0]?.key || "";
  dashboardDetailState.sortDirection = config.defaultSortDirection || "asc";
  els.dashboardDetailSearch.value = "";
  els.dashboardDetailSearch.placeholder = config.searchPlaceholder || "筛选合同编号、公司、项目、款项类型";
  els.dashboardDetailPageSize.value = String(dashboardDetailState.pageSize);
  els.dashboardDetailTitle.textContent = config.title;
  renderDashboardDetailTable();
  els.upcomingDialog.showModal();
}

function renderDashboardDetailTable() {
  const config = dashboardDetailState.config;
  if (!config) return;

  els.dashboardDetailHead.innerHTML = config.headers
    .map((header) => {
      if (header.sortable === false) {
        return `<th class="dialog-action-column" scope="col">${escapeHtml(header.label)}</th>`;
      }
      return `
        <th scope="col">
          <button class="sort-head ${dashboardDetailState.sortKey === header.key ? "active-sort" : ""}" data-dashboard-detail-sort="${header.key}" data-direction="${dashboardDetailState.sortKey === header.key ? dashboardDetailState.sortDirection : ""}" type="button">
            ${escapeHtml(header.label)}<i></i>
          </button>
        </th>
      `;
    })
    .join("");
  els.dashboardDetailHead.querySelectorAll("[data-dashboard-detail-sort]").forEach((button) => {
    button.addEventListener("click", () => {
      setDashboardDetailSort(button.dataset.dashboardDetailSort);
    });
  });

  const filteredRows = config.rows.filter((row) => row.searchText.includes(dashboardDetailState.keyword));
  filteredRows.sort(compareDashboardDetailRows);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / dashboardDetailState.pageSize));
  dashboardDetailState.page = Math.min(Math.max(1, dashboardDetailState.page), totalPages);
  const start = (dashboardDetailState.page - 1) * dashboardDetailState.pageSize;
  const pageRows = filteredRows.slice(start, start + dashboardDetailState.pageSize);

  els.dashboardDetailRows.innerHTML = pageRows.length
    ? pageRows.map((row) => dashboardDetailRow(row, config.headers)).join("")
    : `<tr><td class="empty" colspan="${config.headers.length}">${config.emptyText}</td></tr>`;
  els.dashboardDetailRows.querySelectorAll("[data-quick-collect]").forEach((button) => {
    button.addEventListener("click", () => quickCollect(button.dataset.quickCollect));
  });
  els.dashboardDetailPageInfo.textContent = `第 ${dashboardDetailState.page} / ${totalPages} 页，共 ${filteredRows.length} 条`;
  els.dashboardDetailPrev.disabled = dashboardDetailState.page <= 1;
  els.dashboardDetailNext.disabled = dashboardDetailState.page >= totalPages;
}

function setDashboardDetailSort(key) {
  if (dashboardDetailState.sortKey === key) {
    dashboardDetailState.sortDirection = dashboardDetailState.sortDirection === "asc" ? "desc" : "asc";
  } else {
    dashboardDetailState.sortKey = key;
    dashboardDetailState.sortDirection = "asc";
  }
  dashboardDetailState.page = 1;
  renderDashboardDetailTable();
}

function compareDashboardDetailRows(a, b) {
  const direction = dashboardDetailState.sortDirection === "asc" ? 1 : -1;
  const key = dashboardDetailState.sortKey;
  const aValue = a.sortValues[key];
  const bValue = b.sortValues[key];
  if (typeof aValue === "number" || typeof bValue === "number") {
    return ((Number(aValue) || 0) - (Number(bValue) || 0)) * direction;
  }
  return String(aValue || "").localeCompare(String(bValue || ""), "zh-Hans-CN", { sensitivity: "base" }) * direction;
}

function dashboardDetailRow(row, headers) {
  return `
    <tr>
      ${row.cells
        .map((cell, index) =>
          headers[index]?.key === "action" ? `<td class="dialog-action-column">${cell}</td>` : `<td>${cell}</td>`
        )
        .join("")}
    </tr>
  `;
}

function dashboardDetailConfig(type, options = {}) {
  const contracts = [...state.contracts].sort((a, b) => (b.signedDate || "").localeCompare(a.signedDate || ""));
  const receiptDetails = state.payments
    .flatMap((payment) => receiptsFor(payment).map((receipt) => ({ payment, receipt })))
    .sort((a, b) => (b.receipt.receivedDate || "").localeCompare(a.receipt.receivedDate || ""));
  const monthlyReceipts = receiptDetails.filter(({ receipt }) => {
    const date = receipt.receivedDate;
    return getYear(date) === Number(options.year || 0) && Number((date || "").slice(5, 7)) === Number(options.month || 0);
  });
  const selectedYear = Number(options.year || dashboardYears.annual || currentCalendarYear);
  const annualReceipts = receiptDetails.filter(({ receipt }) => getYear(receipt.receivedDate) === selectedYear);
  const pendingPayments = state.payments
    .filter((payment) => !payment.paid)
    .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
  const upcomingPayments = pendingPayments.filter((payment) => isUpcoming(payment));
  const monthReceivablePayments = pendingPayments.filter((payment) => isMonthReceivable(payment));
  const overduePayments = pendingPayments.filter((payment) => isOverdue(payment));

  const paymentHeaders = [
    { key: "no", label: "合同编号" },
    { key: "company", label: "公司名称" },
    { key: "project", label: "项目名称" },
    { key: "type", label: "款项类型" },
    { key: "date", label: "预计回款时间" },
    { key: "status", label: "状态" },
    { key: "amount", label: "剩余应收" },
    { key: "action", label: "操作", sortable: false },
  ];
  const contractHeaders = [
    { key: "no", label: "合同编号" },
    { key: "company", label: "公司名称" },
    { key: "project", label: "项目名称" },
    { key: "date", label: "签订时间" },
    { key: "amount", label: "合同总金额" },
    { key: "rate", label: "回款进度" },
  ];

  const map = {
    total: {
      title: "合同总金额明细",
      headers: contractHeaders,
      rows: contracts.map(contractDetailSummaryRow),
      emptyText: "暂无合同明细",
      defaultSortKey: "date",
      defaultSortDirection: "desc",
    },
    contracts: {
      title: "合同数量明细",
      headers: contractHeaders,
      rows: contracts.map(contractDetailSummaryRow),
      emptyText: "暂无合同明细",
      defaultSortKey: "date",
      defaultSortDirection: "desc",
    },
    paid: {
      title: "总计已回款金额明细",
      headers: [
        { key: "no", label: "合同编号" },
        { key: "company", label: "公司名称" },
        { key: "project", label: "项目名称" },
        { key: "type", label: "款项类型" },
        { key: "date", label: "实际回款时间" },
        { key: "amount", label: "回款金额" },
      ],
      rows: receiptDetails.map(receiptDetailRow),
      emptyText: "暂无已回款明细",
      defaultSortKey: "date",
      defaultSortDirection: "desc",
    },
    annualPaid: {
      title: `${selectedYear} 年度回款金额明细`,
      headers: [
        { key: "no", label: "合同编号" },
        { key: "company", label: "公司名称" },
        { key: "project", label: "项目名称" },
        { key: "type", label: "款项类型" },
        { key: "date", label: "实际回款时间" },
        { key: "amount", label: "回款金额" },
      ],
      rows: annualReceipts.map(receiptDetailRow),
      emptyText: `${selectedYear} 年暂无已回款明细`,
      defaultSortKey: "date",
      defaultSortDirection: "desc",
    },
    monthly: {
      title: `${options.year}年${options.month}月回款明细`,
      headers: [
        { key: "no", label: "合同编号" },
        { key: "company", label: "公司名称" },
        { key: "project", label: "项目名称" },
        { key: "type", label: "款项类型" },
        { key: "date", label: "实际回款时间" },
        { key: "amount", label: "回款金额" },
      ],
      rows: monthlyReceipts.map(receiptDetailRow),
      emptyText: "该月暂无已回款明细",
      defaultSortKey: "date",
      defaultSortDirection: "desc",
    },
    pending: {
      title: "总计待回款金额明细",
      headers: paymentHeaders,
      rows: pendingPayments.map((payment) => paymentDetailRow(payment, { includeStatus: true, includeCollect: true })),
      emptyText: "暂无待回款明细",
      defaultSortKey: "date",
      defaultSortDirection: "asc",
    },
    upcoming: {
      title: "未来 30 天应收明细",
      headers: paymentHeaders,
      rows: upcomingPayments.map((payment) => paymentDetailRow(payment, { includeStatus: true, includeCollect: true })),
      emptyText: "未来 30 天暂无待回款",
      defaultSortKey: "date",
      defaultSortDirection: "asc",
    },
    overdue: {
      title: "逾期未收明细",
      headers: paymentHeaders,
      rows: overduePayments.map((payment) => paymentDetailRow(payment, { includeStatus: true, includeCollect: true })),
      emptyText: "暂无逾期款项",
      defaultSortKey: "date",
      defaultSortDirection: "asc",
    },
    monthReceivable: {
      title: "本月应收明细",
      headers: paymentHeaders,
      rows: monthReceivablePayments.map((payment) => paymentDetailRow(payment, { includeStatus: true, includeCollect: true })),
      emptyText: "本月暂无应收款项",
      defaultSortKey: "date",
      defaultSortDirection: "asc",
    },
    companyRank: {
      title: "公司已回款排行",
      headers: [
        { key: "rank", label: "序号" },
        { key: "company", label: "公司名称" },
        { key: "amount", label: "已回款金额" },
        { key: "rate", label: "已回款进度" },
        { key: "pendingCount", label: "待回款笔数" },
      ],
      rows: companyRankRows().map((item, index) =>
        makeDashboardDetailRow({
          rank: index + 1,
          company: item.company || "",
          amount: Number(item.amount || 0),
          rate: item.progress,
          pendingCount: item.pendingPayments.length,
        })
      ),
      emptyText: "暂无已回款数据",
      defaultSortKey: "amount",
      defaultSortDirection: "desc",
      searchPlaceholder: "筛选公司名称",
    },
  };

  return map[type] || map.upcoming;
}

function contractDetailSummaryRow(contract) {
  const paid = paidAmountForContract(contract.id);
  const rate = contract.amount > 0 ? Math.min(100, Math.round((paid / contract.amount) * 100)) : 0;
  return makeDashboardDetailRow({
    no: contract.no || "",
    company: contract.company || "",
    project: contract.project || "",
    date: contract.signedDate || "",
    amount: Number(contract.amount || 0),
    rate,
  });
}

function receiptDetailRow({ payment, receipt }) {
  return paymentDetailRow(payment, {
    date: receipt.receivedDate || "",
    amount: Number(receipt.amount || 0),
  });
}

function paymentDetailRow(payment, options = {}) {
  const contract = findContract(payment.contractId);
  const status = paymentStatus(payment);
  const row = {
    no: contract?.no || "",
    company: contract?.company || "",
    project: contract?.project || "",
    type: payment.type || "",
    date: options.date ?? payment.dueDate ?? "",
    amount: options.amount ?? (options.includeCollect ? remainingFor(payment) : Number(payment.amount || 0)),
  };
  if (options.includeStatus) {
    row.status = status.label;
    row.statusKey = status.key;
  }
  if (options.includeCollect) row.collectPaymentId = payment.id || "";
  return makeDashboardDetailRow(row);
}

function makeDashboardDetailRow(values) {
  const cells = [];
  if ("rank" in values) cells.push(values.rank);
  if ("no" in values) cells.push(escapeHtml(values.no || "-"));
  if ("company" in values) cells.push(escapeHtml(values.company || "-"));
  if ("project" in values) cells.push(escapeHtml(values.project || "-"));
  if ("type" in values) cells.push(escapeHtml(values.type || "-"));
  if ("date" in values) cells.push(formatDate(values.date));
  if ("status" in values) cells.push(`<span class="status ${escapeAttribute(values.statusKey || "")}">${escapeHtml(values.status || "-")}</span>`);
  if ("amount" in values) cells.push(money(values.amount));
  if ("rate" in values) cells.push(`${values.rate}%`);
  if ("pendingCount" in values) cells.push(values.pendingCount);
  if ("collectPaymentId" in values) {
    cells.push(
      `<button class="link-btn dialog-collect-btn" type="button" data-quick-collect="${escapeAttribute(values.collectPaymentId)}">收款</button>`
    );
  }

  return {
    cells,
    sortValues: values,
    searchText: Object.values(values).join(" ").toLowerCase(),
  };
}

function sum(items, key) {
  // Aggregate in integer cents to avoid floating-point drift when summing many
  // amounts (0.1 + 0.2 style errors compound across hundreds of installments).
  const cents = items.reduce((total, item) => total + Math.round(Number(item[key] || 0) * 100), 0);
  return cents / 100;
}

function money(value) {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

// Exact currency (to the cent) for detail / collection views, where rounding a
// contract like ¥120,248.50 to ¥120,249 would not reconcile with the real books.
function moneyExact(value) {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function formatDate(value) {
  return value || "-";
}

function todayString() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function getYear(value) {
  const year = Number(String(value || "").slice(0, 4));
  return Number.isFinite(year) ? year : 0;
}

function shortMoney(value) {
  const number = Number(value || 0);
  if (number >= 10000) return `${Math.round(number / 10000)}万`;
  return `${Math.round(number)}`;
}

function niceAxisMax(value) {
  if (!value) return 100;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const normalized = value / base;
  let nice = 1;
  if (normalized <= 1) nice = 1;
  else if (normalized <= 2) nice = 2;
  else if (normalized <= 5) nice = 5;
  else nice = 10;
  return nice * base;
}

function monthlyAxisMax(value) {
  const number = Number(value || 0);
  if (number <= 0) return 100;
  return Math.ceil(number / 50000) * 50000;
}

function axisNumberText(value) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function numberText(value) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(Number(value || 0));
}

function sortByInitialAsc(a, b) {
  return String(a || "").localeCompare(String(b || ""), "zh-Hans-CN", { sensitivity: "base" });
}

function compactLabel(value, maxLength) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function polarToCartesian(cx, cy, r, angleInDegrees) {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(angleInRadians),
    y: cy + r * Math.sin(angleInRadians),
  };
}

function describeArc(cx, cy, r, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? "0" : "1";
  return [`M ${cx} ${cy}`, `L ${start.x} ${start.y}`, `A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`, "Z"].join(" ");
}

function stripPercent(value) {
  return String(value || "").replace("%", "");
}

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  localIdCounter += 1;
  return `id-${Date.now()}-${localIdCounter}`;
}

function setText(selector, value) {
  document.querySelector(selector).textContent = value;
}

function showToast(message) {
  let toast = document.querySelector(".toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("\n", " ");
}
