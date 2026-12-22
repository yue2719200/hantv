import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { performance } from "node:perf_hooks";
import { ProxyAgent } from "proxy-agent";
import { normalizeProxyUrl } from "./config.mjs";

export const DEFAULT_USER_AGENT =
  "YuanXuanTV/0.1 (+https://localhost; Android TV compatible IPTV hub)";

const MAX_AGENT_CACHE = 8;
const agentCache = new Map();

export function clearHttpAgentCache() {
  for (const agent of agentCache.values()) {
    try {
      agent.destroy?.();
    } catch {
      // Ignore cleanup errors for closing proxy agents.
    }
  }
  agentCache.clear();
}

function hasEnvironmentProxy() {
  return Boolean(
    process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      process.env.ALL_PROXY ||
      process.env.https_proxy ||
      process.env.http_proxy ||
      process.env.all_proxy,
  );
}

export function getHttpAgent(proxyUrl = "") {
  const normalized = normalizeProxyUrl(proxyUrl);
  const useEnvironment = !normalized && hasEnvironmentProxy();
  const key = normalized || (useEnvironment ? "__environment__" : "__direct__");
  if (key === "__direct__") {
    return undefined;
  }
  if (!agentCache.has(key)) {
    if (agentCache.size >= MAX_AGENT_CACHE) {
      const oldestKey = agentCache.keys().next().value;
      const oldest = agentCache.get(oldestKey);
      try {
        oldest?.destroy?.();
      } catch {
        // Ignore cleanup errors for evicted agents.
      }
      agentCache.delete(oldestKey);
    }
    const agent = normalized
      ? new ProxyAgent({ getProxyForUrl: () => normalized })
      : new ProxyAgent();
    agentCache.set(key, agent);
  }
  return agentCache.get(key);
}

function isPrivateIpv4(address) {
  const parts = address.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return true;
  }
  const [first, second, third] = parts;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 168) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224
  );
}

function isPrivateIpv6(address) {
  const normalized = address.toLowerCase();
  if (normalized === "::" || normalized === "::1") {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice("::ffff:".length);
    return net.isIPv4(mapped) ? isPrivateIpv4(mapped) : true;
  }
  return (
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("ff")
  );
}

export function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    return isPrivateIpv4(address);
  }
  if (net.isIPv6(address)) {
    return isPrivateIpv6(address);
  }
  return true;
}

export async function assertSafeUrl(rawUrl, { allowPrivateUrls = false } = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error(`Unsafe protocol: ${parsed.protocol}`);
  }
  if (allowPrivateUrls) {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local")
  ) {
    throw new Error("Unsafe target: local host is not allowed");
  }
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new Error("Unsafe target: private IP is not allowed");
    }
    return parsed;
  }

  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    const wrapped = new Error(`DNS lookup failed for ${hostname}`);
    wrapped.code = error?.code || "ENOTFOUND";
    throw wrapped;
  }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("Unsafe target: hostname resolves to a private address");
  }
  return parsed;
}

