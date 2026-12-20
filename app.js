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
const sourceSection = document.querySelector(".source-section");
const connectButton = document.querySelector("#connect-source");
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
  sourceCheck: 0,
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

function selectedCategoryType() {
  return categorySelect.value === "custom" ? "custom" : "amazon-category";
}

function validateInputs() {
  const sourceError = document.querySelector('[data-error-for="source"]').textContent;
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
  if (!["live", "demo"].includes(state.sourceMode)) {
    setError("source", sourceError || "请先验证 Sorftime 数据源。");
    valid = false;
  }
  return valid;
}

function setModelState(ready, text) {
  state.modelConfigured = ready;
  modelState.innerHTML = `<span class="state-dot${ready ? " is-ready" : ""}"></span> ${text}`;
}

function setSourceState(mode, text, hint = "") {
  state.sourceCheck++;
  state.sourceMode = mode;
  const ready = mode === "live";
  const demo = mode === "demo";
  const checking = mode === "checking";
  const dot = sourceState.querySelector(".state-dot");
  dot.className = `state-dot ${ready ? "is-ready" : "pending"}`;
  sourceState.replaceChildren(dot, ` ${text}`);
  sourcePillDot.classList.toggle("pending", !ready);
  sourcePillStatus.textContent = mode === "unconfigured" ? "未连接" : text;
  sourceHint.textContent = hint || (demo
    ? "演示数据只用于检查界面和交互，不代表真实市场判断。"
    : "使用 Sorftime API/CLI 服务的 Account-SK。");
  connectButton.disabled = checking;
  connectButton.innerHTML = checking
    ? '<span aria-hidden="true">…</span> 验证中'
    : '<span aria-hidden="true">↗</span> 验证连接';
  runButton.disabled = checking || mode === "blocked" || sourceSection.disabled;
  if (!ready) confirmButton.disabled = true;
  setError("source", "");
}

function showSourceFailure(error) {
  const blocked = ["quota", "permission"].includes(error.reason);
  const labels = { quota: "额度受限", permission: "权限受限", auth: "认证失败", network: "网络异常" };
  setSourceState(blocked ? "blocked" : "unconfigured", labels[error.reason] || "验证失败");
  setError("source", error.message);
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
    categoryType: selectedCategoryType(),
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

async function postLocalJson(path, payload) {
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error("无法连接本地分析服务。请确认 npm run dev 仍在运行，然后刷新页面。");
  }

  let body = {};
  try {
    body = await response.json();
  } catch {
    throw new Error(`本地分析代理返回了无法解析的响应（HTTP ${response.status}）。`);
  }
  if (!response.ok || body.ok === false) {
    const error = new Error(body.message || `分析代理返回 HTTP ${response.status}。`);
    error.reason = body.reason;
    throw error;
  }
  return body;
}

function parseDecisionJson(text) {
  const raw = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(raw.slice(start, end + 1));
    }
    throw new Error("AI 返回内容不是可验证的 JSON 决策，已停止生成结论。");
  }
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
  const canConfirm = !isDemo && !noGo;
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
  confirmButton.disabled = !canConfirm;
  confirmButton.title = isDemo
    ? "演示数据不能确认进入下一步，请连接实时数据后重新分析"
    : noGo
      ? "当前结论为 NO-GO，不能确认进入下一步"
      : "";
  confirmButton.innerHTML = isDemo
    ? '<span aria-hidden="true">⌁</span> 实时数据后可确认'
    : noGo
      ? '<span aria-hidden="true">⌁</span> NO-GO 不可确认'
      : '<span aria-hidden="true">✓</span> 确认第 01 步结果';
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
    seller: product.BuyboxSeller ?? product.buyboxSeller ?? product.StoreName ?? product.storeName ?? product.seller,
    updated: product.UpdateDate ?? product.updateDate,
    sales:
      product.ListingSalesVolumeOfMonth ??
      product.listingSalesVolumeOfMonth ??
      product.ListingSaleCount ??
      product.monthlySales,
    price:
      product.SalesPrice != null
        ? Number(product.SalesPrice) / 100
        : product.salesPrice != null
          ? Number(product.salesPrice) / 100
          : product.Price != null
            ? Number(product.Price) / 100
            : product.price,
    margin: product.ProfitRate ?? product.profitRate,
    reviews: product.RatingsCount ?? product.ReviewsCount ?? product.ratingsCount ?? product.reviewsCount,
    rating: product.Ratings ?? product.ratings,
    profit:
      product.Profit != null
        ? Number(product.Profit) / 100
        : product.profit != null
          ? Number(product.profit) / 100
          : undefined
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

