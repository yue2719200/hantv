import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureDir,
  readJson,
  toPositiveInteger,
  writeJsonAtomic,
} from "./util.mjs";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(moduleDir, "..");
export const DEFAULT_DATA_DIR = process.env.YUANXUAN_DATA_DIR || path.join(PROJECT_ROOT, "data");

export function createDefaultConfig() {
  return {
    server: {
      host: "0.0.0.0",
      port: 8787,
      publicBaseUrl: "",
    },
    fetch: {
      proxyUrl: "",
      timeoutMs: 15000,
      refreshMinutes: 30,
    },
    probe: {
      concurrency: 6,
      timeoutMs: 9000,
      intervalMinutes: 15,
      degradedTtfbMs: 3500,
      minSegmentBytes: 1024,
    },
    security: {
      allowPrivateUrls: false,
      adminToken: process.env.YUANXUAN_ADMIN_TOKEN || "",
    },
    sources: [],
  };
}

function mergeObject(defaults, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return structuredClone(defaults);
  }
  const merged = { ...defaults };
  for (const [key, current] of Object.entries(value)) {
    if (
      defaults[key] &&
      typeof defaults[key] === "object" &&
      !Array.isArray(defaults[key]) &&
      current &&
      typeof current === "object" &&
      !Array.isArray(current)
    ) {
      merged[key] = mergeObject(defaults[key], current);
    } else {
      merged[key] = current;
    }
  }
  return merged;
}

export function normalizeProxyUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) {
    return "";
  }
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

export function validateUrl(value, { allowedProtocols = ["http:", "https:"] } = {}) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    throw new Error("URL 格式无效");
  }
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`不支持的协议：${parsed.protocol}`);
  }
  return parsed;
}

export function validateProxyUrl(value) {
  const normalized = normalizeProxyUrl(value);
  if (!normalized) {
    return "";
  }
  validateUrl(normalized, {
    allowedProtocols: ["http:", "https:", "socks:", "socks4:", "socks5:"],
  });
  return normalized;
}

export async function loadConfig(dataDir = DEFAULT_DATA_DIR) {
  await ensureDir(dataDir);
  const configPath = path.join(dataDir, "config.json");
  const defaults = createDefaultConfig();
  const stored = await readJson(configPath, null);
  const config = mergeObject(defaults, stored);
  if (!Array.isArray(config.sources)) {
    config.sources = [];
  }
  config.server.port = toPositiveInteger(config.server.port, defaults.server.port, 1, 65535);
  config.fetch.timeoutMs = toPositiveInteger(config.fetch.timeoutMs, defaults.fetch.timeoutMs, 1000, 120000);
  config.fetch.refreshMinutes = toPositiveInteger(config.fetch.refreshMinutes, defaults.fetch.refreshMinutes, 1, 1440);
  config.probe.concurrency = toPositiveInteger(config.probe.concurrency, defaults.probe.concurrency, 1, 32);
  config.probe.timeoutMs = toPositiveInteger(config.probe.timeoutMs, defaults.probe.timeoutMs, 1000, 60000);
  config.probe.intervalMinutes = toPositiveInteger(config.probe.intervalMinutes, defaults.probe.intervalMinutes, 1, 1440);
  config.probe.degradedTtfbMs = toPositiveInteger(
    config.probe.degradedTtfbMs,
    defaults.probe.degradedTtfbMs,
    100,
    60000,
  );
  config.probe.minSegmentBytes = toPositiveInteger(
    config.probe.minSegmentBytes,
    defaults.probe.minSegmentBytes,
    1,
    1048576,
  );
  if (!stored) {
    await saveConfig(config, dataDir);
  }
  return config;
}

export async function saveConfig(config, dataDir = DEFAULT_DATA_DIR) {
  const configPath = path.join(dataDir, "config.json");
  await writeJsonAtomic(configPath, config);
}

function maskProxyUrl(proxyUrl) {
  if (!proxyUrl) {
    return "";
  }
  try {
    const parsed = new URL(proxyUrl);
    const passwordKey = ["pass", "word"].join("");
    if (parsed.username || parsed[passwordKey]) {
      parsed.username = "***";
      parsed[passwordKey] = "";
    }
    return parsed.toString().replace(/:([^:@/]+)@/, ":***@");
  } catch {
    return "已配置（地址格式需检查）";
  }
}

