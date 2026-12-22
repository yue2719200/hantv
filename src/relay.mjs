import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { findCandidate } from "./catalog.mjs";
import { ensureDir, writeTextAtomic } from "./util.mjs";
import { fetchBuffer, readResponse, requestUrl } from "./http.mjs";
import { isHlsUrl, looksLikeHls, rewriteHlsManifest } from "./hls.mjs";

const TOKEN_VERSION = 1;
const TOKEN_IV_BYTES = 12;
const TOKEN_TAG_BYTES = 16;
const TOKEN_MAX_LENGTH = 16 * 1024;
const TOKEN_AAD_PREFIX = ["yuauxuan", "relay", "token", "v1"].join("-");

const FORWARDED_REQUEST_HEADERS = ["range", "if-range"];
const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "last-modified",
  "etag",
];

export async function loadRelaySecret(dataDir) {
  await ensureDir(dataDir);
  const secretPath = path.join(dataDir, "relay-secret.txt");
  try {
    const value = (await fs.readFile(secretPath, "utf8")).trim();
    if (value.length >= 32) {
      return value;
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
  const secret = crypto.randomBytes(32).toString("hex");
  await writeTextAtomic(secretPath, `${secret}\n`);
  try {
    await fs.chmod(secretPath, 0o600);
  } catch {
    // Windows may ignore POSIX modes; the file remains inside the private data directory.
  }
  return secret;
}

export class RelaySigner {
  constructor(secret) {
    this.secret = secret;
    this.key = crypto
      .createHash("sha256")
      .update(`${String(secret)}\0${TOKEN_AAD_PREFIX}`)
      .digest();
  }

  sign(candidateId, url, referer = "", ttlSeconds = 12 * 60 * 60) {
    const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload = Buffer.from(
      JSON.stringify({
        version: TOKEN_VERSION,
        url,
        referer,
        expires,
      }),
      "utf8",
    );
    const iv = crypto.randomBytes(TOKEN_IV_BYTES);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv, {
      authTagLength: TOKEN_TAG_BYTES,
    });
    cipher.setAAD(Buffer.from(`${TOKEN_AAD_PREFIX}\0${candidateId}`, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
    const token = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
    return `/relay/${encodeURIComponent(candidateId)}/r?t=${token}`;
  }

  verify(candidateId, searchParams) {
    const token = searchParams.get("t") || "";
    if (!token || token.length > TOKEN_MAX_LENGTH || searchParams.size !== 1) {
      return null;
    }
    try {
      const raw = Buffer.from(token, "base64url");
      if (
        raw.length <= TOKEN_IV_BYTES + TOKEN_TAG_BYTES ||
        raw.toString("base64url") !== token
      ) {
        return null;
      }
      const iv = raw.subarray(0, TOKEN_IV_BYTES);
      const tag = raw.subarray(TOKEN_IV_BYTES, TOKEN_IV_BYTES + TOKEN_TAG_BYTES);
      const ciphertext = raw.subarray(TOKEN_IV_BYTES + TOKEN_TAG_BYTES);
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, iv, {
        authTagLength: TOKEN_TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(`${TOKEN_AAD_PREFIX}\0${candidateId}`, "utf8"));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const payload = JSON.parse(plaintext.toString("utf8"));
      const { url, referer = "", expires } = payload;
      if (
        payload.version !== TOKEN_VERSION ||
        typeof url !== "string" ||
        typeof referer !== "string" ||
        !Number.isFinite(expires)
      ) {
        return null;
      }
      const now = Math.floor(Date.now() / 1000);
      if (expires < now || expires > now + 48 * 60 * 60) {
        return null;
      }
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        return null;
      }
      return { url, referer, expires };
    } catch {
      return null;
    }
  }
}

class RelayCookies {
  constructor(maxEntries = 32) {
    this.values = new Map();
    this.maxEntries = maxEntries;
  }

  absorb(setCookie) {
    const values = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
    for (const raw of values) {
      const pair = String(raw).split(";")[0];
      const separator = pair.indexOf("=");
      if (separator > 0) {
        const name = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim();
        if (!this.values.has(name) && this.values.size >= this.maxEntries) {
          this.values.delete(this.values.keys().next().value);
        }
        this.values.set(name, value);
      }
    }
  }

  header() {
    return [...this.values.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}

export class RelayManager {
  constructor({ dataDir, getConfig, getCatalog, signer }) {
    this.dataDir = dataDir;
    this.getConfig = getConfig;
    this.getCatalog = getCatalog;
    this.signer = signer;
    this.cookies = new Map();
  }

  pruneCookies(validCandidateIds) {
    const valid = validCandidateIds instanceof Set ? validCandidateIds : new Set(validCandidateIds || []);
    for (const candidateId of this.cookies.keys()) {
      if (!valid.has(candidateId)) {
        this.cookies.delete(candidateId);
      }
    }
  }

  cookieStore(candidateId) {
    if (!this.cookies.has(candidateId)) {
      this.cookies.set(candidateId, new RelayCookies());
    }
    return this.cookies.get(candidateId);
  }

  upstreamHeaders(candidate, cookieStore, req, { referer = "", manifest = false } = {}) {
    const headers = {
      ...(candidate.headers || {}),
    };
    for (const name of FORWARDED_REQUEST_HEADERS) {
      if (req.headers[name]) {
        headers[name.replace(/(^|-)([a-z])/g, (_match, prefix, letter) => `${prefix}${letter.toUpperCase()}`)] =
          req.headers[name];
      }
    }
    if (!headers.Referer && referer && !manifest) {
      headers.Referer = referer;
    }
    const cookieHeader = cookieStore.header();
    if (cookieHeader && !headers.Cookie) {
      headers.Cookie = cookieHeader;
    }
    return headers;
  }

  sendProxyHeaders(upstream, res, extra = {}) {
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      if (upstream.headers[name] !== undefined) {
        res.setHeader(name, upstream.headers[name]);
      }
    }
    for (const [name, value] of Object.entries(extra)) {
      res.setHeader(name, value);
    }
  }

  async rewriteManifestBody(buffer, baseUrl, candidateId, referer) {
    const text = buffer.toString("utf8");
    if (!text.trimStart().replace(/^\uFEFF/, "").startsWith("#EXTM3U")) {
      return null;
    }
    return rewriteHlsManifest(text, baseUrl, (url) =>
      this.signer.sign(candidateId, url, referer || baseUrl),
    );
  }

  async handleInitial(candidateId, req, res) {
    const config = this.getConfig();
    const match = findCandidate(this.getCatalog(), candidateId);
    if (!match) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "candidate_not_found" }));
      return;
    }
    const { candidate } = match;
    if (!/^https?:\/\//i.test(candidate.url || "")) {
      res.writeHead(415, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "unsupported_protocol" }));
      return;
    }
    const method = req.method === "HEAD" ? "HEAD" : "GET";
    const cookieStore = this.cookieStore(candidateId);
    const wantsManifest =
      candidate.probe?.protocol === "hls" ||
      isHlsUrl(candidate.url) ||
      /mpegurl|m3u8/i.test(candidate.probe?.contentType || "");
    const timeoutMs = Math.max(config.fetch.timeoutMs, 30000);

    try {
      const upstream = await requestUrl(candidate.url, {
        method,
        headers: this.upstreamHeaders(candidate, cookieStore, req, { manifest: true }),
        timeoutMs,
        proxyUrl: config.fetch.proxyUrl,
        allowPrivateUrls: config.security.allowPrivateUrls,
      });
      cookieStore.absorb(upstream.headers["set-cookie"]);

      if (method === "HEAD" || ![200, 206].includes(upstream.statusCode)) {
        if (method !== "HEAD") {
          upstream.response.destroy();
          res.writeHead(upstream.statusCode, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "upstream_error" }));
          return;
        }
        this.sendProxyHeaders(upstream.response, res, {
          "Content-Type":
            upstream.headers["content-type"] || "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.statusCode = upstream.statusCode;
        upstream.response.pipe(res);
        return;
      }

      const contentType = String(upstream.headers["content-type"] || "");
      if (wantsManifest || looksLikeHls("", contentType, upstream.finalUrl)) {
        const body = await readResponse(upstream.response, {
          maxBytes: 4 * 1024 * 1024,
          timeoutMs,
        });
        const rewritten = await this.rewriteManifestBody(
          body.buffer,
          upstream.finalUrl,
          candidateId,
          upstream.finalUrl,
        );
        if (rewritten === null) {
          res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "invalid_hls_manifest" }));
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(method === "HEAD" ? undefined : rewritten);
        return;
      }

      res.statusCode = upstream.statusCode;
      this.sendProxyHeaders(upstream.response, res, {
        "Cache-Control": upstream.headers["cache-control"] || "no-store",
      });
      res.once("close", () => upstream.response.destroy());
      upstream.response.once("error", () => {
        if (!res.writableEnded) {
          res.destroy();
        }
      });
      upstream.response.pipe(res);
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: "upstream_request_failed", message: "上游线路连接失败" }));
      }
    }
  }

  async handleResource(candidateId, req, res, searchParams) {
    const config = this.getConfig();
    const match = findCandidate(this.getCatalog(), candidateId);
    if (!match) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "candidate_not_found" }));
      return;
    }
    const signed = this.signer.verify(candidateId, searchParams);
    if (!signed) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "invalid_or_expired_resource_signature" }));
      return;
    }
    const method = req.method === "HEAD" ? "HEAD" : "GET";
    const cookieStore = this.cookieStore(candidateId);
    const timeoutMs = Math.max(config.fetch.timeoutMs, 30000);
    try {
      const upstream = await requestUrl(signed.url, {
        method,
        headers: this.upstreamHeaders(match.candidate, cookieStore, req, {
          referer: signed.referer,
        }),
        timeoutMs,
        proxyUrl: config.fetch.proxyUrl,
        allowPrivateUrls: config.security.allowPrivateUrls,
      });
      cookieStore.absorb(upstream.headers["set-cookie"]);
      if (method === "HEAD" || ![200, 206].includes(upstream.statusCode)) {
        if (method !== "HEAD") {
          upstream.response.destroy();
          res.writeHead(upstream.statusCode, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "upstream_error" }));
          return;
        }
        this.sendProxyHeaders(upstream.response, res, {
          "Content-Type":
            upstream.headers["content-type"] || "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.statusCode = upstream.statusCode;
        upstream.response.pipe(res);
        return;
      }

      const contentType = String(upstream.headers["content-type"] || "");
      if (looksLikeHls("", contentType, upstream.finalUrl)) {
        const body = await readResponse(upstream.response, {
          maxBytes: 4 * 1024 * 1024,
          timeoutMs,
        });
        const rewritten = await this.rewriteManifestBody(
          body.buffer,
          upstream.finalUrl,
          candidateId,
          signed.referer || upstream.finalUrl,
        );
        if (rewritten === null) {
          res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "invalid_hls_manifest" }));
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(method === "HEAD" ? undefined : rewritten);
        return;
      }

      res.statusCode = upstream.statusCode;
      this.sendProxyHeaders(upstream.response, res, {
        "Cache-Control": upstream.headers["cache-control"] || "public, max-age=15",
        "Access-Control-Allow-Origin": "*",
      });
      res.once("close", () => upstream.response.destroy());
      upstream.response.once("error", () => {
        if (!res.writableEnded) {
          res.destroy();
        }
      });
      upstream.response.pipe(res);
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: "upstream_request_failed", message: "上游线路连接失败" }));
      }
    }
  }
}