function buildRuleBasedJudgment(inputs, candidate, products) {
  const sales = Number(candidate.sales);
  const price = Number(candidate.price);
  const margin = Number(candidate.margin);
  const budget = Number(inputs.budget);
  const hasSales = Number.isFinite(sales) && sales >= 0;
  const hasPrice = Number.isFinite(price) && price > 0;
  const hasMargin = Number.isFinite(margin);
  const hasBudget = Number.isFinite(budget) && budget > 0;
  const budgetComparable = hasBudget && inputs.currency === "USD";
  const evidence = [];

  if (hasSales) evidence.push(`候选月销量 ${formatNumber(sales)}，来自 Sorftime 返回字段。`);
  if (hasPrice) evidence.push(`候选售价 $${price.toFixed(2)}，来自 Sorftime 返回字段。`);
  if (hasMargin) evidence.push(`候选利润率 ${margin.toFixed(1)}%，来自 Sorftime 返回字段。`);

  const score = (value, fallback = null) => (Number.isFinite(value) ? Math.max(0, Math.min(5, value)) : fallback);
  const marketScore = hasSales ? score(Math.min(5, Math.log10(sales + 1) / 1.25), 0) : null;
  const marginScore = hasMargin ? score(margin / 10, 0) : null;
  const budgetScore = hasPrice && budgetComparable ? score(Math.min(5, budget / Math.max(price * 50, 1) * 2), 0) : null;
  const enoughEvidence = Boolean(candidate.asin && hasSales && hasPrice && budgetComparable);
  const decision = enoughEvidence && (hasMargin ? margin >= 10 : true) ? "GO" : "NO-GO";

  return {
    decision,
    confidence: enoughEvidence ? 52 : 0,
    summary: enoughEvidence
      ? `已基于 Sorftime 的 ${products.length} 条产品记录形成规则初筛。该结论仍需 AI 复核和后续流程确认。`
      : "Sorftime 数据缺少形成可靠结论所需的关键字段，已停止生成经营建议。",
    market: evidence[0] || "缺少月销量字段，无法判断市场容量。",
    marketValue: hasSales ? `${formatNumber(sales)} / 月` : "不可用",
    competition: products.length ? `本次 Sorftime 返回 ${products.length} 条候选记录，已按可用指标筛选。` : "没有可比较的候选记录。",
    competitionValue: products.length ? `${products.length} 条` : "不可用",
    budget: hasPrice && budgetComparable
      ? `按售价与预算做初筛，预算约可覆盖 ${Math.floor(budget / price)} 件候选产品成本单位。`
      : hasPrice && hasBudget
        ? "当前预算使用非 USD 币种，未使用未经验证的汇率换算，资金匹配暂不可用。"
        : "缺少售价或预算字段，无法判断资金匹配。",
    budgetValue: budgetScore == null ? "不可用" : budgetScore >= 2 ? "初步匹配" : "偏紧",
    scores: {
      ...(marketScore == null ? {} : { market: marketScore }),
      ...(marginScore == null ? {} : { margin: marginScore }),
      ...(budgetScore == null ? {} : { growth: budgetScore }),
    },
    risks: [
      ...(hasMargin ? [] : [{ level: "H", title: "利润率未返回", detail: "未使用估算利润率，必须在后续流程补充成本数据。" }]),
      ...(hasPrice ? [] : [{ level: "H", title: "售价未返回", detail: "无法完成预算匹配与利润边界判断。" }]),
      { level: "M", title: "AI 复核尚未完成", detail: "规则初筛不能替代模型判断，当前结果不可确认进入下一步。" }
    ].slice(0, 3)
  };
}