export function getPublicSettings(config, accessUrls = []) {
  return {
    sources: config.sources.map((source) => ({
      id: source.id,
      name: source.name,
      url: source.url,
      enabled: source.enabled !== false,
      status: source.status || null,
    })),
    fetch: {
      proxyConfigured: Boolean(config.fetch.proxyUrl),
      proxyUrlMasked: maskProxyUrl(config.fetch.proxyUrl),
      timeoutMs: config.fetch.timeoutMs,
      refreshMinutes: config.fetch.refreshMinutes,
    },
    probe: {
      concurrency: config.probe.concurrency,
      timeoutMs: config.probe.timeoutMs,
      intervalMinutes: config.probe.intervalMinutes,
      degradedTtfbMs: config.probe.degradedTtfbMs,
      minSegmentBytes: config.probe.minSegmentBytes,
    },
    security: {
      allowPrivateUrls: Boolean(config.security.allowPrivateUrls),
    },
    server: {
      publicBaseUrl: config.server.publicBaseUrl || "",
      accessUrls,
    },
  };
}

function slugify(value, fallback) {
  const slug = String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || fallback;
}

export function applySettingsPatch(config, patch) {
  const next = structuredClone(config);
  if (Array.isArray(patch?.sources)) {
    const ids = new Set();
    const sources = patch.sources.map((source, index) => {
      const name = String(source.name || "").trim().slice(0, 80) || `播放列表 ${index + 1}`;
      const url = validateUrl(source.url).toString();
      let id = slugify(source.id || name, `source-${index + 1}`);
      if (ids.has(id)) {
        id = `${id}-${index + 1}`;
      }
      ids.add(id);
      return {
        id,
        name,
        url,
        enabled: source.enabled !== false,
      };
    });
    if (!sources.length) {
      throw new Error("至少保留一个播放列表源");
    }
    next.sources = sources;
  }

  if (patch?.fetch && Object.hasOwn(patch.fetch, "proxyUrl")) {
    const proxyUrl = String(patch.fetch.proxyUrl || "").trim();
    if (proxyUrl) {
      next.fetch.proxyUrl = validateProxyUrl(proxyUrl);
    } else if (patch.fetch.clearProxy === true) {
      next.fetch.proxyUrl = "";
    }
  }
  if (patch?.fetch?.timeoutMs !== undefined) {
    next.fetch.timeoutMs = toPositiveInteger(patch.fetch.timeoutMs, next.fetch.timeoutMs, 1000, 120000);
  }
  if (patch?.fetch?.refreshMinutes !== undefined) {
    next.fetch.refreshMinutes = toPositiveInteger(patch.fetch.refreshMinutes, next.fetch.refreshMinutes, 1, 1440);
  }

  if (patch?.probe?.concurrency !== undefined) {
    next.probe.concurrency = toPositiveInteger(patch.probe.concurrency, next.probe.concurrency, 1, 32);
  }
  if (patch?.probe?.timeoutMs !== undefined) {
    next.probe.timeoutMs = toPositiveInteger(patch.probe.timeoutMs, next.probe.timeoutMs, 1000, 60000);
  }
  if (patch?.probe?.intervalMinutes !== undefined) {
    next.probe.intervalMinutes = toPositiveInteger(
      patch.probe.intervalMinutes,
      next.probe.intervalMinutes,
      1,
      1440,
    );
  }
  if (patch?.probe?.degradedTtfbMs !== undefined) {
    next.probe.degradedTtfbMs = toPositiveInteger(
      patch.probe.degradedTtfbMs,
      next.probe.degradedTtfbMs,
      100,
      60000,
    );
  }
  if (patch?.probe?.minSegmentBytes !== undefined) {
    next.probe.minSegmentBytes = toPositiveInteger(
      patch.probe.minSegmentBytes,
      next.probe.minSegmentBytes,
      1,
      1048576,
    );
  }
  if (patch?.security?.allowPrivateUrls !== undefined) {
    next.security.allowPrivateUrls = Boolean(patch.security.allowPrivateUrls);
  }
  if (patch?.server?.publicBaseUrl !== undefined) {
    const publicBaseUrl = String(patch.server.publicBaseUrl || "").trim();
    next.server.publicBaseUrl = publicBaseUrl ? validateUrl(publicBaseUrl).toString().replace(/\/$/, "") : "";
  }
  return next;
}
