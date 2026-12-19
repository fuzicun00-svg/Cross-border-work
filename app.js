const form = document.querySelector("#selection-form");
const categorySelect = document.querySelector("#category");
const customCategoryWrap = document.querySelector("#custom-category-wrap");
const customCategoryInput = document.querySelector("#custom-category");
const budgetInput = document.querySelector("#budget");
const currencySelect = document.querySelector("#currency");
const providerSelect = document.querySelector("#provider");
const modelInput = document.querySelector("#model");
const modelEndpointInput = document.querySelector("#model-endpoint");
const modelKeyInput = document.querySelector("#model-key");
const sourceEndpointInput = document.querySelector("#source-endpoint");
const sourceKeyInput = document.querySelector("#source-key");
const modelState = document.querySelector("#model-state");
const sourceState = document.querySelector("#source-state");
const sourceHint = document.querySelector("#source-hint");
const sourcePill = document.querySelector(".source-pill");
const sourcePillDot = sourcePill.querySelector(".pill-dot");
const sourcePillStatus = sourcePill.querySelector("em");
const resultState = document.querySelector("#result-state");
const resultEmpty = document.querySelector("#result-empty");
const resultProgress = document.querySelector("#result-progress");
const resultContent = document.querySelector("#result-content");
const confirmedState = document.querySelector("#confirmed-state");
const demoBanner = document.querySelector("#demo-banner");
const runButton = document.querySelector("#run-analysis");
const resetButton = document.querySelector("#reset-session");
const copyAsinButton = document.querySelector("#copy-asin");
const confirmButton = document.querySelector("#confirm-result");
const reanalyzeButton = document.querySelector("#reanalyze");
const reviewResultButton = document.querySelector("#review-result");
const progressTitle = document.querySelector("#progress-title");
const progressCount = document.querySelector("#progress-count");
const progressBar = document.querySelector("#progress-bar");
const sessionId = document.querySelector("#session-id");
const liveClock = document.querySelector("#live-clock");

const progressSteps = [
  "读取切入条件",
  "获取 Sorftime 类目数据",
  "筛选候选产品与利润边界",
  "生成可追溯决策"
];