function singleRequest(url, options) {
  const {
    method = "GET",
    headers = {},
    timeoutMs = 15000,
    proxyUrl = "",
    body = null,
    signal,
  } = options;
  const transport = url.protocol === "https:" ? https : http;
  const agent = getHttpAgent(proxyUrl);

  return new Promise((resolve, reject) => {
    let connectTimer;
    let request;
    try {
      request = transport.request(
        url,
        {
          method,
          headers: {
            "User-Agent": DEFAULT_USER_AGENT,
            Accept: "*/*",
            "Accept-Language": "ko,en;q=0.8,zh-CN;q=0.6",
            "Accept-Encoding": "identity",
            ...headers,
          },
          agent,
        },
        (response) => {
          clearTimeout(connectTimer);
          resolve({ response, request });
        },
      );
    } catch (error) {
      reject(error);
      return;
    }

    const abort = () => {
      const error = new Error("Request aborted");
      error.code = "ABORT_ERR";
      request.destroy(error);
    };
    if (signal) {
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
      request.once("close", () => signal.removeEventListener("abort", abort));
    }

    connectTimer = setTimeout(() => {
      const error = new Error(`Connection timeout after ${timeoutMs}ms`);
      error.code = "ETIMEDOUT";
      request.destroy(error);
    }, timeoutMs);
    request.setTimeout(timeoutMs, () => {
      const error = new Error(`Socket timeout after ${timeoutMs}ms`);
      error.code = "ETIMEDOUT";
      request.destroy(error);
    });
    request.once("error", (error) => {
      clearTimeout(connectTimer);
      reject(error);
    });
    if (body !== null && body !== undefined) {
      request.write(body);
    }
    request.end();
  });
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function requestUrl(
  rawUrl,
  {
    method = "GET",
    headers = {},
    timeoutMs = 15000,
    maxRedirects = 5,
    proxyUrl = "",
    allowPrivateUrls = false,
    signal,
    body = null,
  } = {},
) {
  let currentUrl = await assertSafeUrl(rawUrl, { allowPrivateUrls });
  let currentMethod = method.toUpperCase();
  let currentBody = body;

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    const startedAt = performance.now();
    const { response, request } = await singleRequest(currentUrl, {
      method: currentMethod,
      headers,
      timeoutMs,
      proxyUrl,
      signal,
      body: currentBody,
    });
    const ttfbMs = Math.max(0, Math.round(performance.now() - startedAt));
    const statusCode = response.statusCode || 0;
    const location = response.headers.location;

    if (REDIRECT_STATUSES.has(statusCode) && location) {
      response.resume();
      request.destroy();
      if (redirectCount === maxRedirects) {
        throw new Error(`Too many redirects (${maxRedirects})`);
      }
      currentUrl = await assertSafeUrl(new URL(location, currentUrl).toString(), { allowPrivateUrls });
      if (statusCode === 303 || ((statusCode === 301 || statusCode === 302) && currentMethod === "POST")) {
        currentMethod = "GET";
        currentBody = null;
      }
      continue;
    }

    return {
      response,
      request,
      finalUrl: currentUrl.toString(),
      statusCode,
      headers: response.headers,
      ttfbMs,
      redirects: redirectCount,
    };
  }

  throw new Error("Redirect loop");
}

export async function readResponse(response, { maxBytes = 524288, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const timer = setTimeout(() => {
      finish(Object.assign(new Error(`Response body timeout after ${timeoutMs}ms`), { code: "ETIMEDOUT" }));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      response.removeListener("data", onData);
      response.removeListener("end", onEnd);
      response.removeListener("error", onError);
      response.removeListener("aborted", onAborted);
    };

    const finish = (error, value) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (error) {
        response.destroy();
        reject(error);
      } else {
        resolve(value);
      }
    };

    const onData = (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remaining = maxBytes - size;
      if (remaining <= 0) {
        return;
      }
      const accepted = buffer.length > remaining ? buffer.subarray(0, remaining) : buffer;
      chunks.push(accepted);
      size += accepted.length;
      if (size >= maxBytes) {
        finish(null, {
          buffer: Buffer.concat(chunks, size),
          bytesRead: size,
          truncated: true,
        });
        response.destroy();
      }
    };
    const onEnd = () => finish(null, { buffer: Buffer.concat(chunks, size), bytesRead: size, truncated: false });
    const onError = (error) => finish(error);
    const onAborted = () => {
      if (!settled) {
        finish(Object.assign(new Error("Response aborted"), { code: "ECONNRESET" }));
      }
    };

    response.on("data", onData);
    response.once("end", onEnd);
    response.once("error", onError);
    response.once("aborted", onAborted);
  });
}

export async function fetchBuffer(rawUrl, options = {}) {
  const startedAt = performance.now();
  const request = await requestUrl(rawUrl, options);
  const body = await readResponse(request.response, {
    maxBytes: options.maxBytes ?? 524288,
    timeoutMs: options.bodyTimeoutMs ?? options.timeoutMs ?? 15000,
  });
  return {
    ...request,
    buffer: body.buffer,
    bytesRead: body.bytesRead,
    truncated: body.truncated,
    totalMs: Math.round(performance.now() - startedAt),
  };
}
