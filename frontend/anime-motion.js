(function () {
  const anime = window.animejs || window.anime;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!anime || !anime.animate || reduceMotion) return;

  const animate = anime.animate;
  const stagger = anime.stagger || ((value) => value);
  const seenRows = new WeakSet();
  const seenBlocks = new WeakSet();
  const seenChartParts = new WeakSet();
  let lastViewId = "";
  let refreshFrame = 0;
  let forceViewRefresh = false;
  let resizeFrame = 0;
  let navIndicator = null;

  function visible(selector, root = document) {
    return Array.from(root.querySelectorAll(selector)).filter((item) => {
      return item.getClientRects().length > 0 && window.getComputedStyle(item).visibility !== "hidden";
    });
  }

  function fresh(selector, root, limit) {
    const items = visible(selector, root)
      .filter((item) => !seenChartParts.has(item))
      .slice(0, limit);
    items.forEach((item) => seenChartParts.add(item));
    return items;
  }

  function run(targets, options) {
    if (!targets || (Array.isArray(targets) && !targets.length)) return;
    return animate(targets, { ease: "outCubic", ...options });
  }

  function createNavIndicator() {
    const nav = document.querySelector(".nav");
    if (!nav || navIndicator) return;
    navIndicator = document.createElement("span");
    navIndicator.className = "anime-nav-indicator";
    nav.appendChild(navIndicator);
    moveNavIndicator(true);
  }

  function moveNavIndicator(instant = false) {
    const active = document.querySelector(".nav-item.active:not([hidden])");
    if (!active || !navIndicator) return;
    const navRect = active.parentElement.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    run(navIndicator, {
      translateY: rect.top - navRect.top,
      height: rect.height,
      duration: instant ? 0 : 280,
    });
  }

  function loginCard() {
    const card = document.querySelector(".login-screen.active .login-card");
    if (!card || card.dataset.animeShown === "1") return;
    card.dataset.animeShown = "1";
    run(card, { opacity: [0, 1], translateY: [22, 0], scale: [0.985, 1], duration: 500 });
  }

  function appShell() {
    run(".sidebar", { opacity: [0, 1], translateX: [-16, 0], duration: 480 });
    run(".topbar", { opacity: [0, 1], translateY: [-10, 0], duration: 420, delay: 60 });
  }

  function activeView(force = false) {
    const view = document.querySelector(".view.active");
    if (!view) return;
    if (!force && view.id === lastViewId) return;
    lastViewId = view.id;

    run(view, { opacity: [0, 1], translateY: [10, 0], duration: 300 });
    const blocks = visible(".metric, .panel", view).slice(0, 16);
    const unseen = blocks.filter((block) => !seenBlocks.has(block));
    unseen.forEach((block) => seenBlocks.add(block));
    run(unseen.length ? unseen : blocks.slice(0, 6), {
      opacity: [0, 1],
      translateY: [12, 0],
      duration: 360,
      delay: stagger(24),
    });
    moveNavIndicator();
  }

  function rows() {
    const view = document.querySelector(".view.active");
    if (!view) return;
    const items = visible("tbody tr", view)
      .filter((row) => !seenRows.has(row))
      .slice(0, 30);
    if (!items.length) return;
    items.forEach((row) => seenRows.add(row));
    run(items, { opacity: [0, 1], translateX: [8, 0], duration: 220, delay: stagger(10) });
  }

  function charts() {
    const view = document.querySelector(".view.active");
    if (!view) return;

    const monthlyBars = fresh(".monthly-bar", view, 12);
    run(monthlyBars, {
      opacity: [0.35, 1],
      scaleY: [0.08, 1],
      duration: 620,
      delay: stagger(34),
    });

    const companyBars = fresh(".company-bar-line .bar", view, 60);
    run(companyBars, {
      opacity: [0.25, 1],
      scaleX: [0.04, 1],
      duration: 520,
      delay: stagger(12),
    });


  }

  function numbers() {
    const view = document.querySelector(".view.active");
    if (!view) return;
    visible(".metric strong, .split-stat-button strong", view)
      .slice(0, 10)
      .forEach((node) => {
        if (node.dataset.animeText === node.textContent) return;
        node.dataset.animeText = node.textContent;
        run(node, { opacity: [0.55, 1], translateY: [4, 0], duration: 240 });
      });
  }

  function bindMicroInteractions() {
    document.addEventListener("pointerdown", (event) => {
      if (!event.target || typeof event.target.closest !== "function") return;
      const target = event.target.closest("button, .action-link");
      if (!target || target.disabled) return;
      run(target, { scale: [1, 0.982, 1], duration: 160 });
    });
  }

  function refresh(force = false) {
    forceViewRefresh = forceViewRefresh || force;
    if (refreshFrame) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = 0;
      const shouldForceView = forceViewRefresh;
      forceViewRefresh = false;
      loginCard();
      activeView(shouldForceView);
      rows();
      charts();
      numbers();
      moveNavIndicator();
    });
  }

  window.addEventListener("DOMContentLoaded", () => {
    document.body.classList.add("anime-enhanced");
    createNavIndicator();
    appShell();
    loginCard();
    activeView(true);
    rows();
    charts();
    numbers();
    bindMicroInteractions();
    window.addEventListener("contract:viewchange", () => refresh(true));
    window.addEventListener("contract:contentchange", () => refresh(false));
    window.addEventListener("contract:authchange", () => refresh(true));
    window.addEventListener("resize", () => {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        moveNavIndicator(true);
      });
    });
  });
})();