const state = {
  modelConfigured: false,
  sourceMode: "unconfigured",
  result: null,
  confirmed: false,
  activeTab: "evidence",
  progressTimer: null,
  session: `S${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
};

const demoResult = {
  decision: "GO",
  confidence: 78,
  asin: "B0CVM8TXHP",
  title: "Portable Power Bank 10000mAh · 便携式充电宝",
  brand: "Anker",
  seller: "AnkerDirect",
  updated: "2026-12-18",
  sales: 1280,
  price: 29.99,
  margin: 24.6,
  reviews: 3842,
  summary: "演示数据中的候选产品具备继续验证的条件，真实经营判断需要连接 Sorftime 实时数据。",
  market: "演示类目月度销量处于可验证区间，实际结果以连接的数据源为准。",
  marketValue: "+14.2%",
  competition: "演示数据提示头部集中度中等，真实竞争格局需要实时数据确认。",
  competitionValue: "中等",
  budget: "演示估算未超过本次预算输入，真实成本需要在后续流程核验。",
  budgetValue: "待核验",
  provenance: "数据来源：演示数据 · Amazon US · 仅用于界面验证",
  scores: {
    market: 4.1,
    growth: 3.7,
    competition: 2.9,
    margin: 3.9
  },
  risks: [
    { level: "M", title: "头部品牌已有心智", detail: "需要在差异化和预算约束下继续验证切入角度。" },
    { level: "L", title: "数据时效性", detail: "当前展示依赖所连接数据源的更新时间。" },
    { level: "!", title: "专利风险尚未完成深筛", detail: "本结论只覆盖第 01 步，专利深度筛查留在后续流程。" }
  ]
};

sessionId.textContent = state.session;

function clearErrors() {
  document.querySelectorAll(".field-error").forEach((element) => {
    element.textContent = "";
  });
}

function setError(name, message) {
  const target = document.querySelector(`[data-error-for="${name}"]`);
  if (target) {
    target.textContent = message;
  }
}

function selectedSeller() {
  return document.querySelector('input[name="seller-type"]:checked')?.value || "";
}

function selectedCategory() {
  if (categorySelect.value === "custom") {
    return customCategoryInput.value.trim();
  }
  return categorySelect.value;
}

function selectedNodeId() {
  const option = categorySelect.selectedOptions[0];
  return option?.dataset.nodeId || "";
}

function validateInputs() {
  clearErrors();
  let valid = true;
  const category = selectedCategory();
  const seller = selectedSeller();
  const budget = Number(budgetInput.value);

  if (!category) {
    setError("category", "请选择 Amazon 类目或填写自定义方向。");
    valid = false;
  }
  if (!seller) {
    setError("seller-type", "请选择卖家类型。");
    valid = false;
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    setError("budget", "请输入大于 0 的预算金额。");
    valid = false;
  }
  if (!state.modelConfigured) {
    setError("model", "请先保存 AI 模型配置。");
    valid = false;
  }
  if (state.sourceMode === "unconfigured") {
    setError("source", "请验证 Sorftime 数据源，或选择演示数据查看界面。");
    valid = false;
  }
  return valid;
}

function setModelState(ready, text) {
  state.modelConfigured = ready;
  modelState.innerHTML = `<span class="state-dot${ready ? " is-ready" : ""}"></span> ${text}`;
}

function setSourceState(mode, text) {
  state.sourceMode = mode;
  const ready = mode === "live";
  const demo = mode === "demo";
  sourceState.innerHTML = `<span class="state-dot${ready || demo ? " is-ready" : " pending"}"></span> ${text}`;
  if (ready) {
    sourceHint.textContent = "已记录接口配置，开始分析时会验证 Sorftime 返回的 Code/Data 结构。";
    sourcePillDot.classList.remove("pending");
    sourcePillStatus.textContent = "已配置";
  } else if (demo) {
    sourceHint.textContent = "演示数据只用于检查界面和交互，不代表真实市场判断。";
    sourcePillDot.classList.add("pending");
    sourcePillStatus.textContent = "演示模式";
  } else {
    sourceHint.textContent = "实时分析需要已验证的 Sorftime 接口；演示数据只用于检查界面。";
    sourcePillDot.classList.add("pending");
    sourcePillStatus.textContent = "未连接";
  }
}

function setView(view) {
  resultEmpty.classList.toggle("is-hidden", view !== "empty");
  resultProgress.classList.toggle("is-hidden", view !== "progress");
  resultContent.classList.toggle("is-hidden", view !== "result");
  confirmedState.classList.toggle("is-hidden", view !== "confirmed");
}

function setResultState(text, variant = "idle") {
  resultState.textContent = text;
  resultState.className = `result-state ${variant}`;
}

function collectInputs() {
  return {
    category: selectedCategory(),
    nodeId: selectedNodeId(),
    sellerType: selectedSeller(),
    budget: Number(budgetInput.value),
    currency: currencySelect.value,
    provider: providerSelect.value,
    model: modelInput.value.trim(),
    modelEndpoint: modelEndpointInput.value.trim(),
    sourceEndpoint: sourceEndpointInput.value.trim()
  };
}

function updateProgress(index) {
  const safeIndex = Math.min(index, progressSteps.length - 1);
  progressTitle.textContent = progressSteps[safeIndex];
  progressCount.textContent = `0${safeIndex + 1} / 04`;
  progressBar.style.width = `${Math.max(12, (safeIndex + 1) * 25)}%`;
  document.querySelectorAll(".progress-item").forEach((item, itemIndex) => {
    item.classList.toggle("is-current", itemIndex === safeIndex);
    item.classList.toggle("is-done", itemIndex < safeIndex);
    item.querySelector("i").textContent = itemIndex < safeIndex ? "完成" : itemIndex === safeIndex ? "进行中" : "等待";
  });
}

function renderScoreMatrix(scores = {}) {
  const scoreFields = [
    ["market", "#score-market-bar", "#score-market-value"],
    ["growth", "#score-growth-bar", "#score-growth-value"],
    ["competition", "#score-competition-bar", "#score-competition-value"],
    ["margin", "#score-margin-bar", "#score-margin-value"]
  ];

  scoreFields.forEach(([key, barSelector, valueSelector]) => {
    const bar = document.querySelector(barSelector);
    const value = document.querySelector(valueSelector);
    const score = Number(scores[key]);
    const available = Number.isFinite(score) && score >= 0 && score <= 5;
    if (bar) {
      bar.style.width = available ? `${(score / 5) * 100}%` : "0%";
      bar.classList.toggle("is-unavailable", !available);
    }
    if (value) {
      value.textContent = available ? `${score.toFixed(1)} / 5` : "不可用";
    }
  });
}

function renderRisks(risks = []) {
  const fallback = {
    level: "—",
    title: "未提供风险结论",
    detail: "当前结果未返回该项风险信息，请在后续流程继续验证。"
  };

  [1, 2, 3].forEach((index) => {
    const risk = risks[index - 1] || fallback;
    const level = document.querySelector(`#risk-${index}-level`);
    const title = document.querySelector(`#risk-${index}-title`);
    const detail = document.querySelector(`#risk-${index}-detail`);
    const normalizedLevel = ["L", "M", "H", "!"].includes(risk.level) ? risk.level : "—";
    if (level) {
      level.textContent = normalizedLevel;
      level.className = `risk-level ${normalizedLevel === "—" ? "unavailable" : normalizedLevel === "L" ? "low" : normalizedLevel === "M" ? "medium" : "high"}`;
    }
    if (title) title.textContent = risk.title || fallback.title;
    if (detail) detail.textContent = risk.detail || fallback.detail;
  });
}

