import crypto from "node:crypto";
import { createReadStream, promises as fs, readFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Bonjour } from "bonjour-service";
import { PROJECT_ROOT } from "./config.mjs";
import { buildM3u } from "./m3u.mjs";
import { IptvService } from "./service.mjs";
import { errorMessage, nowIso } from "./util.mjs";

const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");
const PACKAGE_VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const STATIC_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".txt", "text/plain; charset=utf-8"],
  [".map", "application/json; charset=utf-8"],
]);

function sendJson(response, statusCode, payload) {
  const body = `${JSON.stringify(payload)}\n`;
  response.writeHead(statusCode, {
    ...STATIC_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(body);
}

async function readJsonBody(request, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new Error("请求内容过大");
    }
    chunks.push(chunk);
  }
  if (!chunks.length) {
    return {};
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("JSON 格式无效");
  }
}

function safeTokenEqual(provided, expected) {
  if (!provided || !expected) return false;
  const a = crypto.createHash("sha256").update(String(provided)).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

function hasAdminAuthorization(request, config) {
  const configured = String(config.security.adminToken || "");
  if (!configured) {
    return true;
  }
  const header = String(request.headers["x-admin-token"] || "");
  const authorization = String(request.headers.authorization || "");
  const bearer = /^Bearer\s+/i.test(authorization) ? authorization.replace(/^Bearer\s+/i, "") : "";
  return safeTokenEqual(header, configured) || safeTokenEqual(bearer, configured);
}

function requireAdmin(request, response, service) {
  if (hasAdminAuthorization(request, service.getConfig())) {
    return true;
  }
  sendJson(response, 401, { error: "admin_auth_required" });
  return false;
}

function requestBaseUrl(request, config) {
  if (config.server.publicBaseUrl) {
    return config.server.publicBaseUrl.replace(/\/$/, "");
  }
  const forwardedProto = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const forwardedHost = String(request.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = forwardedHost || String(request.headers.host || `localhost:${config.server.port}`);
  if (!/^[a-zA-Z0-9.\-\[\]:]+$/.test(host)) {
    return `http://localhost:${config.server.port}`;
  }
  const protocol = ["http", "https"].includes(forwardedProto) ? forwardedProto : "http";
  return `${protocol}://${host}`;
}

async function serveStatic(request, response, pathname) {
  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let decoded;
  try {
    decoded = decodeURIComponent(relativePath);
  } catch {
    sendJson(response, 400, { error: "invalid_path" });
    return;
  }
  const resolved = path.resolve(PUBLIC_DIR, decoded);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    sendJson(response, 403, { error: "forbidden" });
    return;
  }
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch {
    sendJson(response, 404, { error: "not_found" });
    return;
  }
  if (!stat.isFile()) {
    sendJson(response, 404, { error: "not_found" });
    return;
  }
  const extension = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES.get(extension) || "application/octet-stream";
  const headers = {
    ...STATIC_HEADERS,
    "Content-Type": contentType,
    "Content-Length": stat.size,
    "Cache-Control":
      extension === ".html" || resolved.endsWith("sw.js")
        ? "no-cache"
        : "public, max-age=3600",
  };
  if (extension === ".html") {
    headers["Content-Security-Policy"] = APP_CSP;
  }
  response.writeHead(200, headers);
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  createReadStream(resolved)
    .on("error", () => response.destroy())
    .pipe(response);
}

export async function createApp({
  dataDir,
  autoRefresh = true,
  scheduler = true,
} = {}) {
  const service = await new IptvService({ dataDir, autoRefresh, scheduler }).init();
  let bonjour = null;
  let advertisedService = null;

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
      const { pathname, searchParams } = url;
      const method = request.method || "GET";

      if (method !== "GET" && method !== "HEAD" && request.headers.origin &&
          new URL(request.headers.origin).host !== request.headers.host) {
        sendJson(response, 403, { error: "origin_mismatch" });
        return;
      }
      if (method === "GET" && pathname === "/api/health") {
        sendJson(response, 200, {
          ok: true,
          name: "源选 TV Hub",
          version: PACKAGE_VERSION,
          time: nowIso(),
        });
        return;
      }
      if (method === "GET" && pathname === "/api/catalog") {
        sendJson(response, 200, service.getPublicCatalog());
        return;
      }
      if (method === "GET" && pathname === "/api/events") {
        service.subscribe(request, response);
        return;
      }
      if (method === "GET" && pathname === "/api/settings") {
        const settings = service.getSettings();
        if (!hasAdminAuthorization(request, service.getConfig())) {
          settings.sources = [];
          settings.requiresToken = true;
        }
        sendJson(response, 200, settings);
        return;
      }
      if (method === "PUT" && pathname === "/api/settings") {
        if (!requireAdmin(request, response, service)) {
          return;
        }
        const body = await readJsonBody(request);
        if (body.security) {
          sendJson(response, 400, { error: "安全设置请在主机上修改" });
          return;
        }
        const settings = await service.updateSettings(body);
        sendJson(response, 200, settings);
        return;
      }
      if (method === "POST" && pathname === "/api/actions/refresh") {
        if (!requireAdmin(request, response, service)) {
          return;
        }
        const body = await readJsonBody(request);
        const result = await service.refreshNow({
          runProbe: body.probe !== false,
          background: body.wait !== true,
        });
        sendJson(response, 202, result);
        return;
      }
      if (method === "POST" && pathname === "/api/probe") {
        if (!requireAdmin(request, response, service)) {
          return;
        }
        const body = await readJsonBody(request);
        const result = await service.probeNow({
          candidateId: body.candidateId || null,
          background: body.wait !== true,
        });
        sendJson(response, 202, result);
        return;
      }
      if (method === "GET" && pathname === "/playlist.m3u") {
        const baseUrl = requestBaseUrl(request, service.getConfig());
        const exported = buildM3u(service.getPublicCatalog().channels, {
          baseUrl,
          includeAll: searchParams.get("all") === "1",
        });
        response.writeHead(200, {
          ...STATIC_HEADERS,
          "Content-Type": "audio/x-mpegurl; charset=utf-8",
          "Content-Disposition": 'inline; filename="yuauxuan-tv.m3u"',
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        response.end(exported.content);
        return;
      }

      const relayMatch = pathname.match(/^\/relay\/([a-f0-9]{8,32})(?:\/r)?$/i);
      if (relayMatch && (method === "GET" || method === "HEAD")) {
        const candidateId = relayMatch[1];
        if (pathname.endsWith("/r")) {
          await service.relay.handleResource(candidateId, request, response, searchParams);
        } else {
          await service.relay.handleInitial(candidateId, request, response);
        }
        return;
      }

      if ((method === "GET" || method === "HEAD") && !pathname.startsWith("/api/")) {
        await serveStatic(request, response, pathname);
        return;
      }
      sendJson(response, 404, { error: "not_found" });
    } catch (error) {
      if (!response.headersSent) {
        sendJson(response, 400, { error: errorMessage(error) });
      } else if (!response.writableEnded) {
        response.end();
      }
    }
  });
  server.requestTimeout = 0;
  server.headersTimeout = 30000;
  server.keepAliveTimeout = 65000;

  return {
    server,
    service,
    async listen({ host = service.getConfig().server.host, port = service.getConfig().server.port } = {}) {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      service.getConfig().server.port = server.address().port;
      return server.address();
    },
    advertise(port) {
      if (advertisedService || process.env.YUANXUAN_DISABLE_MDNS === "1") {
        return;
      }
      try {
        bonjour = new Bonjour();
        advertisedService = bonjour.publish({
          name: `源选 TV Hub (${os.hostname()})`,
          type: "yuauxuantv",
          protocol: "tcp",
          port,
          txt: { path: "/", version: PACKAGE_VERSION },
        });
      } catch (error) {
        console.warn(`mDNS 广播未启用：${errorMessage(error)}`);
      }
    },
    async close() {
      await service.stop();
      if (advertisedService) {
        try {
          advertisedService.stop?.();
          bonjour?.unpublishAll?.((callback) => callback?.());
          bonjour?.destroy?.();
        } catch {
          // Discovery advertisement is best-effort.
        }
        advertisedService = null;
        bonjour = null;
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function main() {
  const app = await createApp();
  const address = await app.listen();
  const port = typeof address === "object" && address ? address.port : app.service.getConfig().server.port;
  app.advertise(port);
  console.log(`源选 TV Hub ${PACKAGE_VERSION}`);
  console.log(`本机访问：http://localhost:${port}`);
  for (const lanUrl of app.service.getAccessUrls()) {
    console.log(`局域网：${lanUrl}`);
  }
  console.log(`播放列表：http://localhost:${port}/playlist.m3u`);
  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

const entryPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === entryPath) {
  main().catch((error) => {
    console.error(`启动失败：${errorMessage(error)}`);
    process.exitCode = 1;
  });
}