async function runLiveAnalysis(inputs) {
  const sourcePayload = await postLocalJson("/api/sorftime/category", {
    endpoint: inputs.sourceEndpoint,
    accountSK: sourceKeyInput.value.trim(),
    category: inputs.category,
    categoryType: inputs.categoryType,
    nodeId: inputs.nodeId
  });
  const code = Number(extractCode(sourcePayload));
  if (code !== 0) {
    throw new Error(sourcePayload?.Message || sourcePayload?.message || `Sorftime 返回 Code=${code}。`);
  }
  const products = findProducts(extractData(sourcePayload));
  const candidate = chooseCandidate(products);
  const baseJudgment = buildRuleBasedJudgment(inputs, candidate, products);
  if (!inputs.modelEndpoint || !modelKeyInput.value.trim()) {
    return {
      ...candidate,
      ...baseJudgment,
      decision: "NO-GO",
      confidence: 0,
      summary: "已取得 Sorftime 候选数据，但 AI 模型配置不完整，当前只能展示规则初筛，不能确认进入下一步。",
      risks: [
        { level: "H", title: "AI 模型配置不完整", detail: "请填写 API 地址和 API Key 后重新分析。" },
        ...baseJudgment.risks
      ].slice(0, 3),
      provenance: "数据来源：Sorftime · Amazon US · 规则初筛 · AI 未调用"
    };
  }
  let judgment;
  let modelFailure = "";
  try {
    const modelResponse = await postLocalJson("/api/model", {
      endpoint: inputs.modelEndpoint,
      apiKey: modelKeyInput.value.trim(),
      provider: inputs.provider,
      model: inputs.model,
      messages: [
        {
          role: "system",
          content: "你是 Amazon US 选品决策助手。只能使用提供的 Sorftime 数据和用户输入。数据缺失、冲突或不符合逻辑时必须输出 NO-GO，不得编造 ASIN 或指标。请只返回 JSON，字段为 decision, confidence, summary, market, marketValue, competition, competitionValue, budget, budgetValue, scores, risks。scores 必须是 market/growth/competition/margin 四个 0-5 数字，缺数据就省略对应字段；risks 是最多 3 个 {level,title,detail}，没有依据就不要编造。"
        },
        {
          role: "user",
          content: JSON.stringify({ inputs, candidate, source: sourcePayload })
        }
      ]
    });
    judgment = parseDecisionJson(modelResponse.text);
  } catch (error) {
    modelFailure = error instanceof Error ? error.message : String(error);
    judgment = {
      ...baseJudgment,
      decision: "NO-GO",
      confidence: 0,
      summary: `Sorftime 候选数据已取得，但 AI 模型调用未完成：${modelFailure}`,
      risks: [
        { level: "H", title: "AI 模型调用失败", detail: modelFailure },
        ...baseJudgment.risks
      ].slice(0, 3)
    };
  }
  const decision = modelFailure ? "NO-GO" : judgment.decision === "GO" ? "GO" : "NO-GO";
  return {
    ...candidate,
    ...judgment,
    decision,
    confidence: Number(judgment.confidence) || 0,
    scores: normalizeScores(judgment.scores),
    risks: normalizeRisks(judgment.risks),
    provenance: modelFailure
      ? "数据来源：Sorftime · Amazon US · 规则初筛 · AI 调用失败"
      : "数据来源：Sorftime · Amazon US · AI API"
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
  if (runButton.disabled) return;
  if (!validateInputs()) {
    const firstError = document.querySelector(".field-error:not(:empty)");
    firstError?.previousElementSibling?.focus?.();
    return;
  }

  state.confirmed = false;
  sourceSection.disabled = true;
  resetButton.disabled = true;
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
    const isDemo = state.sourceMode === "demo";
    const result = isDemo ? await runDemoAnalysis(inputs) : await runLiveAnalysis(inputs);
    updateProgress(3);
    updateResult(result, isDemo);
  } catch (error) {
    if (error.reason && error.reason !== "data" && error.reason !== "rate") showSourceFailure(error);
    showLiveError(error);
  } finally {
    window.clearInterval(state.progressTimer);
    sourceSection.disabled = false;
    resetButton.disabled = false;
    runButton.disabled = state.sourceMode === "blocked";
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
  if (!state.result || state.sourceMode !== "live" || state.result.decision !== "GO") return;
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

for (const input of [sourceEndpointInput, sourceKeyInput]) {
  input.addEventListener("input", () => setSourceState("unconfigured", "待验证"));
}

connectButton.addEventListener("click", async () => {
  const endpoint = sourceEndpointInput.value.trim();
  const accountSK = sourceKeyInput.value.trim();
  if (!endpoint || !accountSK) {
    setSourceState("unconfigured", "待补全");
    setError("source", "需要填写 Sorftime 地址和 Account-SK。");
    return;
  }

  setSourceState("checking", "验证中", "正在核对 Sorftime 账号和可用积分。");
  const check = state.sourceCheck;
  try {
    const result = await postLocalJson("/api/sorftime/health", { endpoint, accountSK });
    // A late response must not validate a different key or replace demo mode.
    if (check !== state.sourceCheck) return;
    if (result.ok !== true || result.code !== 0 || !Number.isSafeInteger(result.credits)) {
      throw new Error("本地服务未返回有效的 Sorftime 验证结果，请重启服务后再试。");
    }
    const balance = `账号认证成功，积分余额 ${formatNumber(result.credits)}。`;
    if (result.quotaOk === false || result.credits <= 0) {
      setSourceState("blocked", "已连接 · 额度不足", balance);
      setError("source", "暂时无法查询商品。请在 Sorftime 后台核对 API/CLI 额度，恢复后重新验证。");
    } else {
      setSourceState("live", "已连接", balance);
    }
  } catch (error) {
    if (check === state.sourceCheck) showSourceFailure(error);
  }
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