function updateResult(result, isDemo) {
  state.result = result;
  demoBanner.classList.toggle("is-hidden", !isDemo);
  const noGo = result.decision !== "GO";
  setResultState(noGo ? "NO-GO" : "已生成", noGo ? "no-go" : "ready");
  document.querySelector("#decision-value").textContent = result.decision;
  document.querySelector("#decision-value").classList.toggle("is-no-go", noGo);
  document.querySelector("#decision-tag").textContent = noGo ? "停止在数据边界" : "可进入下一步验证";
  document.querySelector("#decision-tag").classList.toggle("is-no-go", noGo);
  document.querySelector("#decision-summary").textContent = result.summary;
  document.querySelector("#confidence-value").textContent = result.confidence ?? "—";
  document.querySelector("#confidence-ring").style.background = `conic-gradient(${noGo ? "#c47a70" : "#6eb394"} 0 ${result.confidence || 0}%, #e6eee9 ${result.confidence || 0}% 100%)`;
  document.querySelector("#asin-value").textContent = result.asin || "未生成";
  document.querySelector("#asin-source").textContent = result.asin ? (isDemo ? "DEMO / NOT FOR DECISION" : "SORFTIME / DATA") : "NO DATA / STOPPED";
  document.querySelector("#product-title").textContent = result.title || "数据源未返回产品名称";
  document.querySelector("#asin-brand").textContent = `品牌：${result.brand || "未返回"}`;
  document.querySelector("#asin-seller").textContent = `卖家：${result.seller || "未返回"}`;
  document.querySelector("#asin-updated").textContent = `更新时间：${result.updated || "未返回"}`;
  document.querySelector("#metric-sales").textContent = formatNumber(result.sales);
  document.querySelector("#metric-price").textContent = result.price == null ? "—" : `$${Number(result.price).toFixed(2)}`;
  document.querySelector("#metric-margin").textContent = result.margin == null ? "—" : `${Number(result.margin).toFixed(1)}%`;
  document.querySelector("#metric-reviews").textContent = formatNumber(result.reviews);
  document.querySelector("#evidence-market").textContent = result.market;
  document.querySelector("#evidence-market-value").textContent = result.marketValue;
  document.querySelector("#evidence-competition").textContent = result.competition;
  document.querySelector("#evidence-competition-value").textContent = result.competitionValue;
  document.querySelector("#evidence-budget").textContent = result.budget;
  document.querySelector("#evidence-budget-value").textContent = result.budgetValue;
  document.querySelector("#provenance-text").textContent = result.provenance;
  renderScoreMatrix(result.scores);
  renderRisks(result.risks);
  setActiveTab("evidence");
  confirmButton.disabled = isDemo;
  confirmButton.title = isDemo ? "演示数据不能确认进入下一步，请连接实时数据后重新分析" : "";
  confirmButton.innerHTML = isDemo ? '<span aria-hidden="true">⌁</span> 实时数据后可确认' : '<span aria-hidden="true">✓</span> 确认第 01 步结果';
  setView("result");
}

