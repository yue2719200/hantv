const DEFAULT_SOURCES = [];

const identityUtils = globalThis.YuauxuanIdentity || {
  conflictNames: (candidate) =>
    Array.isArray(candidate?.conflictNames)
      ? candidate.conflictNames.filter(Boolean)
      : Array.isArray(candidate?.conflictingNames)
        ? candidate.conflictingNames.filter(Boolean)
        : [],
  hasIdentityConflict(candidate) {
    return Boolean(candidate?.identityConflict) || this.conflictNames(candidate).length > 0;
  },
  isSafeFailoverCandidate(candidate) {
    return !this.hasIdentityConflict(candidate);
  },
  describeIdentityConflict(candidate) {
    const names = this.conflictNames(candidate);
    return {
      title: "身份待确认",
      label: "同名 URL 多身份",
      names,
      summary:
        names.length > 0
          ? `同一播放地址对应的频道名称：${names.join(" / ")}`
          : "同一播放地址对应多个频道名称，当前频道归属尚未确认。",
      caution: "这条线路暂不能确定属于当前频道，不建议作为默认主线路。",
    };
  },
};

const ADMIN_TOKEN_STORAGE_KEY = "yuauxuan.adminToken";
const PREFERENCES_DB_NAME = "yuauxuan-tv-preferences";
const PREFERENCES_STORE = "preferences";
const PREFERENCES_KEY = "interface";
const MAX_RECENT_CHANNELS = 16;
const REGIONAL_CHANNEL_PATTERN =
  /\b(?:SBS\s*(?:CJB|G1|JIBS|JTV|KBC|KNN|TBC|UBC)|MBC\s+(?:Chungbuk|Chuncheon|Gangwon|Jeonju|Daegu|Busan|Ulsan|Gwangju|Jeju|Cheongju|Yeongdong|Pohang|Andong|Mokpo|Yeosu|Suncheon)|KBS\s+(?:Chuncheon|Wonju|Gangneung|Daejeon|Cheongju|Chungju|Jeonju|Gwangju|Mokpo|Yeosu|Daegu|Andong|Pohang|Gyeongju|Busan|Ulsan|Changwon|Jinju))\b/i;

function getAdminSessionToken() {
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setAdminSessionToken(token) {
  const value = String(token || "").trim();
  try {
    if (value) {
      window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, value);
    } else {
      window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Storage can be blocked in hardened private browsing modes.
  }
  return value;
}

const PLAYBACK_RANK = {
  verified: 0,
  degraded: 1,
  unknown: 2,
  unsupported: 3,
  blocked: 4,
  offline: 5,
};

const STATUS_META = {
  verified: { label: "可观看", icon: "check", className: "verified" },
  degraded: { label: "较慢", icon: "clock", className: "degraded" },
  blocked: { label: "受限 / 拒绝", icon: "x", className: "blocked" },
  offline: { label: "不可观看", icon: "x", className: "offline" },
  unsupported: { label: "不支持", icon: "x", className: "unsupported" },
  unknown: { label: "待检测", icon: "clock", className: "unknown" },
};

const state = {
  catalog: null,
  settings: null,
  selectedChannelId: null,
  kind: "all",
  filter: "all",
  query: "",
  favorites: new Set(),
  recent: [],
  lastGoodLines: {},
  preferencesTimer: null,
  serverOnline: true,
  refreshing: false,
  refreshMessage: "",
  refreshTimer: null,
  pollTimer: null,
  clockTimer: null,
  eventSource: null,
  probingIds: new Set(),
  probingChannels: new Set(),
  sidebarOpen: false,
  playerOpen: false,
  playerChannelId: null,
  playerCandidateId: null,
  playerQueue: [],
  playerIndex: 0,
  playerToken: 0,
  playerStarted: false,
  playerWatchdog: null,
  waitingTimer: null,
  hls: null,
  mpegts: null,
  wakeLock: null,
  historyPushed: false,
  ignoreVideoError: false,
  lastRefreshEventKey: "",
};

const elements = {};

function cacheElements() {
  const ids = [
    "appShell",
    "statUsable",
    "statTotal",
    "generatedPill",
    "channelSearch",
    "searchClear",
    "refreshButton",
    "settingsButton",
    "connectionPill",
    "kindNav",
    "filterNav",
    "countKindAll",
    "countLive",
    "countRegional",
    "countReplay",
    "countFavorite",
    "countRecent",
    "countAll",
    "countOnline",
    "countSlow",
    "countOffline",
    "sourceCount",
    "sourceList",
    "installButton",
    "mainPanel",
    "viewTitle",
    "mobileFilterButton",
    "staleBanner",
    "staleBannerText",
    "staleRefreshButton",
    "refreshStrip",
    "refreshStripText",
    "channelGrid",
    "emptyState",
    "emptyTitle",
    "emptyText",
    "emptyRefreshButton",
    "emptySettingsButton",
    "detailsPanel",
    "detailsEmpty",
    "detailsContent",
    "detailAvatar",
    "detailGroup",
    "detailName",
    "detailMeta",
    "detailFavoriteButton",
    "detailFavoriteText",
    "detailCloseButton",
    "bestCard",
    "bestCardLabel",
    "bestSourceName",
    "bestReason",
    "detailPlayBest",
    "detailPlayBestText",
    "detailProbeAll",
    "candidateList",
    "detailBackdrop",
    "playerLayer",
    "playerBack",
    "playerStatusPill",
    "playerTitle",
    "playerProbeButton",
    "playerFullscreen",
    "video",
    "playerLoading",
    "playerLoadingTitle",
    "playerLoadingText",
    "playerError",
    "playerErrorTitle",
    "playerErrorText",
    "playerRetry",
    "playerSourceName",
    "playerSourceMeta",
    "playerSwitchNote",
    "playerSources",
    "playerIdentityWarning",
    "playerIdentityNames",
    "settingsDialog",
    "settingsForm",
    "settingsClose",
    "settingsCancel",
    "settingsSave",
    "settingsError",
    "sourceEditor",
    "addSourceButton",
    "proxyInput",
    "proxyHint",
    "clearProxyRow",
    "clearProxy",
    "adminTokenInput",
    "adminTokenHint",
    "intervalInput",
    "concurrencyInput",
    "installDialog",
    "installClose",
    "installDone",
    "installUrl",
    "toastStack",
    "sidebar",
  ];

  for (const id of ids) {
    elements[id] = document.getElementById(id);
  }
  elements.sidebar = document.querySelector(".sidebar");
}

function createIcon(name, className = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function createElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  return node;
}

function asArray(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (value && typeof value === "object") {
    return Object.entries(value).map(([id, item]) => ({ id, ...item }));
  }
  return [];
}

function clampNumber(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function openPreferencesDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("当前浏览器不支持本地偏好存储"));
      return;
    }
    const request = window.indexedDB.open(PREFERENCES_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(PREFERENCES_STORE)) {
        request.result.createObjectStore(PREFERENCES_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开本地偏好存储"));
  });
}

async function loadPreferences() {
  try {
    const db = await openPreferencesDb();
    const record = await new Promise((resolve, reject) => {
      const transaction = db.transaction(PREFERENCES_STORE, "readonly");
      const request = transaction.objectStore(PREFERENCES_STORE).get(PREFERENCES_KEY);
      request.onsuccess = () => resolve(request.result || {});
      request.onerror = () => reject(request.error || new Error("读取偏好失败"));
    });
    db.close();
    state.favorites = new Set(
      Array.isArray(record.favorites)
        ? record.favorites.filter((id) => typeof id === "string").slice(0, 500)
        : [],
    );
    state.recent = Array.isArray(record.recent)
      ? [...new Set(record.recent.filter((id) => typeof id === "string"))].slice(
          0,
          MAX_RECENT_CHANNELS,
        )
      : [];
    state.lastGoodLines =
      record.lastGoodLines && typeof record.lastGoodLines === "object"
        ? record.lastGoodLines
        : {};
  } catch {
    state.favorites = new Set();
    state.recent = [];
    state.lastGoodLines = {};
  }
}

async function savePreferences() {
  try {
    const db = await openPreferencesDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(PREFERENCES_STORE, "readwrite");
      transaction.objectStore(PREFERENCES_STORE).put(
        {
          favorites: [...state.favorites],
          recent: state.recent,
          lastGoodLines: state.lastGoodLines,
        },
        PREFERENCES_KEY,
      );
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("保存偏好失败"));
      transaction.onabort = () => reject(transaction.error || new Error("保存偏好中止"));
    });
    db.close();
  } catch {
    // The channel list remains usable when browser storage is unavailable.
  }
}

function scheduleSavePreferences() {
  window.clearTimeout(state.preferencesTimer);
  state.preferencesTimer = window.setTimeout(() => {
    state.preferencesTimer = null;
    savePreferences();
  }, 180);
}

function isRegionalChannel(channel) {
  const text = `${channel?.displayName || ""} ${channel?.name || ""} ${
    channel?.group || ""
  }`.normalize("NFKC");
  return REGIONAL_CHANNEL_PATTERN.test(text);
}

function channelKind(channel) {
  if (channel?.replay) {
    return "replay";
  }
  return isRegionalChannel(channel) ? "regional" : "live";
}

function toggleFavorite(channelId) {
  if (!channelId) {
    return;
  }
  const active = state.favorites.has(channelId);
  const removesSelectedFromFavorites =
    active && state.kind === "favorites" && state.selectedChannelId === channelId;
  if (active) {
    state.favorites.delete(channelId);
  } else {
    state.favorites.add(channelId);
  }
  scheduleSavePreferences();
  if (removesSelectedFromFavorites) {
    state.selectedChannelId = null;
  }
  renderAll();
  if (removesSelectedFromFavorites) {
    (
      elements.channelGrid.querySelector(".channel-card") ||
      elements.kindNav.querySelector('[data-kind="favorites"]')
    )?.focus({ preventScroll: true });
  }
  showToast(
    active ? "已取消收藏" : "已收藏",
    active ? "频道已从“我的收藏”移除" : "可在左侧“我的收藏”快速找到",
    "success",
    1800,
  );
}

function rememberPlayback(channelId, candidateId) {
  if (!channelId || !candidateId) {
    return;
  }
  state.recent = [channelId, ...state.recent.filter((id) => id !== channelId)].slice(
    0,
    MAX_RECENT_CHANNELS,
  );
  state.lastGoodLines[channelId] = {
    candidateId,
    playedAt: new Date().toISOString(),
  };
  scheduleSavePreferences();
  renderNavigation();
  if (state.kind === "recent") {
    renderChannels();
  }
}