function formatNumber(value) {
  if (value == null || value === "" || Number.isNaN(Number(value))) return "—";
  return Number(value).toLocaleString("en-US");
}

function runDemoAnalysis(inputs) {
  return new Promise((resolve) => {
    window.setTimeout(() => {
      resolve({
        ...demoResult,
        summary: `${inputs.category} · ${inputs.sellerType} · ${inputs.budget.toLocaleString()} ${inputs.currency}。${demoResult.summary}`,
        budget: `演示估算未超过 ${inputs.budget.toLocaleString()} ${inputs.currency} 预算，真实成本需要在后续流程核验。`
      });
    }, 3600);
  });
}

function extractData(payload) {
  return payload?.Data ?? payload?.data ?? payload;
}

function extractCode(payload) {
  return payload?.Code ?? payload?.code ?? 0;
}

function findProducts(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.Products)) return data.Products;
  if (Array.isArray(data?.products)) return data.products;
  if (Array.isArray(data?.Data)) return data.Data;
  return [];
}

function normalizeProduct(product) {
  return {
    asin: product.ASIN ?? product.Asin ?? product.asin,
    title: product.Title ?? product.title,
    brand: product.Brand ?? product.brand,
    seller: product.BuyboxSeller ?? product.StoreName ?? product.seller,
    updated: product.UpdateDate ?? product.updateDate,
    sales: product.ListingSalesVolumeOfMonth ?? product.ListingSaleCount ?? product.monthlySales,
    price: product.SalesPrice != null ? Number(product.SalesPrice) / 100 : product.price,
    margin: product.ProfitRate ?? product.profitRate,
    reviews: product.RatingsCount ?? product.Ratings ?? product.ratingsCount,
    rating: product.Ratings ?? product.rating,
    profit: product.Profit != null ? Number(product.Profit) / 100 : product.profit
  };
}

function chooseCandidate(products) {
  const candidates = products
    .map(normalizeProduct)
    .filter((product) => product.asin && Number.isFinite(Number(product.sales)) && Number(product.sales) >= 0);
  if (!candidates.length) {
    throw new Error("Sorftime 返回的数据中没有可用于决策的 ASIN 或月销量字段。");
  }
  return candidates.sort((left, right) => {
    const leftScore = Number(left.margin || 0) * 2 + Math.log10(Number(left.sales) + 1) * 10 + Number(left.rating || 0);
    const rightScore = Number(right.margin || 0) * 2 + Math.log10(Number(right.sales) + 1) * 10 + Number(right.rating || 0);
    return rightScore - leftScore;
  })[0];
}

function normalizeScores(scores) {
  if (!scores || typeof scores !== "object") return {};
  return ["market", "growth", "competition", "margin"].reduce((normalized, key) => {
    const score = Number(scores[key]);
    if (Number.isFinite(score) && score >= 0 && score <= 5) normalized[key] = score;
    return normalized;
  }, {});
}

function normalizeRisks(risks) {
  if (!Array.isArray(risks)) return [];
  return risks
    .slice(0, 3)
    .filter((risk) => risk && typeof risk === "object")
    .map((risk) => ({
      level: ["L", "M", "H", "!"].includes(risk.level) ? risk.level : "—",
      title: String(risk.title || "").trim(),
      detail: String(risk.detail || "").trim()
    }))
    .filter((risk) => risk.title || risk.detail);
}