function normalizeProbe(probe) {
  const rawStatus = String(probe?.status || "unknown").toLowerCase();
  const status = Object.hasOwn(STATUS_META, rawStatus) ? rawStatus : "unknown";
  const finiteOrNull = (value) => {
    if (value === null || value === undefined || value === "") {
      return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  return {
    status,
    reason: probe?.reason || "",
    checkedAt: probe?.checkedAt || probe?.lastCheckedAt || "",
    ttfbMs: finiteOrNull(probe?.ttfbMs),
    totalMs: finiteOrNull(probe?.totalMs),
    httpStatus: finiteOrNull(probe?.httpStatus),
    resolution: probe?.resolution || probe?.quality || "",
    bandwidth: finiteOrNull(probe?.bandwidth),
    protocol: String(probe?.protocol || probe?.contentType || "").trim(),
    contentType: String(probe?.contentType || "").trim(),
    note: probe?.note || "",
  };
}

function candidatePlayRank(candidate) {
  const status = candidate?.probe?.status || "unknown";
  return PLAYBACK_RANK[status] ?? 3;
}

function normalizeCatalog(rawCatalog) {
  const raw = rawCatalog && typeof rawCatalog === "object" ? rawCatalog : {};
  const rawSources = asArray(raw.sources).map((source, index) => ({
    ...source,
    id: String(source.id || `source-${index + 1}`),
    name: String(source.name || source.id || `源 ${index + 1}`),
    enabled: source.enabled !== false,
  }));

  const channels = asArray(raw.channels)
    .map((channel, index) => {
      const rawCandidates = asArray(channel.candidates)
        .map((candidate, candidateIndex) => {
          const candidateId = String(
            candidate.id || `${channel.id || `c-${index}`}-line-${candidateIndex + 1}`,
          );
          const conflictNames = identityUtils.conflictNames(candidate);
          return {
            ...candidate,
            id: candidateId,
            sourceId: String(candidate.sourceId || ""),
            sourceName: String(
              candidate.sourceName ||
                rawSources.find((source) => source.id === candidate.sourceId)?.name ||
                "未知来源",
            ),
            rawName: String(candidate.rawName || candidate.name || "未命名线路"),
            logo: String(candidate.logo || ""),
            identityConflict:
              identityUtils.hasIdentityConflict(candidate) || conflictNames.length > 0,
            conflictNames,
            playPath: String(
              candidate.playPath || `/relay/${encodeURIComponent(candidateId)}`,
            ),
            probe: normalizeProbe(candidate.probe),
            score: Number.isFinite(Number(candidate.score)) ? Number(candidate.score) : 0,
          };
        });

      const explicitBest = rawCandidates.find(
        (candidate) => candidate.id === channel.bestCandidateId,
      );
      const bestCandidate = explicitBest || rawCandidates[0] || null;
      const cleanName = String(
        channel.displayName || channel.name || bestCandidate?.rawName || `频道 ${index + 1}`,
      );

      return {
        ...channel,
        id: String(channel.id || `channel-${index + 1}`),
        number: String(index + 1).padStart(3, "0"),
        name: String(channel.name || cleanName),
        displayName: cleanName,
        group: String(channel.group || channel.groupTitle || "其他频道"),
        logo: String(channel.logo || bestCandidate?.logo || ""),
        candidates: rawCandidates,
        bestCandidateId: bestCandidate?.id || "",
        bestStatus: bestCandidate?.probe?.status || "unknown",
        candidateCount: rawCandidates.length,
      };
    });

  return {
    ...raw,
    sources: rawSources,
    channels,
    generatedAt: raw.generatedAt || raw.updatedAt || "",
    refresh: raw.refresh || {},
  };
}

function getCandidateById(candidateId) {
  if (!state.catalog || !candidateId) {
    return null;
  }
  for (const channel of state.catalog.channels) {
    const candidate = channel.candidates.find((item) => item.id === candidateId);
    if (candidate) {
      return { channel, candidate };
    }
  }
  return null;
}

function getSelectedChannel() {
  if (!state.catalog || !state.selectedChannelId) {
    return null;
  }
  return (
    state.catalog.channels.find((channel) => channel.id === state.selectedChannelId) || null
  );
}

function getBestCandidate(channel) {
  if (!channel?.candidates?.length) {
    return null;
  }
  return (
    channel.candidates.find((candidate) => candidate.id === channel.bestCandidateId) ||
    channel.candidates[0]
  );
}

function statusMeta(status) {
  return STATUS_META[status] || STATUS_META.unknown;
}

function createStatusPill(status) {
  const meta = statusMeta(status);
  const pill = createElement("span", `status-pill status-pill--${meta.className}`);
  pill.append(createIcon(meta.icon), document.createTextNode(meta.label));
  return pill;
}

function createIdentityPill(label = "身份待确认") {
  const pill = createElement("span", "status-pill status-pill--conflict");
  pill.append(createIcon("info"), document.createTextNode(label));
  return pill;
}

function appendIdentityNameChips(container, names) {
  for (const name of names) {
    container.append(createElement("span", "identity-name-chip", name));
  }
}

function createIdentityWarning(candidate) {
  const description = identityUtils.describeIdentityConflict(candidate);
  const warning = createElement("div", "identity-warning");
  const mark = createElement("span", "identity-warning__mark", "!");
  mark.setAttribute("aria-hidden", "true");
  const copy = createElement("div", "identity-warning__copy");
  copy.append(
    createElement(
      "strong",
      "",
      `${description.title} · ${description.label}`,
    ),
  );
  if (description.names.length > 0) {
    copy.append(
      createElement("p", "", "同一播放地址对应的频道名称："),
    );
    const names = createElement("div", "identity-warning__names");
    appendIdentityNameChips(names, description.names);
    copy.append(names);
  } else {
    copy.append(createElement("p", "", description.summary));
  }
  copy.append(createElement("span", "identity-warning__caution", description.caution));
  warning.append(mark, copy);
  return warning;
}

function formatRelativeTime(value) {
  if (!value) {
    return "尚未验证";
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return String(value);
  }
  const diff = Math.max(0, Date.now() - timestamp);
  const seconds = Math.floor(diff / 1000);
  if (seconds < 12) {
    return "刚刚";
  }
  if (seconds < 60) {
    return `${seconds} 秒前`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} 分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days} 天前`;
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function formatAbsoluteTime(value) {
  if (!value) {
    return "尚未验证";
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return String(value);
  }
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function formatLatency(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) {
    return "—";
  }
  if (value < 1000) {
    return `${Math.round(value)}ms`;
  }
  return `${(value / 1000).toFixed(2)}s`;
}

function formatResolution(resolution) {
  if (!resolution) {
    return "分辨率未知";
  }
  if (typeof resolution === "object") {
    const width = resolution.width || resolution.w;
    const height = resolution.height || resolution.h;
    return width && height ? `${width}×${height}` : "分辨率未知";
  }
  return String(resolution);
}

function formatProtocol(protocol, contentType) {
  const source = `${protocol || ""} ${contentType || ""}`.toLowerCase();
  if (source.includes("mpegurl") || source.includes("m3u8") || source.includes("hls")) {
    return "HLS";
  }
  if (source.includes("mpegts") || source.includes("mp2t") || /\bts\b/.test(source)) {
    return "MPEG-TS";
  }
  if (source.includes("flv")) {
    return "FLV";
  }
  if (source.includes("mp4")) {
    return "MP4";
  }
  if (protocol) {
    return String(protocol).toUpperCase();
  }
  return "未知格式";
}

function humanizeReason(reason, httpStatus) {
  const text = String(reason || "").trim();
  if (!text) {
    if (httpStatus) {
      return `源站返回 HTTP ${httpStatus}`;
    }
    return "";
  }
  const key = text.toLowerCase();
  const reasons = {
    timeout: "连接超时，源站响应过慢或当前网络不可达",
    dns: "域名解析失败",
    dns_error: "域名解析失败",
    connection_refused: "源站拒绝连接",
    connection_reset: "连接被源站中断",
    invalid_media: "返回内容不是可播放的媒体清单",
    invalid_manifest: "播放清单格式无效",
    manifest_only: "清单可读，但首个媒体分片加载失败",
    segment_failed: "首个媒体分片加载失败",
    empty_segment: "媒体分片为空",
    manifestloaderror: "播放清单加载失败，源站可能失效或拒绝访问",
    manifestparsingerror: "播放清单格式无法解析",
    levelloaderror: "视频清晰度清单加载失败",
    fragloaderror: "媒体分片加载失败",
    fragloadtimeout: "媒体分片加载超时",
    manifestloadtimeout: "播放清单加载超时",
    bufferstallederror: "播放缓冲长时间没有恢复",
    notallowederror: "浏览器阻止了自动播放，请按确认键开始",
    drm: "包含当前客户端不支持的加密或 DRM",
    unsupported: "当前播放器不支持此协议或编码",
    unsupported_protocol: "当前播放器不支持此协议",
    forbidden: "源站拒绝访问（401/403）",
    upstream_http: "源站返回错误",
    redirect_limit: "重定向次数过多",
    too_large: "清单异常过大，已中止探测",
    invalid_url: "播放地址格式无效",
    network: "网络请求失败",
    variant_failed: "清晰度列表加载失败",
    not_found: "直播地址已失效",
    network_error: "网络连接异常",
    html_not_stream: "源站返回了网页",
    invalid_media_segment: "视频分片无效",
    invalid_hls_manifest: "直播清单无效",
    access_denied: "源站拒绝访问",
    slow_first_response: "起播响应较慢",
    not_probed: "等待检测",
    rate_limited: "源站限制了请求频率",
  };
  if (reasons[key]) {
    return reasons[key];
  }
  if (/^http[_ ]?\d{3}/i.test(text) || /^\d{3}$/.test(text)) {
    const code = text.match(/\d{3}/)?.[0] || httpStatus;
    return `源站返回 HTTP ${code}`;
  }
  return text.replaceAll("_", " ");
}

function safeLogoUrl(value) {
  if (!value) {
    return "";
  }
  try {
    const url = new URL(String(value), window.location.origin);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.href;
    }
  } catch {
    return "";
  }
  return "";
}

function initialsFor(name) {
  const cleaned = String(name || "TV")
    .normalize("NFKC")
    .replace(/[()[\]{}<>【】（）]/g, " ")
    .trim();
  const compact = cleaned.replace(/\s+/g, "");
  const latin = compact.match(/[A-Za-z0-9]+/);
  if (latin && latin[0].length >= 2) {
    return latin[0].slice(0, 3).toUpperCase();
  }
  return Array.from(compact).slice(0, 2).join("").toUpperCase() || "TV";
}

function createAvatar(item, large = false) {
  const avatar = createElement(
    "div",
    `channel-avatar${large ? " channel-avatar--large" : ""}`,
    initialsFor(item.displayName || item.name || item.rawName),
  );
  const logoUrl = safeLogoUrl(item.logo);
  if (logoUrl) {
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.src = logoUrl;
    image.addEventListener("error", () => image.remove(), { once: true });
    avatar.append(image);
  }
  return avatar;
}

function describeProbe(probe, compact = false) {
  const status = probe?.status || "unknown";
  if (status === "verified") {
    return `${formatResolution(probe.resolution)} · ${formatLatency(probe.ttfbMs)}`;
  }
  if (status === "degraded") {
    return `响应 ${formatLatency(probe.ttfbMs)} · 建议备用`;
  }
  if (status === "unknown") {
    return "等待首次检测";
  }
  const reason = humanizeReason(probe?.reason, probe?.httpStatus);
  if (compact) {
    return reason || "最近一次检测失败";
  }
  return reason || "最近一次检测失败";
}

function isRefreshing() {
  const catalogRefreshState = String(state.catalog?.refresh?.state || "").toLowerCase();
  return (
    state.refreshing ||
    ["running", "refreshing", "probing", "fetching"].includes(catalogRefreshState)
  );
}

function serverRefreshState() {
  const refresh = state.catalog?.refresh || {};
  const refreshState = String(refresh.state || refresh.status || "").toLowerCase();
  const running =
    ["running", "refreshing", "probing", "fetching"].includes(refreshState) ||
    refresh.running === true;
  const finished =
    ["idle", "done", "completed", "success", "error", "failed"].includes(refreshState) ||
    refresh.running === false ||
    refresh.completed === true;
  return { known: running || finished, running, refreshState };
}

function currentRefreshMessage() {
  if (state.refreshMessage) {
    return state.refreshMessage;
  }
  return (
    state.catalog?.refresh?.message ||
    "正在更新播放列表并探测线路，频道列表会保留上一次结果…"
  );
}

function updateConnection() {
  const online = state.serverOnline && navigator.onLine !== false;
  elements.connectionPill.classList.toggle("is-online", online);
  elements.connectionPill.classList.toggle("is-offline", !online);
  elements.connectionPill.querySelector("span").textContent = online ? "Hub 已连接" : "Hub 离线";
}

async function apiFetch(path, options = {}) {
  const { method = "GET", body, signal, timeout = 70000, adminToken } = options;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(new Error("请求超时")), timeout);
  if (signal) {
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  const headers = { Accept: "application/json" };
  const token =
    adminToken !== undefined ? String(adminToken || "").trim() : getAdminSessionToken();
  if (token) {
    headers["x-admin-token"] = token;
  }
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  try {
    const response = await fetch(path, {
      method,
      headers,
      body: payload,
      cache: "no-store",
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      const errorCode =
        data && typeof data === "object" ? String(data.error || data.message || "") : "";
      const errorMessage =
        response.status === 401
          ? "Hub 管理鉴权失败：请在“设置 → Hub 管理令牌”填写正确的 YUANXUAN_ADMIN_TOKEN 后重试。"
          : errorCode ||
            (typeof data === "string" && data) ||
            `请求失败（HTTP ${response.status}）`;
      const error = new Error(errorMessage);
      error.status = response.status;
      error.code = errorCode;
      error.data = data;
      throw error;
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError" || /请求超时/.test(String(error?.message || ""))) {
      throw new Error("Hub 响应超时，请稍后再试");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchCatalog({ silent = false } = {}) {
  try {
    const rawCatalog = await apiFetch("/api/catalog");
    state.catalog = normalizeCatalog(rawCatalog);
    state.serverOnline = true;
    updateConnection();
    if (state.selectedChannelId) {
      const selectedExists = state.catalog.channels.some(
        (channel) => channel.id === state.selectedChannelId,
      );
      if (!selectedExists) {
        state.selectedChannelId = null;
      }
    }
    renderAll();
    return state.catalog;
  } catch (error) {
    state.serverOnline = false;
    updateConnection();
    renderStaleState();
    if (!silent) {
      showToast("读取频道失败", error.message || "无法连接 Hub", "error");
    }
    if (!state.catalog) {
      showEmptyState(
        "无法连接 Hub",
        "请确认 HanTV 韩视 Hub 正在运行，且这台设备与 Hub 处于同一网络。",
        { hideRefresh: false },
      );
    }
    throw error;
  }
}

async function fetchSettings({ silent = true } = {}) {
  try {
    state.settings = await apiFetch("/api/settings");
    renderStaleState();
    return state.settings;
  } catch (error) {
    if (!silent) {
      showToast("读取设置失败", error.message || "请检查 Hub 状态", "error");
    }
    throw error;
  }
}

function setRefreshing(active, message = "") {
  state.refreshing = active;
  state.refreshMessage = message;
  renderRefreshState();
}

function renderRefreshState() {
  const active = isRefreshing();
  elements.refreshStrip.classList.toggle("is-hidden", !active);
  elements.refreshStripText.textContent = currentRefreshMessage();
  elements.refreshButton.disabled = active;
  elements.emptyRefreshButton.disabled = active;
  elements.refreshButton.classList.toggle("is-loading", active);
}

async function triggerRefresh({ quiet = false } = {}) {
  if (isRefreshing()) {
    return;
  }
  setRefreshing(true, "正在让 Hub 更新源并重新探测线路…");
  if (!quiet) {
    showToast("开始同步", "源更新与线路探测将在 Hub 后台执行", "info", 2800);
  }
  try {
    await apiFetch("/api/actions/refresh", { method: "POST", body: {}, timeout: 15000 });
    window.clearTimeout(state.refreshTimer);
    let attempts = 0;
    const initialGeneratedAt = state.catalog?.generatedAt || "";
    const pollRefresh = async () => {
      attempts += 1;
      try {
        await fetchCatalog({ silent: true });
      } catch {
        // The interval below retries while the Hub remains unreachable.
      }
      const serverStatus = serverRefreshState();
      const catalogChanged =
        Boolean(state.catalog?.generatedAt) &&
        state.catalog.generatedAt !== initialGeneratedAt;
      const waitingForUnknownServer =
        !serverStatus.known &&
        !catalogChanged &&
        attempts < 30 &&
        state.serverOnline;
      const stillRunning =
        serverStatus.running || waitingForUnknownServer || !state.serverOnline;
      if (stillRunning && attempts < 90 && (serverStatus.running || !serverStatus.known)) {
        state.refreshTimer = window.setTimeout(pollRefresh, 2000);
        return;
      }
      setRefreshing(false, "");
      await fetchSettings().catch(() => {});
      if (!quiet && !stillRunning) {
        showToast("同步完成", "频道去重与线路状态已经更新", "success");
      }
    };
    state.refreshTimer = window.setTimeout(pollRefresh, 900);
  } catch (error) {
    setRefreshing(false, "");
    showToast("同步失败", error.message || "Hub 未接受刷新请求", "error");
  }
}

function connectEvents() {
  if (!("EventSource" in window) || state.eventSource) {
    return;
  }
  const source = new EventSource("/api/events");
  state.eventSource = source;

  const handleCatalogPayload = (payload) => {
    const candidateCatalog =
      payload?.catalog && typeof payload.catalog === "object" ? payload.catalog : payload;
    if (candidateCatalog && Array.isArray(candidateCatalog.channels)) {
      state.catalog = normalizeCatalog(candidateCatalog);
      state.serverOnline = true;
      updateConnection();
      renderAll();
      return true;
    }
    return false;
  };

  const handleRefreshPayload = (payload) => {
    if (!payload || typeof payload !== "object") {
      return;
    }
    const refresh = payload.refresh && typeof payload.refresh === "object" ? payload.refresh : payload;
    const refreshState = String(refresh.state || refresh.status || "").toLowerCase();
    const finished =
      ["idle", "done", "completed", "success", "error", "failed"].includes(refreshState) ||
      refresh.running === false ||
      refresh.completed === true;
    const message = String(refresh.message || refresh.error || "");
    if (!finished) {
      state.refreshing = true;
      state.refreshMessage = message || currentRefreshMessage();
      renderRefreshState();
      return;
    }

    const eventKey = `${refresh.finishedAt || refresh.updatedAt || ""}|${refreshState}|${message}`;
    if (eventKey === state.lastRefreshEventKey) {
      return;
    }
    state.lastRefreshEventKey = eventKey;
    state.refreshing = false;
    state.refreshMessage = "";
    renderRefreshState();
    fetchCatalog({ silent: true }).catch(() => {});
    if (["error", "failed"].includes(refreshState) || refresh.error) {
      showToast("同步出现异常", message || "已保留上一版可用频道", "warn");
    }
  };

  const handleMessage = (event, forcedType) => {
    let payload = event.data;
    try {
      payload = JSON.parse(event.data);
    } catch {
      // Plain text refresh status is supported below.
    }
    const type = forcedType || payload?.type || (payload?.refresh ? "refresh" : "catalog");
    if (type === "catalog") {
      if (!handleCatalogPayload(payload)) {
        fetchCatalog({ silent: true }).catch(() => {});
      }
      return;
    }
    if (type === "refresh") {
      handleRefreshPayload(payload);
      if (payload?.catalog) {
        handleCatalogPayload(payload.catalog);
      }
    }
  };

  source.onmessage = (event) => handleMessage(event);
  for (const eventName of ["catalog", "refresh"]) {
    source.addEventListener(eventName, (event) => handleMessage(event, eventName));
  }
  source.onerror = () => {
    // EventSource reconnects itself. Polling remains active as a fallback.
  };
}

function renderAll() {
  if (!state.catalog) {
    renderRefreshState();
    return;
  }
  const focus = document.activeElement?.dataset;
  if (!state.selectedChannelId && window.innerWidth > 1260) {
    state.selectedChannelId = getVisibleChannels().find(channel => channel.bestStatus === "verified")?.id;
  }
  renderSummary();
  renderNavigation();
  renderSources();
  renderStaleState();
  renderRefreshState();
  renderChannels();
  renderDetails();
  renderPlayerSources();
  for (const key of [
    "channelId",
    "favoriteChannel",
    "playCandidate",
    "probeCandidate",
    "playerCandidate",
  ]) {
    if (!focus?.[key]) continue;
    const attribute = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    document.querySelector(`[data-${attribute}="${CSS.escape(focus[key])}"]`)?.focus({ preventScroll: true });
  }
}

function renderSummary() {
  const channels = state.catalog?.channels || [];
  const usable = channels.filter((channel) =>
    ["verified", "degraded"].includes(channel.bestStatus),
  ).length;
  elements.statUsable.textContent = String(usable);
  elements.statTotal.textContent = String(channels.length);
  elements.generatedPill.textContent = state.catalog.probedAt
    ? `检测于 ${formatRelativeTime(state.catalog.probedAt)}`
    : "等待首次同步";
  elements.generatedPill.title = state.catalog.generatedAt
    ? `生成时间：${formatAbsoluteTime(state.catalog.generatedAt)}`
    : "";
}

function channelFilterBuckets(channels = state.catalog?.channels || []) {
  return {
    all: channels,
    online: channels.filter((channel) => channel.bestStatus === "verified"),
    slow: channels.filter((channel) =>
      ["degraded", "unknown"].includes(channel.bestStatus),
    ),
    offline: channels.filter((channel) =>
      ["offline", "unsupported", "blocked"].includes(channel.bestStatus),
    ),
  };
}

function channelKindBuckets() {
  const channels = state.catalog?.channels || [];
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  return {
    all: channels,
    live: channels.filter((channel) => channelKind(channel) === "live"),
    regional: channels.filter((channel) => channelKind(channel) === "regional"),
    replay: channels.filter((channel) => channelKind(channel) === "replay"),
    favorites: channels.filter((channel) => state.favorites.has(channel.id)),
    recent: state.recent.map((id) => byId.get(id)).filter(Boolean),
  };
}

function renderNavigation() {
  const kinds = channelKindBuckets();
  const buckets = channelFilterBuckets(kinds[state.kind] || kinds.all);
  elements.countKindAll.textContent = String(kinds.all.length);
  elements.countLive.textContent = String(kinds.live.length);
  elements.countRegional.textContent = String(kinds.regional.length);
  elements.countReplay.textContent = String(kinds.replay.length);
  elements.countFavorite.textContent = String(kinds.favorites.length);
  elements.countRecent.textContent = String(kinds.recent.length);
  elements.countAll.textContent = String(buckets.all.length);
  elements.countOnline.textContent = String(buckets.online.length);
  elements.countSlow.textContent = String(buckets.slow.length);
  elements.countOffline.textContent = String(buckets.offline.length);
  for (const button of elements.kindNav.querySelectorAll("[data-kind]")) {
    const active = button.dataset.kind === state.kind;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  for (const button of elements.filterNav.querySelectorAll("[data-filter]")) {
    const active = button.dataset.filter === state.filter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  const kindLabels = {
    all: "全部频道",
    live: "直播频道",
    regional: "地方台",
    replay: "轮播节目",
    favorites: "我的收藏",
    recent: "最近观看",
  };
  const statusLabels = {
    all: "",
    online: "可观看",
    slow: "较慢 / 待复测",
    offline: "不可观看",
  };
  elements.viewTitle.textContent = [kindLabels[state.kind], statusLabels[state.filter]]
    .filter(Boolean)
    .join(" · ");
}

function renderSources() {
  elements.sourceList.replaceChildren();
  const sources = state.catalog?.sources || [];
  elements.sourceCount.textContent = `${sources.length} 个`;
  if (!sources.length) {
    elements.sourceList.append(
      createElement("div", "source-empty", "还没有启用播放列表源"),
    );
    return;
  }

  for (const source of sources) {
    const sourceStatus = source.status || {};
    const derivedCount = (state.catalog.channels || []).reduce(
      (sum, channel) =>
        sum +
        channel.candidates.filter((candidate) => candidate.sourceId === source.id).length,
      0,
    );
    const rawCount = sourceStatus.entryCount ?? source.count;
    const count = Number.isFinite(Number(rawCount)) ? Number(rawCount) : derivedCount;
    const lastSuccessAt = sourceStatus.lastSuccessAt || source.lastSuccessAt || null;
    const lastError = sourceStatus.error || source.lastError || "";
    const item = createElement("div", "source-item");
    item.title = `${source.name} · ${count} 条线路`;
    const mark = createElement("span", "source-item__mark", initialsFor(source.name).slice(0, 2));
    const copy = createElement("div", "source-item__copy");
    const name = createElement("strong", "", source.name);
    const metaText = lastError
      ? `${count} 条线路 · 上次异常，保留缓存`
      : lastSuccessAt
        ? `${count} 条线路 · ${formatRelativeTime(lastSuccessAt)}`
        : `${count} 条线路 · 尚未更新`;
    const meta = createElement("small", "", metaText);
    copy.append(name, meta);
    const dot = createElement(
      "span",
      `source-item__dot${lastError ? " is-error" : lastSuccessAt ? " is-ok" : ""}`,
    );
    item.append(mark, copy, dot);
    elements.sourceList.append(item);
  }
}

function renderStaleState() {
  if (!state.catalog?.generatedAt) {
    elements.staleBanner.classList.add("is-hidden");
    return;
  }
  const generated = Date.parse(state.catalog.probedAt || state.catalog.generatedAt);
  const intervalMinutes = clampNumber(
    state.settings?.probe?.intervalMinutes ?? state.catalog?.refresh?.intervalMinutes,
    15,
    1,
    1440,
  );
  const maxAge = Math.max(intervalMinutes * 2.5, 30) * 60 * 1000;
  const isStale = Number.isFinite(generated) && Date.now() - generated > maxAge;
  const refreshError = state.catalog.refresh?.error;
  const shouldShow = isStale || Boolean(refreshError) || !state.serverOnline;
  elements.staleBanner.classList.toggle("is-hidden", !shouldShow);
  if (!state.serverOnline) {
    elements.staleBannerText.textContent = "已断开连接，当前显示上次检测结果";
  } else if (refreshError) {
    elements.staleBannerText.textContent = `最近一次同步异常：${humanizeReason(refreshError)}。当前仍保留上一次结果。`;
  } else if (isStale) {
    elements.staleBannerText.textContent = `上次检测于 ${formatRelativeTime(state.catalog.probedAt || state.catalog.generatedAt)}，可能已经变化。`;
  }
}

function getVisibleChannels() {
  const kinds = channelKindBuckets();
  const kindChannels = kinds[state.kind] || kinds.all;
  const base = kindChannels.filter((channel) => {
    if (state.filter === "online") {
      return channel.bestStatus === "verified";
    }
    if (state.filter === "slow") {
      return ["degraded", "unknown"].includes(channel.bestStatus);
    }
    if (state.filter === "offline") {
      return ["offline", "unsupported", "blocked"].includes(channel.bestStatus);
    }
    return true;
  });
  const query = state.query.trim().toLowerCase().normalize("NFKC");
  if (!query) {
    return base;
  }
  return base.filter((channel) => {
    const haystack = [
      channel.displayName,
      channel.name,
      channel.group,
      ...channel.candidates.flatMap((candidate) => [
        candidate.rawName,
        candidate.sourceName,
        candidate.sourceId,
      ]),
    ]
      .join(" ")
      .toLowerCase()
      .normalize("NFKC");
    return query.split(/\s+/).every((token) => haystack.includes(token));
  });
}

function renderChannels() {
  const visible = getVisibleChannels();
  elements.channelGrid.replaceChildren();
  if (!visible.length) {
    const hasAny = (state.catalog?.channels?.length || 0) > 0;
    if (hasAny) {
      showEmptyState(
        state.query ? "没有匹配的频道" : "这个筛选下暂无频道",
        state.query
          ? "换个频道名、源名称或关键词试试。"
          : "切换左侧筛选，或刷新一次重新探测全部线路。",
        { hideRefresh: !state.query },
      );
    } else {
      showEmptyState(
        "等待第一次同步",
        "HanTV 韩视会先拉取韩国源、合并重复频道，再逐条验证播放是否可用。",
      );
    }
    return;
  }
  elements.emptyState.classList.add("is-hidden");
  const fragment = document.createDocumentFragment();
  for (const channel of visible) {
    fragment.append(createChannelCard(channel));
  }
  elements.channelGrid.append(fragment);
}

function createChannelCard(channel) {
  const best = getBestCandidate(channel);
  const bestConflict = Boolean(best?.identityConflict);
  const favorite = state.favorites.has(channel.id);
  const card = document.createElement("button");
  card.type = "button";
  card.className = "channel-card";
  card.dataset.channelId = channel.id;
  card.classList.toggle("is-active", channel.id === state.selectedChannelId);
  const status = statusMeta(channel.bestStatus);
  card.setAttribute(
    "aria-label",
    bestConflict
      ? `${channel.displayName}${favorite ? "，已收藏" : ""}，${channel.candidateCount} 条线路，首选线路身份待确认`
      : `${channel.displayName}${favorite ? "，已收藏" : ""}，${channel.candidateCount} 条线路，当前${status.label}`,
  );
  card.title = best ? `${status.label} · ${describeProbe(best.probe)}` : status.label;

  const name = createElement("span", "channel-card__name", channel.displayName);
  if (favorite) {
    const mark = createElement("span", "favorite-mark", "★");
    mark.setAttribute("aria-hidden", "true");
    name.prepend(mark);
  }
  if (channel.replay) name.append(createElement("small", "repeat-label", "轮播"));
  if (bestConflict) name.append(createIdentityPill());
  const latency = ["verified", "degraded"].includes(channel.bestStatus)
    ? formatLatency(best?.probe.ttfbMs) : "—";
  card.append(
    createElement("span", "station-number", channel.number),
    name,
    createElement("span", "route-count", channel.candidateCount + " 条"),
    createElement("span", "latency-label", latency),
    createStatusPill(channel.bestStatus),
  );
  return card;
}

function showEmptyState(title, text, { hideRefresh = false } = {}) {
  elements.emptyTitle.textContent = title;
  elements.emptyText.textContent = text;
  elements.emptyRefreshButton.classList.toggle("is-hidden", hideRefresh);
  elements.emptyState.classList.remove("is-hidden");
}

function selectChannel(channelId) {
  const channel = state.catalog?.channels.find((item) => item.id === channelId);
  if (!channel) {
    return;
  }
  state.selectedChannelId = channel.id;
  for (const card of elements.channelGrid.querySelectorAll(".channel-card")) {
    card.classList.toggle("is-active", card.dataset.channelId === channel.id);
  }
  renderDetails();
  openDetailsSheet();
}

function openDetailsSheet() {
  if (window.matchMedia("(max-width: 1260px)").matches) {
    elements.detailsPanel.classList.add("is-open");
    elements.detailBackdrop.classList.remove("is-hidden");
    elements.detailPlayBest.focus({ preventScroll: true });
  }
}

function closeDetailsSheet() {
  if (elements.detailsPanel.classList.contains("is-open")) {
    elements.channelGrid.querySelector(".is-active")?.focus({ preventScroll: true });
  }
  elements.detailsPanel.classList.remove("is-open");
  elements.detailBackdrop.classList.add("is-hidden");
}

function renderDetails() {
  const channel = getSelectedChannel();
  if (!channel) {
    elements.detailsEmpty.classList.remove("is-hidden");
    elements.detailsContent.classList.add("is-hidden");
    delete elements.detailFavoriteButton.dataset.favoriteChannel;
    closeDetailsSheet();
    return;
  }
  elements.detailsEmpty.classList.add("is-hidden");
  elements.detailsContent.classList.remove("is-hidden");
  elements.detailAvatar.replaceWith(
    Object.assign(createAvatar(channel, true), { id: "detailAvatar" }),
  );
  elements.detailAvatar = document.getElementById("detailAvatar");
  elements.detailGroup.textContent = channel.replay ? "轮播" : "直播";
  elements.detailName.textContent = channel.displayName;
  elements.detailMeta.textContent = `${channel.candidateCount} 条线路 · ${new Set(
    channel.candidates.flatMap((candidate) => candidate.sourceIds || [candidate.sourceId]),
  ).size} 个来源`;
  const favorite = state.favorites.has(channel.id);
  elements.detailFavoriteButton.classList.toggle("is-active", favorite);
  elements.detailFavoriteButton.setAttribute("aria-pressed", String(favorite));
  elements.detailFavoriteButton.dataset.favoriteChannel = channel.id;
  elements.detailFavoriteButton.title = favorite ? "取消收藏" : "收藏这个频道";
  elements.detailFavoriteText.textContent = favorite ? "已收藏" : "收藏";

  const best = getBestCandidate(channel);
  const bestHasConflict = Boolean(best?.identityConflict);
  elements.bestCard.classList.toggle("has-conflict", bestHasConflict);
  elements.bestCardLabel.textContent = bestHasConflict
    ? "身份待确认 · 同名 URL 多身份"
    : channel.availableCount ? "推荐线路" : "最近检测";
  elements.detailPlayBestText.textContent = bestHasConflict ? "仍要播放" : channel.availableCount ? "播放" : "试播";
  if (!best) {
    elements.bestSourceName.textContent = "没有可用候选源";
    elements.bestReason.textContent = "请到设置中检查播放列表源并重新同步。";
    elements.detailPlayBest.disabled = true;
    elements.detailPlayBest.dataset.candidateId = "";
  } else {
    if (bestHasConflict) {
      const description = identityUtils.describeIdentityConflict(best);
      elements.bestSourceName.textContent = `${best.sourceName} · ${best.rawName}`;
      elements.bestReason.textContent = `${description.summary}。${description.caution}`;
    } else {
      elements.bestSourceName.textContent = best.sourceName;
      elements.bestReason.textContent =
        best.probe.status === "verified"
          ? `${formatResolution(best.probe.resolution)} · ${formatLatency(
              best.probe.ttfbMs,
            )} · 验证于 ${formatRelativeTime(best.probe.checkedAt)}`
          : describeProbe(best.probe);
    }
    elements.detailPlayBest.disabled = false;
    elements.detailPlayBest.dataset.candidateId = best.id;
  }

  elements.candidateList.replaceChildren();
  for (const candidate of channel.candidates) {
    elements.candidateList.append(createCandidateItem(candidate, best, channel));
  }
  elements.detailProbeAll.disabled =
    state.probingChannels.has(channel.id) || !channel.candidates.length;
  elements.detailProbeAll.lastChild.textContent = state.probingChannels.has(channel.id)
    ? "复测中…"
    : "全部复测";
}

function createCandidateItem(candidate, best, channel) {
  const isBest = best && candidate.id === best.id && ["verified", "degraded"].includes(best.probe.status);
  const isLastGood = state.lastGoodLines[channel.id]?.candidateId === candidate.id;
  const hasConflict = Boolean(candidate.identityConflict);
  const status = candidate.probe.status;
  const item = createElement(
    "article",
    `candidate-item${isBest ? " is-best" : ""}${hasConflict ? " is-conflict" : ""}`,
  );

  const copy = createElement("div", "candidate-item__copy");
  const top = createElement("div", "candidate-item__top");
  top.append(createElement("span", "candidate-item__source", `${channel.candidates.indexOf(candidate) + 1}　${candidate.sourceName}`));
  if (hasConflict) {
    top.append(createElement("span", "candidate-item__conflict", "身份待确认"));
  } else if (isBest) {
    top.append(createElement("span", "candidate-item__best", "当前优选"));
  }
  if (isLastGood && !hasConflict) {
    top.append(createElement("span", "candidate-item__stable", "上次稳定"));
  }
  copy.append(top);
  copy.append(createElement("span", "candidate-item__raw", candidate.rawName));
  if (hasConflict) {
    copy.append(createIdentityWarning(candidate));
  }

  const facts = createElement("div", "candidate-item__facts");
  facts.append(createStatusPill(status));
  if (candidate.probe.resolution) facts.append(createElement("span", "", formatResolution(candidate.probe.resolution)));
  facts.append(
    createElement(
      "span",
      "",
      candidate.probe.ttfbMs !== null
        ? `响应 ${formatLatency(candidate.probe.ttfbMs)}`
        : "响应 —",
    ),
  );
  const checked = createElement(
    "span",
    "",
    candidate.probe.checkedAt
      ? `验证于 ${formatRelativeTime(candidate.probe.checkedAt)}`
      : "尚未验证",
  );
  checked.title = formatAbsoluteTime(candidate.probe.checkedAt);
  facts.append(checked);
  if (candidate.probe.protocol && candidate.probe.protocol !== "unknown") {
    facts.append(
      createElement(
        "span",
        "",
        formatProtocol(candidate.probe.protocol, candidate.probe.contentType),
      ),
    );
  }
  copy.append(facts);

  if (["offline", "unsupported", "blocked", "degraded"].includes(status)) {
    const reasonText = humanizeReason(candidate.probe.reason, candidate.probe.httpStatus);
    if (reasonText) {
      copy.append(createElement("p", "candidate-reason", reasonText));
    }
  }

  const actions = createElement("div", "candidate-item__actions");
  const playButton = createElement(
    "button",
    `candidate-play${hasConflict ? " is-conflict" : ""}`,
  );
  playButton.type = "button";
  playButton.dataset.playCandidate = candidate.id;
  playButton.setAttribute(
    "aria-label",
    `播放 ${channel.displayName} 的 ${candidate.sourceName} 线路${
      hasConflict ? "，身份待确认" : ""
    }`,
  );
  playButton.append(createIcon("play"));

  const busy = state.probingIds.has(candidate.id);
  const probeButton = createElement(
    "button",
    `candidate-probe${busy ? " is-busy" : ""}`,
  );
  probeButton.type = "button";
  probeButton.dataset.probeCandidate = candidate.id;
  probeButton.disabled = busy;
  probeButton.setAttribute(
    "aria-label",
    busy
      ? "正在复测"
      : `复测 ${candidate.sourceName} 线路${hasConflict ? "，身份待确认" : ""}`,
  );
  probeButton.title = busy ? "正在复测" : "复测这条线路";
  probeButton.append(createIcon("refresh"));
  actions.append(playButton, probeButton);

  item.append(copy, actions);
  return item;
}

async function probeCandidate(candidateId, { quiet = false } = {}) {
  if (!candidateId || state.probingIds.has(candidateId)) {
    return;
  }
  state.probingIds.add(candidateId);
  renderDetails();
  renderPlayerSources();
  try {
    const result = await apiFetch("/api/probe", {
      method: "POST",
      body: { candidateId, wait: true },
      timeout: 120000,
    });
    await fetchCatalog({ silent: true });
    if (!result.started) throw new Error("正在检测其他线路，请稍后复测");
    if (result.completed?.error) throw new Error(result.completed.error);
    if (!quiet) {
      const probe = getCandidateById(candidateId)?.candidate?.probe;
      const resultStatus = probe?.status || "unknown";
      const meta = statusMeta(resultStatus);
      showToast(
        `复测完成 · ${meta.label}`,
        humanizeReason(probe?.reason, probe?.httpStatus) ||
          `响应 ${formatLatency(probe?.ttfbMs)}，结果已更新`,
        resultStatus === "verified" ? "success" : "warn",
      );
    }
  } catch (error) {
    if (!quiet) {
      showToast("复测失败", error.message || "Hub 无法完成探测", "error");
    } else throw error;
  } finally {
    state.probingIds.delete(candidateId);
    renderDetails();
    renderPlayerSources();
  }
}

async function probeChannel(channel) {
  if (!channel || state.probingChannels.has(channel.id)) {
    return;
  }
  state.probingChannels.add(channel.id);
  renderDetails();
  try {
    for (const candidate of channel.candidates) {
      if (state.probingChannels.has(channel.id) === false) {
        break;
      }
      await probeCandidate(candidate.id, { quiet: true });
      if (state.selectedChannelId !== channel.id) {
        return;
      }
    }
    showToast("频道复测完成", `${channel.displayName} 的候选线路已重新验证`, "success");
  } catch (error) {
    showToast("频道复测失败", error.message || "部分线路未完成探测", "error");
  } finally {
    state.probingChannels.delete(channel.id);
    renderDetails();
  }
}

function openSidebar() {
  state.sidebarOpen = true;
  elements.sidebar.classList.add("is-open");
  elements.mobileFilterButton.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  state.sidebarOpen = false;
  elements.sidebar.classList.remove("is-open");
  elements.mobileFilterButton.setAttribute("aria-expanded", "false");
}

function closeAllPanels() {
  closeSidebar();
  closeDetailsSheet();
}



function buildSourceRow(source) {
  const row = createElement("div", "source-row");
  row.dataset.sourceId = String(source.id || "");
  const drag = createElement("span", "source-row__drag");
  drag.setAttribute("aria-hidden", "true");
  drag.append(createIcon("tv"));

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.value = source.name || "";
  nameInput.placeholder = "来源名称";
  nameInput.setAttribute("aria-label", "来源名称");
  nameInput.dataset.sourceName = "";

  const urlInput = document.createElement("input");
  urlInput.type = "url";
  urlInput.value = source.url || "";
  urlInput.placeholder = "https://example.invalid/playlist.m3u";
  urlInput.spellcheck = false;
  urlInput.autocomplete = "off";
  urlInput.setAttribute("aria-label", "播放列表 URL");
  urlInput.dataset.sourceUrl = "";

  const toggleLabel = createElement("label", "toggle");
  toggleLabel.title = "启用或停用来源";
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.checked = source.enabled !== false;
  toggle.setAttribute("aria-label", "启用来源");
  const toggleTrack = document.createElement("span");
  toggleLabel.append(toggle, toggleTrack);

  const deleteButton = createElement("button", "source-delete");
  deleteButton.type = "button";
  deleteButton.dataset.removeSource = "";
  deleteButton.setAttribute("aria-label", "移除来源");
  deleteButton.title = "移除来源";
  deleteButton.append(createIcon("trash"));

  row.append(drag, nameInput, urlInput, toggleLabel, deleteButton);
  return row;
}

function appendSourceRow(source = { name: "", url: "", enabled: true }) {
  const row = buildSourceRow(source);
  elements.sourceEditor.append(row);
  if (!source.url) {
    row.querySelector("[data-source-url]")?.focus();
  }
}

function renderAdminTokenHint() {
  const adminToken = getAdminSessionToken();
  elements.adminTokenInput.placeholder = adminToken
    ? "已保存在当前标签页会话，可清空后保存以移除"
    : "未启用管理鉴权时留空";
  elements.adminTokenHint.textContent = adminToken
    ? "令牌已保存在 sessionStorage；不会写入磁盘，关闭标签页后自动清除。"
    : "若 Hub 启动时设置了 YUANXUAN_ADMIN_TOKEN，请在此填写；令牌只写入 sessionStorage，不保存到磁盘。";
}

function populateSettings(settings) {
  const locked = Boolean(settings?.requiresToken);
  elements.settingsSave.disabled = locked;
  elements.addSourceButton.disabled = locked;
  if (locked) {
    elements.sourceEditor.replaceChildren();
    elements.adminTokenInput.value = getAdminSessionToken();
    elements.adminTokenHint.textContent = "输入管理令牌后按确定或移出输入框，加载节目源。";
    elements.adminTokenInput.focus();
    return;
  }
  const sourceList =
    asArray(settings?.sources).length > 0
      ? asArray(settings.sources)
      : asArray(state.catalog?.sources).length > 0
        ? state.catalog.sources
        : DEFAULT_SOURCES;
  elements.sourceEditor.replaceChildren();
  for (const source of sourceList) {
    appendSourceRow(source);
  }

  const fetchSettings = settings?.fetch && typeof settings.fetch === "object" ? settings.fetch : {};
  const proxyConfigured =
    fetchSettings.proxyConfigured === true ||
    Boolean(fetchSettings.proxyUrl) ||
    Boolean(settings?.proxyConfigured) ||
    Boolean(settings?.proxyUrl);
  const proxyMasked =
    fetchSettings.proxyUrlMasked ||
    fetchSettings.proxyUrlMasked ||
    settings?.proxyMasked ||
    (proxyConfigured ? "已保存" : "");
  elements.proxyInput.value = fetchSettings.proxyUrl && !fetchSettings.proxyMasked ? "" : "";
  elements.proxyInput.placeholder = proxyConfigured
    ? `已保存：${proxyMasked}（留空保持不变）`
    : "http://127.0.0.1:7890";
  elements.clearProxyRow.classList.toggle("is-hidden", !proxyConfigured);
  elements.clearProxy.checked = false;
  elements.proxyHint.textContent = proxyConfigured
    ? "代理凭据只保存在 Hub。填写新地址可覆盖，勾选下方可清除。"
    : "留空表示不使用显式代理；也可由 Hub 启动环境中的 HTTP_PROXY 提供。";

  const adminToken = getAdminSessionToken();
  elements.adminTokenInput.value = adminToken;
  renderAdminTokenHint();

  const interval = clampNumber(
    settings?.probe?.intervalMinutes ?? settings?.probeIntervalMinutes,
    15,
    1,
    1440,
  );
  if (![...elements.intervalInput.options].some((option) => Number(option.value) === interval)) {
    const custom = document.createElement("option");
    custom.value = String(interval);
    custom.textContent = `每 ${interval} 分钟`;
    elements.intervalInput.append(custom);
  }
  elements.intervalInput.value = String(interval);

  const concurrency = clampNumber(
    settings?.probe?.concurrency ?? settings?.concurrency,
    6,
    1,
    20,
  );
  if (
    ![...elements.concurrencyInput.options].some(
      (option) => Number(option.value) === concurrency,
    )
  ) {
    const custom = document.createElement("option");
    custom.value = String(concurrency);
    custom.textContent = `${concurrency} 条并发`;
    elements.concurrencyInput.append(custom);
  }
  elements.concurrencyInput.value = String(concurrency);
  elements.settingsError.classList.add("is-hidden");
  elements.settingsError.textContent = "";
}

async function openSettings() {
  closeAllPanels();
  elements.settingsDialog.showModal();
  elements.settingsError.classList.add("is-hidden");
  try {
    const settings = await fetchSettings({ silent: false });
    populateSettings(settings);
  } catch (error) {
    populateSettings(state.settings || {});
    elements.settingsError.textContent =
      error.message || "无法读取 Hub 设置，当前显示可编辑的本地回退值。";
    elements.settingsError.classList.remove("is-hidden");
  }
}

function closeSettings() {
  if (elements.settingsDialog.open) {
    elements.settingsDialog.close();
  }
  elements.settingsSave.disabled = false;
  elements.settingsSave.querySelector(".spinner").classList.add("is-hidden");
}

function collectSettingsForm() {
  const rows = [...elements.sourceEditor.querySelectorAll(".source-row")];
  const sources = rows.map((row, index) => {
    const url = row.querySelector("[data-source-url]").value.trim();
    const name = row.querySelector("[data-source-name]").value.trim();
    const enabled = row.querySelector(".toggle input").checked;
    const existingId = row.dataset.sourceId || "";
    if (!url) {
      throw new Error(`第 ${index + 1} 个来源缺少播放列表 URL`);
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(`第 ${index + 1} 个来源 URL 格式无效`);
    }
    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      throw new Error(`第 ${index + 1} 个来源只支持 HTTP(S) URL`);
    }
    const source = {
      name: name || parsedUrl.hostname,
      url: parsedUrl.href,
      enabled,
    };
    if (existingId) {
      source.id = existingId;
    }
    return source;
  });
  if (!sources.some((source) => source.enabled)) {
    throw new Error("至少需要启用一个播放列表源");
  }
  const proxyUrl = elements.proxyInput.value.trim();
  if (proxyUrl) {
    let parsedProxy;
    try {
      parsedProxy = new URL(proxyUrl);
    } catch {
      throw new Error("代理地址格式无效");
    }
    if (!["http:", "https:", "socks:", "socks4:", "socks5:"].includes(parsedProxy.protocol)) {
      throw new Error("代理只支持 HTTP(S)、SOCKS4 或 SOCKS5 地址");
    }
  }
  const fetchPayload = {};
  if (proxyUrl) {
    fetchPayload.proxyUrl = proxyUrl;
  }
  if (elements.clearProxy.checked && !proxyUrl) {
    fetchPayload.proxyUrl = "";
    fetchPayload.clearProxy = true;
  }
  return {
    sources,
    fetch: fetchPayload,
    probe: {
      intervalMinutes: clampNumber(elements.intervalInput.value, 15, 1, 1440),
      concurrency: clampNumber(elements.concurrencyInput.value, 6, 1, 20),
    },
  };
}

async function saveSettings(event) {
  event.preventDefault();
  elements.settingsError.classList.add("is-hidden");
  elements.settingsError.textContent = "";
  let payload;
  try {
    payload = collectSettingsForm();
  } catch (error) {
    elements.settingsError.textContent = error.message;
    elements.settingsError.classList.remove("is-hidden");
    return;
  }

  const spinner = elements.settingsSave.querySelector(".spinner");
  const adminToken = setAdminSessionToken(elements.adminTokenInput.value);
  spinner.classList.remove("is-hidden");
  elements.settingsSave.disabled = true;
  try {
    const result = await apiFetch("/api/settings", {
      method: "PUT",
      body: payload,
      timeout: 30000,
      adminToken,
    });
    state.settings = result?.settings || result || state.settings;
    closeSettings();
    showToast("设置已保存", "正在按新配置更新源与探测状态", "success");
    await fetchSettings().catch(() => {});
    triggerRefresh({ quiet: true });
  } catch (error) {
    elements.settingsError.textContent =
      error?.status === 401
        ? "保存失败：Hub 管理令牌无效或未填写。请填写 Hub 启动时配置的 YUANXUAN_ADMIN_TOKEN 后重试。"
        : error.message || "保存设置失败";
    elements.settingsError.classList.remove("is-hidden");
    elements.settingsSave.disabled = false;
    spinner.classList.add("is-hidden");
    if (error?.status === 401) {
      elements.adminTokenInput.focus();
      elements.adminTokenInput.select();
    }
  }
}

function openInstallDialog() {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const address = state.settings?.server?.accessUrls?.find(url => /^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url));
  elements.installUrl.textContent = local && address ? address : window.location.origin;
  elements.installDialog.showModal();
}

function closeInstallDialog() {
  if (elements.installDialog.open) {
    elements.installDialog.close();
  }
}

function showToast(title, message = "", type = "success", duration = 4200) {
  const toast = createElement(
    "div",
    `toast${type === "error" ? " toast--error" : type === "warn" ? " toast--warn" : ""}`,
  );
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  const mark = createElement(
    "span",
    "toast__mark",
    type === "error" ? "!" : type === "warn" ? "i" : type === "info" ? "i" : "✓",
  );
  const copy = createElement("span", "toast__copy");
  copy.append(createElement("strong", "", title));
  if (message) {
    copy.append(createElement("span", "", message));
  }
  const close = createElement("button", "toast__close");
  close.type = "button";
  close.setAttribute("aria-label", "关闭通知");
  close.append(createIcon("x"));
  const removeToast = () => {
    if (toast.classList.contains("is-leaving")) {
      return;
    }
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 190);
  };
  close.addEventListener("click", removeToast);
  toast.append(mark, copy, close);
  elements.toastStack.append(toast);
  while (elements.toastStack.children.length > 4) {
    elements.toastStack.firstElementChild.remove();
  }
  window.setTimeout(removeToast, Math.max(1500, duration));
}

function resolvePlayUrl(candidate) {
  const rawPath = candidate.playPath || `/relay/${encodeURIComponent(candidate.id)}`;
  const resolved = new URL(rawPath, window.location.origin);
  if (resolved.origin !== window.location.origin) {
    throw new Error("播放地址必须指向当前 Hub");
  }
  return resolved.href;
}

function isAppleMobileOrSafari() {
  const userAgent = navigator.userAgent || "";
  const isIOS =
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/i.test(userAgent) && !/Chrome|Chromium|Android/i.test(userAgent);
  return isIOS || isSafari;
}

function playbackKind(candidate) {
  const source = `${candidate.probe?.protocol || ""} ${
    candidate.probe?.contentType || ""
  }`.toLowerCase();
  if (source.includes("mpegurl") || source.includes("m3u8") || source.includes("hls")) {
    return "hls";
  }
  if (
    source.includes("mpegts") ||
    source.includes("mp2t") ||
    /\bts\b/.test(source) ||
    source.includes("flv")
  ) {
    return "mpegts";
  }
  if (source.includes("mp4") || source.includes("webm")) {
    return "native";
  }
  return "native";
}

function buildPlaybackQueue(channel, startCandidateId) {
  const start =
    channel.candidates.find((candidate) => candidate.id === startCandidateId) ||
    getBestCandidate(channel);
  if (!start) {
    return [];
  }
  const rememberedCandidateId = state.lastGoodLines[channel.id]?.candidateId;
  const backups = channel.candidates
    .filter((candidate) => candidate.id !== start.id)
    .filter((candidate) => candidatePlayRank(candidate) <= 2)
    .filter((candidate) => identityUtils.isSafeFailoverCandidate(candidate))
    .sort(
      (left, right) =>
        Number(right.id === rememberedCandidateId) - Number(left.id === rememberedCandidateId),
    );
  return [start, ...backups];
}

function openPlayer(channelId, candidateId) {
  if (!state.catalog) {
    return;
  }
  const channel = state.catalog.channels.find((item) => item.id === channelId);
  if (!channel) {
    return;
  }
  const queue = buildPlaybackQueue(channel, candidateId);
  if (!queue.length) {
    showToast("无法播放", "这个频道没有候选线路", "error");
    return;
  }

  if (state.playerOpen) {
    destroyPlayback();
  } else {
    state.historyPushed = false;
    if (!history.state?.yuauxuanPlayer) {
      history.pushState({ yuauxuanPlayer: true }, "", window.location.href);
      state.historyPushed = true;
    }
  }

  state.playerOpen = true;
  state.playerChannelId = channelId;
  state.playerCandidateId = queue[0].id;
  state.playerQueue = queue;
  state.playerIndex = 0;
  closeDetailsSheet();
  closeSidebar();
  elements.playerLayer.classList.remove("is-hidden");
  document.body.classList.add("player-open");
  elements.playerTitle.textContent = channel.displayName;
  elements.playerSwitchNote.textContent = "";
  elements.playerError.classList.add("is-hidden");
  renderPlayerSources();
  requestWakeLock();
  startPlayback(0, { autoSwitch: false });
  window.setTimeout(() => {
    if (state.playerOpen && document.activeElement === document.body) {
      elements.playerBack.focus();
    }
  }, 60);
}

function closePlayer({ fromHistory = false } = {}) {
  if (!state.playerOpen) {
    return;
  }
  if (!fromHistory && state.historyPushed && history.state?.yuauxuanPlayer) {
    history.back();
    return;
  }
  hidePlayer();
}

function hidePlayer() {
  state.playerOpen = false;
  state.playerChannelId = null;
  state.playerCandidateId = null;
  state.playerQueue = [];
  state.playerIndex = 0;
  state.historyPushed = false;
  destroyPlayback();
  elements.playerLayer.classList.add("is-hidden");
  document.body.classList.remove("player-open");
  releaseWakeLock();
  const selectedCard = state.selectedChannelId
    ? elements.channelGrid.querySelector(`[data-channel-id="${CSS.escape(state.selectedChannelId)}"]`)
    : null;
  selectedCard?.focus({ preventScroll: true });
}

function destroyPlayback() {
  state.playerToken += 1;
  window.clearTimeout(state.playerWatchdog);
  window.clearTimeout(state.waitingTimer);
  state.playerWatchdog = null;
  state.waitingTimer = null;
  state.playerStarted = false;
  state.ignoreVideoError = true;
  try {
    state.hls?.destroy();
  } catch {
    // Ignore engine cleanup failures.
  }
  state.hls = null;
  try {
    state.mpegts?.pause();
    state.mpegts?.unload();
    state.mpegts?.detachMediaElement();
    state.mpegts?.destroy();
  } catch {
    // Ignore engine cleanup failures.
  }
  state.mpegts = null;
  try {
    elements.video.pause();
    elements.video.removeAttribute("src");
    elements.video.load();
  } catch {
    // Some WebViews throw while tearing down an unloaded video.
  }
  window.setTimeout(() => {
    state.ignoreVideoError = false;
  }, 0);
}

function findPlayerChannel() {
  return (
    state.catalog?.channels.find((channel) => channel.id === state.playerChannelId) ||
    getCandidateById(state.playerCandidateId)?.channel ||
    null
  );
}

function setPlayerCandidateMeta(candidate) {
  if (!candidate) {
    return;
  }
  const hasConflict = Boolean(candidate.identityConflict);
  state.playerCandidateId = candidate.id;
  elements.playerStatusPill.replaceWith(
    Object.assign(
      hasConflict
        ? createIdentityPill("身份待确认")
        : createStatusPill(candidate.probe.status),
      { id: "playerStatusPill" },
    ),
  );
  elements.playerStatusPill = document.getElementById("playerStatusPill");
  elements.playerIdentityWarning.classList.toggle("is-hidden", !hasConflict);
  elements.playerIdentityNames.replaceChildren();
  if (hasConflict) {
    const description = identityUtils.describeIdentityConflict(candidate);
    if (description.names.length > 0) {
      elements.playerIdentityNames.append(
        document.createTextNode("同一播放地址对应的频道名称："),
      );
      appendIdentityNameChips(elements.playerIdentityNames, description.names);
    } else {
      elements.playerIdentityNames.textContent = description.summary;
    }
  }
  elements.playerSourceName.textContent = hasConflict
    ? `${candidate.sourceName} · ${candidate.rawName}`
    : candidate.sourceName;
  const metaParts = [
    formatProtocol(candidate.probe.protocol, candidate.probe.contentType),
    formatResolution(candidate.probe.resolution),
    candidate.probe.ttfbMs !== null ? `响应 ${formatLatency(candidate.probe.ttfbMs)}` : "",
    candidate.probe.checkedAt
      ? `验证于 ${formatRelativeTime(candidate.probe.checkedAt)}`
      : "尚未验证",
  ].filter(Boolean);
  elements.playerSourceMeta.textContent = metaParts.join(" · ");
}

function showPlayerLoading(title, text) {
  elements.playerLoadingTitle.textContent = title;
  elements.playerLoadingText.textContent = text;
  elements.playerLoading.style.pointerEvents = "";
  elements.playerLoading.classList.remove("is-hidden");
  elements.playerError.classList.add("is-hidden");
  elements.video.controls = true;
}

function hidePlayerLoading() {
  elements.playerLoading.classList.add("is-hidden");
}

function showPlayerError(title, text) {
  elements.playerLoading.classList.add("is-hidden");
  elements.playerErrorTitle.textContent = title;
  elements.playerErrorText.textContent = text;
  elements.playerError.classList.remove("is-hidden");
}

function startPlayback(index, { autoSwitch = false } = {}) {
  const channel = findPlayerChannel();
  const candidate = state.playerQueue[index];
  if (!channel || !candidate) {
    showPlayerError("没有可尝试的线路", "请返回频道详情，复测候选源后再试。");
    return;
  }

  destroyPlayback();
  const token = ++state.playerToken;
  state.playerIndex = index;
  state.playerStarted = false;
  setPlayerCandidateMeta(candidate);
  elements.playerSwitchNote.textContent = autoSwitch
    ? `上一条线路失败，已自动切换到 ${candidate.sourceName}`
    : "";
  showPlayerLoading(
    autoSwitch ? "正在切换备用线路…" : "正在连接线路…",
    `${candidate.sourceName} · 先验证清单，再启动视频解码。`,
  );
  renderPlayerSources();

  const kind = playbackKind(candidate);
  let playUrl;
  try {
    playUrl = resolvePlayUrl(candidate);
  } catch (error) {
    handlePlaybackFailure(token, error.message);
    return;
  }

  state.playerWatchdog = window.setTimeout(() => {
    if (token === state.playerToken && !state.playerStarted) {
      handlePlaybackFailure(token, "9 秒内未开始播放");
    }
  }, 9000);

  try {
    if (kind === "hls") {
      setupHlsPlayback(playUrl, token, candidate);
    } else if (kind === "mpegts") {
      setupMpegtsPlayback(playUrl, token, candidate);
    } else {
      setupNativePlayback(playUrl, token);
    }
  } catch (error) {
    handlePlaybackFailure(token, error.message || "播放器初始化失败");
  }
}

function attemptVideoPlay(token) {
  if (token !== state.playerToken) {
    return;
  }
  const promise = elements.video.play();
  if (promise && typeof promise.catch === "function") {
    promise.catch((error) => {
      if (token !== state.playerToken) {
        return;
      }
      if (error?.name === "NotAllowedError") {
        showPlayerLoading("准备好播放", "请按遥控器确认键，或点击画面开始播放。");
        elements.playerLoading.style.pointerEvents = "none";
        elements.video.focus();
      } else if (!state.playerStarted) {
        handlePlaybackFailure(token, error?.message || "浏览器拒绝开始播放");
      }
    });
  }
}

function setupHlsPlayback(playUrl, token, candidate) {
  const Apple = isAppleMobileOrSafari();
  const nativeHls = elements.video.canPlayType("application/vnd.apple.mpegurl");
  if (Apple && nativeHls) {
    setupNativePlayback(playUrl, token);
    return;
  }
  if (window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 30,
      maxBufferLength: 24,
      manifestLoadingTimeOut: 10000,
      levelLoadingTimeOut: 10000,
      fragLoadingTimeOut: 14000,
      manifestLoadingMaxRetry: 1,
      manifestLoadingRetryDelay: 500,
      levelLoadingMaxRetry: 1,
      levelLoadingRetryDelay: 500,
      fragLoadingMaxRetry: 1,
      fragLoadingRetryDelay: 500,
    });
    state.hls = hls;
    let retries = 0;
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (token === state.playerToken) {
        attemptVideoPlay(token);
      }
    });
    hls.on(window.Hls.Events.ERROR, (_event, data) => {
      if (token !== state.playerToken || !data?.fatal) {
        return;
      }
      if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && retries < 1) {
        retries += 1;
        hls.recoverMediaError();
        return;
      }
      handlePlaybackFailure(token, data.details || "HLS 媒体加载失败");
    });
    hls.loadSource(playUrl);
    hls.attachMedia(elements.video);
    return;
  }
  if (nativeHls) {
    setupNativePlayback(playUrl, token);
    return;
  }
  throw new Error(candidate.probe.status === "verified" ? "当前浏览器不支持 HLS 解码" : "当前设备不支持 HLS");
}

function setupMpegtsPlayback(playUrl, token, candidate) {
  if (window.mpegts && window.mpegts.isSupported()) {
    const sourceType = String(candidate.probe.protocol || "").toLowerCase().includes("flv")
      ? "flv"
      : "mpegts";
    const player = window.mpegts.createPlayer(
      {
        type: sourceType,
        url: playUrl,
        isLive: true,
        cors: false,
      },
      {
        enableWorker: true,
        enableStashBuffer: false,
        stashInitialSize: 128,
        liveBufferLatencyChasing: true,
        liveBufferLatencyMaxLatency: 5,
        liveBufferLatencyMinRemain: 1,
      },
    );
    state.mpegts = player;
    player.on(window.mpegts.Events.ERROR, (type, detail, info) => {
      if (token === state.playerToken) {
        handlePlaybackFailure(
          token,
          `${detail || type || "MPEG-TS 加载失败"}${info?.msg ? ` · ${info.msg}` : ""}`,
        );
      }
    });
    player.attachMediaElement(elements.video);
    player.load();
    attemptVideoPlay(token);
    return;
  }
  if (isAppleMobileOrSafari()) {
    setupNativePlayback(playUrl, token);
    return;
  }
  throw new Error("当前浏览器不支持 MPEG-TS 播放");
}

function setupNativePlayback(playUrl, token) {
  elements.video.src = playUrl;
  elements.video.load();
  const onCanPlay = () => {
    if (token === state.playerToken) {
      elements.video.removeEventListener("canplay", onCanPlay);
      attemptVideoPlay(token);
    }
  };
  elements.video.addEventListener("canplay", onCanPlay, { once: true });
}

function handlePlaybackFailure(token, reason) {
  if (token !== state.playerToken || !state.playerOpen) {
    return;
  }
  const failedCandidate = state.playerQueue[state.playerIndex];
  const nextIndex = state.playerIndex + 1;
  const nextCandidate = state.playerQueue[nextIndex];
  if (nextCandidate) {
    elements.playerSwitchNote.textContent = `${failedCandidate?.sourceName || "当前线路"} 无法起播，正在切换备用源…`;
    startPlayback(nextIndex, { autoSwitch: true });
    return;
  }
  destroyPlayback();
  showPlayerError(
    "已尝试全部可用候选线路",
    reason
      ? `失败原因：${humanizeReason(reason)}。可复测当前源，或返回后重新同步。`
      : "这些线路都未能启动播放，请重新探测或稍后再试。",
  );
}

function handleVideoPlaying() {
  if (!state.playerOpen) {
    return;
  }
  state.playerStarted = true;
  window.clearTimeout(state.playerWatchdog);
  window.clearTimeout(state.waitingTimer);
  state.playerWatchdog = null;
  hidePlayerLoading();
  elements.playerError.classList.add("is-hidden");
  elements.playerSwitchNote.textContent =
    state.playerIndex > 0
      ? `已自动切换到 ${state.playerQueue[state.playerIndex]?.sourceName || "备用线路"}`
      : "";
  const candidate = state.playerQueue[state.playerIndex];
  if (candidate) {
    rememberPlayback(state.playerChannelId, candidate.id);
  }
  if (candidate && "mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: findPlayerChannel()?.displayName || elements.playerTitle.textContent,
      artist: candidate.sourceName,
      album: "HanTV 韩视",
    });
  }
}

function handleVideoError() {
  if (state.ignoreVideoError || !state.playerOpen || state.playerToken === 0) {
    return;
  }
  const error = elements.video.error;
  const detail = error?.message || (error?.code ? `媒体错误 ${error.code}` : "视频解码失败");
  handlePlaybackFailure(state.playerToken, detail);
}

function handleVideoWaiting() {
  if (!state.playerOpen || !state.playerStarted) {
    return;
  }
  elements.playerSwitchNote.textContent = "正在缓冲，等待画面恢复…";
  window.clearTimeout(state.waitingTimer);
  const token = state.playerToken;
  state.waitingTimer = window.setTimeout(() => {
    if (token === state.playerToken && elements.video.readyState < 3) {
      handlePlaybackFailure(token, "播放中持续缓冲");
    }
  }, 10000);
}

function renderPlayerSources() {
  if (!elements.playerSources || !state.playerOpen) {
    return;
  }
  const channel = findPlayerChannel();
  elements.playerSources.replaceChildren();
  if (!channel) {
    return;
  }
  const sorted = channel.candidates;
  for (const candidate of sorted) {
    const hasConflict = Boolean(candidate.identityConflict);
    const button = createElement(
      "button",
      `player-source${candidate.id === state.playerCandidateId ? " is-active" : ""}${
        hasConflict ? " is-conflict" : ""
      }`,
    );
    button.type = "button";
    button.dataset.playerCandidate = candidate.id;
    button.setAttribute(
      "aria-label",
      `切换到 ${candidate.sourceName}，${
        hasConflict ? "身份待确认，同名 URL 多身份，" : ""
      }${statusMeta(candidate.probe.status).label}`,
    );
    const dot = createElement(
      "span",
      `player-source__dot is-${candidate.probe.status}`,
    );
    const copy = createElement("span", "player-source__copy");
    copy.append(
      createElement("strong", "", candidate.sourceName),
      createElement(
        "small",
        "",
        `${hasConflict ? "身份待确认 · " : ""}${
          statusMeta(candidate.probe.status).label
        } · ${formatLatency(
          candidate.probe.ttfbMs,
        )} · ${formatResolution(candidate.probe.resolution)}`,
      ),
    );
    button.append(dot, copy);
    elements.playerSources.append(button);
  }
}

function switchPlayerCandidate(candidateId) {
  const channel = findPlayerChannel();
  if (!channel || !state.playerOpen) {
    return;
  }
  const queue = buildPlaybackQueue(channel, candidateId);
  if (!queue.length) {
    return;
  }
  state.playerQueue = queue;
  state.playerIndex = 0;
  startPlayback(0, { autoSwitch: false });
}

async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener(
        "release",
        () => {
          state.wakeLock = null;
        },
        { once: true },
      );
    }
  } catch {
    // Wake Lock is a best-effort enhancement.
  }
}

async function releaseWakeLock() {
  try {
    await state.wakeLock?.release();
  } catch {
    // Ignore release failures.
  }
  state.wakeLock = null;
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
    return;
  }
  if (elements.video.requestFullscreen) {
    elements.video.requestFullscreen().catch(() => {});
    return;
  }
  if (typeof elements.video.webkitEnterFullscreen === "function") {
    elements.video.webkitEnterFullscreen();
  }
}

function spatialDirectionForKey(key) {
  const map = {
    ArrowLeft: "left",
    ArrowRight: "right",
    ArrowUp: "up",
    ArrowDown: "down",
  };
  return map[key] || "";
}

function getFocusableElements(root) {
  const selector =
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';
  return [...root.querySelectorAll(selector)].filter((element) => {
    if (element.closest(".is-hidden") || element.getAttribute("aria-hidden") === "true") {
      return false;
    }
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  });
}

function moveSpatialFocus(direction) {
  let root = document;
  if (elements.settingsDialog.open) {
    root = elements.settingsDialog;
  } else if (elements.installDialog.open) {
    root = elements.installDialog;
  } else if (state.playerOpen) {
    root = elements.playerLayer;
  } else if (state.sidebarOpen && window.matchMedia("(max-width: 1020px)").matches) {
    root = elements.sidebar;
  }
  if (root === document && elements.detailsPanel.classList.contains("is-open")) root = elements.detailsPanel;
  const focusable = getFocusableElements(root);
  if (!focusable.length) {
    return false;
  }
  let current = document.activeElement;
  if (!focusable.includes(current)) {
    focusable[0].focus({ preventScroll: true });
    focusable[0].scrollIntoView({ block: "nearest", inline: "nearest" });
    return true;
  }
  const currentRect = current.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;
  let best = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of focusable) {
    if (candidate === current) {
      continue;
    }
    const rect = candidate.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const dx = x - currentX;
    const dy = y - currentY;
    let primary = 0;
    let orthogonal = 0;
    let overlap = 0;
    let overlapThreshold = 0;

    if (direction === "right") {
      if (dx <= 8) {
        continue;
      }
      overlapThreshold = Math.min(currentRect.height, rect.height) * 0.45;
      primary = Math.max(0, rect.left - currentRect.right);
      orthogonal = Math.abs(dy);
      overlap = Math.max(0, Math.min(rect.bottom, currentRect.bottom) - Math.max(rect.top, currentRect.top));
      if (overlap > 0) {
        primary = Math.max(1, dx - currentRect.width / 2);
      }
    } else if (direction === "left") {
      if (dx >= -8) {
        continue;
      }
      overlapThreshold = Math.min(currentRect.height, rect.height) * 0.45;
      primary = Math.max(0, currentRect.left - rect.right);
      orthogonal = Math.abs(dy);
      overlap = Math.max(0, Math.min(rect.bottom, currentRect.bottom) - Math.max(rect.top, currentRect.top));
      if (overlap > 0) {
        primary = Math.max(1, -dx - currentRect.width / 2);
      }
    } else if (direction === "down") {
      if (dy <= 8) {
        continue;
      }
      overlapThreshold = Math.min(currentRect.width, rect.width) * 0.45;
      primary = Math.max(0, rect.top - currentRect.bottom);
      orthogonal = Math.abs(dx);
      overlap = Math.max(0, Math.min(rect.right, currentRect.right) - Math.max(rect.left, currentRect.left));
      if (overlap > 0) {
        primary = Math.max(1, dy - currentRect.height / 2);
      }
    } else if (direction === "up") {
      if (dy >= -8) {
        continue;
      }
      overlapThreshold = Math.min(currentRect.width, rect.width) * 0.45;
      primary = Math.max(0, currentRect.top - rect.bottom);
      orthogonal = Math.abs(dx);
      overlap = Math.max(0, Math.min(rect.right, currentRect.right) - Math.max(rect.left, currentRect.left));
      if (overlap > 0) {
        primary = Math.max(1, -dy - currentRect.height / 2);
      }
    }

    const fallsBackToDifferentBand = overlap < overlapThreshold ? 1 : 0;
    const score =
      fallsBackToDifferentBand * 1000000 +
      primary +
      orthogonal * 1.9 -
      Math.min(overlap, 120) * 0.8;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  if (!best) {
    return false;
  }
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: "nearest", inline: "nearest" });
  return true;
}

function handleKeydown(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  if (state.playerOpen && !elements.settingsDialog.open && !elements.installDialog.open) {
    const target = event.target;
    const editing =
      target instanceof HTMLElement &&
      (target.matches("input, textarea, select, [contenteditable='true']") ||
        target instanceof HTMLButtonElement);
    if (event.key === " " && !editing) {
      event.preventDefault();
      if (elements.video.paused) {
        elements.video.play().catch(() => {});
      } else {
        elements.video.pause();
      }
      return;
    }
    if (!editing && event.key.toLowerCase() === "m") {
      event.preventDefault();
      elements.video.muted = !elements.video.muted;
      return;
    }
    if (!editing && event.key.toLowerCase() === "f") {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
  }
  if (event.key === "Escape") {
    if (elements.settingsDialog.open) {
      event.preventDefault();
      closeSettings();
      return;
    }
    if (elements.installDialog.open) {
      event.preventDefault();
      closeInstallDialog();
      return;
    }
    if (state.playerOpen) {
      event.preventDefault();
      closePlayer();
      return;
    }
    if (state.sidebarOpen) {
      closeSidebar();
      return;
    }
    if (elements.detailsPanel.classList.contains("is-open")) {
      closeDetailsSheet();
      return;
    }
    if (document.activeElement === elements.channelSearch) {
      elements.channelSearch.blur();
    }
    return;
  }

  const direction = spatialDirectionForKey(event.key);
  if (!direction) {
    return;
  }
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.matches("input, textarea, select, [contenteditable='true']") ||
      target === elements.video)
  ) {
    return;
  }
  const moved = moveSpatialFocus(direction);
  if (moved) {
    event.preventDefault();
  }
}

function bindEvents() {
  elements.kindNav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-kind]");
    if (!button) {
      return;
    }
    state.kind = button.dataset.kind;
    state.selectedChannelId = null;
    renderAll();
    window.scrollTo(0, 0);
    closeSidebar();
  });
  elements.filterNav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (!button) {
      return;
    }
    state.filter = button.dataset.filter;
    state.selectedChannelId = null;
    renderAll();
    window.scrollTo(0, 0);
    closeSidebar();
  });
  elements.mobileFilterButton.addEventListener("click", () => {
    if (state.sidebarOpen) {
      closeSidebar();
    } else {
      openSidebar();
    }
  });
  elements.mainPanel.addEventListener("click", () => {
    if (state.sidebarOpen) {
      closeSidebar();
    }
  });

  let searchTimer = null;
  elements.channelSearch.addEventListener("input", () => {
    const value = elements.channelSearch.value;
    elements.searchClear.classList.toggle("is-hidden", !value);
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.query = value;
      state.selectedChannelId = null;
      renderAll();
      window.scrollTo(0, 0);
    }, 70);
  });
  elements.searchClear.addEventListener("click", () => {
    elements.channelSearch.value = "";
    elements.searchClear.classList.add("is-hidden");
    state.query = "";
    renderChannels();
    elements.channelSearch.focus();
  });

  elements.channelGrid.addEventListener("keydown", event => {
    const card = event.target.closest("[data-channel-id]");
    if (!card) return;
    if (event.key === "ArrowRight" && window.innerWidth > 1260) {
      event.preventDefault();
      selectChannel(card.dataset.channelId);
      elements.detailPlayBest.focus();
    }
  });
  elements.channelGrid.addEventListener("click", (event) => {
    const card = event.target.closest("[data-channel-id]");
    if (card) {
      selectChannel(card.dataset.channelId);
      elements.detailPlayBest.focus({ preventScroll: true });
    }
  });
  elements.detailBackdrop.addEventListener("click", closeDetailsSheet);
  elements.detailCloseButton.addEventListener("click", closeDetailsSheet);
  elements.detailFavoriteButton.addEventListener("click", () => {
    const channel = getSelectedChannel();
    if (channel) {
      toggleFavorite(channel.id);
    }
  });
  elements.detailPlayBest.addEventListener("click", () => {
    const channel = getSelectedChannel();
    const candidateId = elements.detailPlayBest.dataset.candidateId;
    if (channel && candidateId) {
      openPlayer(channel.id, candidateId);
    }
  });
  elements.detailProbeAll.addEventListener("click", () => {
    const channel = getSelectedChannel();
    if (channel) {
      probeChannel(channel);
    }
  });
  elements.candidateList.addEventListener("click", (event) => {
    const playButton = event.target.closest("[data-play-candidate]");
    if (playButton) {
      const channel = getSelectedChannel();
      if (channel) {
        openPlayer(channel.id, playButton.dataset.playCandidate);
      }
      return;
    }
    const probeButton = event.target.closest("[data-probe-candidate]");
    if (probeButton) {
      probeCandidate(probeButton.dataset.probeCandidate);
    }
  });

  elements.refreshButton.addEventListener("click", () => triggerRefresh());
  elements.emptyRefreshButton.addEventListener("click", () => triggerRefresh());
  elements.staleRefreshButton.addEventListener("click", () => triggerRefresh());
  elements.settingsButton.addEventListener("click", openSettings);
  elements.emptySettingsButton.addEventListener("click", openSettings);
  elements.installButton.addEventListener("click", openInstallDialog);

  elements.settingsClose.addEventListener("click", closeSettings);
  elements.settingsCancel.addEventListener("click", closeSettings);
  elements.settingsForm.addEventListener("submit", saveSettings);
  elements.adminTokenInput.addEventListener("change", async () => {
    if (!state.settings?.requiresToken) return;
    try {
      const settings = await fetchSettings({ silent: false });
      populateSettings(settings);
      if (settings.requiresToken) elements.adminTokenHint.textContent = "管理令牌无效，请重新输入";
    } catch {
      elements.adminTokenHint.textContent = "暂时无法连接，请重试";
    }
  });
  elements.adminTokenInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && state.settings?.requiresToken) {
      event.preventDefault();
      elements.adminTokenInput.blur();
    }
  });
  elements.adminTokenInput.addEventListener("input", () => {
    setAdminSessionToken(elements.adminTokenInput.value);
    renderAdminTokenHint();
  });
  elements.addSourceButton.addEventListener("click", () => appendSourceRow());
  elements.sourceEditor.addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-remove-source]");
    if (!removeButton) {
      return;
    }
    const row = removeButton.closest(".source-row");
    const rows = elements.sourceEditor.querySelectorAll(".source-row");
    if (rows.length <= 1) {
      row.querySelector("[data-source-url]")?.focus();
      showToast("至少保留一个来源", "可以停用来源，但不要全部删除", "warn", 3000);
      return;
    }
    const nextFocus = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    nextFocus?.querySelector("input")?.focus();
  });
  elements.settingsDialog.addEventListener("click", (event) => {
    if (event.target === elements.settingsDialog) {
      closeSettings();
    }
  });
  elements.installClose.addEventListener("click", closeInstallDialog);
  elements.installDone.addEventListener("click", closeInstallDialog);
  elements.installDialog.addEventListener("click", (event) => {
    if (event.target === elements.installDialog) {
      closeInstallDialog();
    }
  });

  elements.playerBack.addEventListener("click", () => closePlayer());
  elements.playerFullscreen.addEventListener("click", toggleFullscreen);
  elements.playerRetry.addEventListener("click", () => {
    const index = state.playerIndex;
    if (state.playerQueue[index]) {
      startPlayback(index, { autoSwitch: false });
    }
  });
  elements.playerProbeButton.addEventListener("click", async () => {
    if (state.playerCandidateId) {
      await probeCandidate(state.playerCandidateId);
      const found = getCandidateById(state.playerCandidateId);
      if (found && state.playerOpen) {
        setPlayerCandidateMeta(found.candidate);
        renderPlayerSources();
      }
    }
  });
  elements.playerSources.addEventListener("click", (event) => {
    const button = event.target.closest("[data-player-candidate]");
    if (button) {
      switchPlayerCandidate(button.dataset.playerCandidate);
    }
  });

  elements.video.addEventListener("playing", handleVideoPlaying);
  elements.video.addEventListener("waiting", handleVideoWaiting);
  elements.video.addEventListener("stalled", handleVideoWaiting);
  elements.video.addEventListener("error", handleVideoError);
  elements.video.addEventListener("timeupdate", () => {
    if (state.playerStarted && elements.video.readyState >= 3) {
      window.clearTimeout(state.waitingTimer);
      state.waitingTimer = null;
      elements.playerSwitchNote.textContent =
        state.playerIndex > 0
          ? `已自动切换到 ${state.playerQueue[state.playerIndex]?.sourceName || "备用线路"}`
          : "";
    }
  });

  window.addEventListener("keydown", handleKeydown, true);
  window.addEventListener("popstate", () => {
    if (state.playerOpen) {
      hidePlayer();
      return;
    }
    if (state.sidebarOpen) {
      closeSidebar();
    }
    if (elements.detailsPanel.classList.contains("is-open")) {
      closeDetailsSheet();
    }
  });
  window.addEventListener("online", () => {
    state.serverOnline = true;
    updateConnection();
    fetchCatalog({ silent: true }).catch(() => {});
  });
  window.addEventListener("offline", () => {
    state.serverOnline = false;
    updateConnection();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !state.playerOpen) {
      fetchCatalog({ silent: true }).catch(() => {});
    }
  });
}

function startPolling() {
  window.clearInterval(state.pollTimer);
  state.pollTimer = window.setInterval(() => {
    if (!document.hidden && !state.playerOpen && !isRefreshing()) {
      fetchCatalog({ silent: true }).catch(() => {});
    }
  }, 30000);
  window.clearInterval(state.clockTimer);
  state.clockTimer = window.setInterval(() => {
    renderSummary();
    renderStaleState();

  }, 30000);
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const secure =
    window.location.protocol === "https:" ||
    ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
  if (!secure) {
    return;
  }
  navigator.serviceWorker.register("/sw.js").catch(() => {
    // Offline shell caching is optional; live IPTV remains network dependent.
  });
}

async function init() {
  cacheElements();
  bindEvents();
  updateConnection();
  registerServiceWorker();
  startPolling();
  connectEvents();
  showEmptyState("正在读取频道…", "先向 Hub 获取当前播放列表和最近一次探测结果。");

  await loadPreferences();
  const [catalogResult] = await Promise.allSettled([
    fetchCatalog({ silent: true }),
    fetchSettings({ silent: true }),
  ]);
  if (catalogResult.status === "rejected") {
    state.serverOnline = false;
    updateConnection();
    showEmptyState(
      "无法连接 Hub",
      "请确认 HanTV 韩视 Hub 已启动，并且当前设备与 Hub 处于同一网络。",
      { hideRefresh: false },
    );
    return;
  }

  const channelCount = state.catalog?.channels?.length || 0;
  if (!channelCount && !isRefreshing()) {
    triggerRefresh({ quiet: true });
  }
}

document.addEventListener("DOMContentLoaded", init, { once: true });