async function runLiveAnalysis(inputs) {
  const response = await fetch(inputs.sourceEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(sourceKeyInput.value.trim() ? { Authorization: `Bearer ${sourceKeyInput.value.trim()}` } : {})
    },
    body: JSON.stringify({
      endpoint: "CategoryRequest",
      domain: 1,
      params: { NodeId: inputs.nodeId || inputs.category },
      inputs
    })
  });
  if (!response.ok) {
    throw new Error(`Sorftime 接口返回 HTTP ${response.status}。`);
  }
  const payload = await response.json();
  const code = Number(extractCode(payload));
  if (code !== 0) {
    throw new Error(payload?.Message || payload?.message || `Sorftime 返回 Code=${code}。`);
  }
  const products = findProducts(extractData(payload));
  const candidate = chooseCandidate(products);
  if (!inputs.modelEndpoint || !modelKeyInput.value.trim()) {
    throw new Error("AI 模型配置缺少 API 地址或 API Key，无法生成可追溯决策。");
  }
  const modelResponse = await fetch(inputs.modelEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${modelKeyInput.value.trim()}`
    },
    body: JSON.stringify({
      model: inputs.model,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: "你是 Amazon US 选品决策助手。只能使用提供的 Sorftime 数据和用户输入。数据缺失、冲突或不符合逻辑时必须输出 NO-GO，不得编造 ASIN 或指标。请只返回 JSON，字段为 decision, confidence, summary, market, marketValue, competition, competitionValue, budget, budgetValue, scores, risks。scores 必须是 market/growth/competition/margin 四个 0-5 数字，缺数据就省略对应字段；risks 是最多 3 个 {level,title,detail}，没有依据就不要编造。"
        },
        {
          role: "user",
          content: JSON.stringify({ inputs, candidate, source: payload })
        }
      ]
    })
  });
  if (!modelResponse.ok) {
    throw new Error(`AI 模型接口返回 HTTP ${modelResponse.status}。`);
  }
  const modelPayload = await modelResponse.json();
  const text = modelPayload?.choices?.[0]?.message?.content || modelPayload?.output_text || "";
  let judgment;
  try {
    judgment = JSON.parse(text);
  } catch {
    throw new Error("AI 返回内容不是可验证的 JSON 决策，已停止生成结论。");
  }
  const decision = judgment.decision === "GO" ? "GO" : "NO-GO";
  return {
    ...candidate,
    ...judgment,
    decision,
    confidence: Number(judgment.confidence) || 0,
    scores: normalizeScores(judgment.scores),
    risks: normalizeRisks(judgment.risks),
    provenance: "数据来源：Sorftime · Amazon US · AI API"
  };
}

function showLiveError(error) {
  setView("result");
  demoBanner.classList.add("is-hidden");
  setResultState("NO-GO", "no-go");
  updateResult(
    {
      decision: "NO-GO",
      confidence: 0,
      asin: null,
      title: "数据边界阻止了这次分析",
      brand: "未生成",
      seller: "未生成",
      updated: "—",
      sales: null,
      price: null,
      margin: null,
      reviews: null,
      summary: error.message,
      market: "没有足够的可信数据支持市场判断。",
      marketValue: "不可用",
      competition: "没有足够的可信数据支持竞争判断。",
      competitionValue: "不可用",
      budget: "没有生成预算结论。",
      budgetValue: "不可用",
      scores: {},
      risks: [],
      provenance: "数据来源：未完成验证 · 结论已停止"
    },
    false
  );
  confirmButton.disabled = true;
  confirmButton.innerHTML = '<span aria-hidden="true">⌁</span> 数据不足，无法确认';
}

async function startAnalysis() {
  if (!validateInputs()) {
    const firstError = document.querySelector(".field-error:not(:empty)");
    firstError?.previousElementSibling?.focus?.();
    return;
  }

  state.confirmed = false;
  runButton.disabled = true;
  setResultState("分析中", "running");
  setView("progress");
  let progressIndex = 0;
  updateProgress(progressIndex);
  window.clearInterval(state.progressTimer);
  state.progressTimer = window.setInterval(() => {
    progressIndex = Math.min(progressIndex + 1, 3);
    updateProgress(progressIndex);
  }, 820);

  try {
    const inputs = collectInputs();
    const result = state.sourceMode === "demo" ? await runDemoAnalysis(inputs) : await runLiveAnalysis(inputs);
    window.clearInterval(state.progressTimer);
    updateProgress(3);
    window.setTimeout(() => {
      updateResult(result, state.sourceMode === "demo");
      runButton.disabled = false;
    }, 350);
  } catch (error) {
    window.clearInterval(state.progressTimer);
    runButton.disabled = false;
    showLiveError(error);
  }
}

function setActiveTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".result-tab").forEach((button) => {
    const isActive = button.dataset.tab === tab;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-selected", String(isActive));
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("is-hidden", panel.id !== `tab-${tab}`);
  });
}

function resetSession() {
  form.reset();
  categorySelect.value = "";
  customCategoryWrap.classList.add("is-hidden");
  setModelState(false, "未保存");
  setSourceState("unconfigured", "未验证");
  clearErrors();
  state.result = null;
  state.confirmed = false;
  state.activeTab = "evidence";
  runButton.disabled = false;
  setView("empty");
  setResultState("等待输入", "idle");
  document.querySelectorAll(".workflow-step").forEach((step, index) => {
    step.disabled = index !== 0;
    step.classList.toggle("is-locked", index !== 0);
    step.classList.toggle("is-active", index === 0);
  });
  setActiveTab("evidence");
}

function confirmResult() {
  if (!state.result || state.sourceMode === "demo" || state.result.decision !== "GO") return;
  state.confirmed = true;
  setView("confirmed");
  setResultState("已确认", "ready");
  const nextStep = document.querySelector('[data-step="2"]');
  nextStep.disabled = false;
  nextStep.classList.remove("is-locked");
  nextStep.querySelector(".step-copy small").textContent = "可进入";
  nextStep.querySelector(".step-state").textContent = "→";
  nextStep.querySelector(".step-state").setAttribute("aria-label", "可进入");
}

categorySelect.addEventListener("change", () => {
  const custom = categorySelect.value === "custom";
  customCategoryWrap.classList.toggle("is-hidden", !custom);
  if (custom) customCategoryInput.focus();
});

document.querySelectorAll('input[name="seller-type"]').forEach((input) => {
  input.addEventListener("change", () => setError("seller-type", ""));
});

document.querySelectorAll(".result-tab").forEach((button) => {
  button.addEventListener("click", () => setActiveTab(button.dataset.tab));
});

document.querySelector("#save-model").addEventListener("click", () => {
  if (!modelInput.value.trim() || !modelEndpointInput.value.trim() || !modelKeyInput.value.trim()) {
    setError("model", "需要填写模型名称、API 地址和 API Key，配置只保留在当前会话。");
    setModelState(false, "待补全");
    return;
  }
  setError("model", "");
  setModelState(true, `${modelInput.value.trim()} 已保存`);
});

document.querySelector("#connect-source").addEventListener("click", () => {
  if (!sourceEndpointInput.value.trim()) {
    setError("source", "请填写 Sorftime 接口地址。");
    setSourceState("unconfigured", "待补全");
    return;
  }
  setError("source", "");
  setSourceState("live", "已配置");
});

document.querySelector("#use-demo").addEventListener("click", () => {
  clearErrors();
  setSourceState("demo", "演示模式");
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  startAnalysis();
});

reanalyzeButton.addEventListener("click", () => {
  state.confirmed = false;
  setView("empty");
  setResultState("等待输入", "idle");
  confirmButton.disabled = false;
  confirmButton.innerHTML = '<span aria-hidden="true">✓</span> 确认第 01 步结果';
  document.querySelector('[data-step="2"]').disabled = true;
  document.querySelector('[data-step="2"]').classList.add("is-locked");
  document.querySelector('[data-step="2"] .step-copy small').textContent = "等待确认";
  document.querySelector('[data-step="2"] .step-state').textContent = "⌁";
});

confirmButton.addEventListener("click", confirmResult);
reviewResultButton.addEventListener("click", () => setView("result"));
resetButton.addEventListener("click", resetSession);

copyAsinButton.addEventListener("click", async () => {
  const asin = document.querySelector("#asin-value").textContent;
  if (!asin || asin === "未生成") return;
  try {
    await navigator.clipboard.writeText(asin);
    copyAsinButton.textContent = "✓";
    window.setTimeout(() => (copyAsinButton.textContent = "⧉"), 1300);
  } catch {
    copyAsinButton.textContent = "!";
  }
});

function updateClock() {
  liveClock.textContent = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(new Date());
}

updateClock();
window.setInterval(updateClock, 30_000);
