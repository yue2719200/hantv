#!/usr/bin/env node
import {execFileSync} from "node:child_process";
import {readFile, readdir} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {pathToFileURL} from "node:url";

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".jar", ".aar", ".dat",
  ".metadb", ".zip", ".apk", ".aab", ".exe", ".dll", ".so", ".woff", ".woff2",
  ".ttf", ".otf", ".pdf",
]);
const SAFE_URL_HOSTS = [
  /(^|\.)example\.(com|org|net)$/i,
  /(^|\.)example\.invalid$/i,
  /(^|\.)test$/i,
  /^localhost$/i,
  /^127\.0\.0\.1$/,
];
const PUBLIC_CHANNEL_DATA = "public-data/channels.json";
const PUBLIC_SITE_DATA = "public-data/public-site.json";
const PATH_RULES = [
  ["private-directory", /^(?:outputs|work|data|node_modules|\.git|\.wrangler)(?:\/|$)/],
  ["android-local-seed", /^android\/app\/src\/local(?:\/|$)/],
  ["generated-channel-snapshot", /^android\/app\/src\/(?:main|public)\/assets\/(?:channels\.json|app-(?:public|local)\.html)$/],
  ["rendered-private-page", /^(?:TV-Home|TV-Private-Sync|TV|TV-Sync)\.html$/],
  ["private-config-or-key", /(?:^|\/)(?:sync-private\.json|private\.json|.*\.keystore|.*\.jks|\.env(?:\..+)?)$/],
  ["real-worker-config", /^wrangler\.jsonc$/],
];
const CONTENT_RULES = [
  ["personal-windows-path", /[A-Za-z]:[\\/]Users[\\/]/],
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ["paired-owner-runtime", /"owner"\s*:\s*\{\s*"host"\s*:\s*"https?:/],
  ["paired-link", /#pair=[a-f0-9]{24}\b/i],
  ["concrete-worker-host", /https:\/\/[a-z0-9][a-z0-9.-]*\.workers\.dev\b/i],
  ["hardcoded-secret-field", /(?:["']?(?:token|secret|pairCode|writeKey|apiKey)["']?)\s*[:=]\s*["'][a-f0-9]{24,64}["']/i],
];

function normalizeRelative(file) {
  return file.replaceAll("\\", "/").replace(/^\.\//, "");
}

function safeHost(hostname) {
  return SAFE_URL_HOSTS.some(pattern => pattern.test(hostname));
}

function lineNumber(text, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor++) {
    if (text.charCodeAt(cursor) === 10) line++;
  }
  return line;
}

function issue(file, line, rule, sample) {
  return {file, line, rule, sample: sample.trim().slice(0, 100)};
}

export function checkPublicPath(file) {
  const relative = normalizeRelative(file);
  const issues = [];
  for (const [rule, pattern] of PATH_RULES) {
    if (pattern.test(relative)) issues.push(issue(relative, 1, rule, relative));
  }
  return issues;
}

export function scanPublicContent(file, content) {
  const relative = normalizeRelative(file);
  const issues = checkPublicPath(relative);
  if (issues.length || BINARY_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
    return issues;
  }

  for (const [rule, pattern] of CONTENT_RULES) {
    if (relative === PUBLIC_SITE_DATA && rule === "concrete-worker-host") continue;
    const match = pattern.exec(content);
    if (match) {
      issues.push(issue(relative, lineNumber(content, match.index), rule, match[0]));
    }
  }

  if (/^#EXTM3U\b/m.test(content)) {
    const index = Math.max(0, content.search(/^#EXTM3U\b/m));
    issues.push(issue(relative, lineNumber(content, index), "raw-playlist-content", content.slice(index, index + 80)));
  }

  const urlPattern = /https?:\/\/[^\s"'<>`]+/gi;
  for (const match of relative === PUBLIC_CHANNEL_DATA ? [] : content.matchAll(urlPattern)) {
    const raw = match[0].replace(/[),.;،]+$/u, "");
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (safeHost(parsed.hostname)) continue;
    const pathname = parsed.pathname.toLowerCase();
    if (/\.(?:m3u8?|mpd|m2ts?|flv|mp4|m4v|mkv|webm)$/i.test(pathname)) {
      issues.push(issue(relative, lineNumber(content, match.index), "public-playlist-or-media-url", raw));
    }
  }

  if (relative !== PUBLIC_CHANNEL_DATA && path.extname(relative).toLowerCase() === ".json" &&
      /"channels"\s*:\s*\[[^]]*"urls"\s*:/s.test(content)) {
    const index = content.search(/"channels"\s*:/);
    issues.push(issue(relative, lineNumber(content, Math.max(0, index)), "embedded-channel-table", "channels[]"));
  }
  if (relative === PUBLIC_CHANNEL_DATA) issues.push(...validatePublicChannelData(relative, content));
  if (relative === PUBLIC_SITE_DATA) issues.push(...validatePublicSite(relative, content));
  return issues;
}

function privateHostname(hostname) {
  const host = hostname.toLowerCase();
  if (/^(?:localhost|.*\.local|.*\.lan|.*\.internal|.*\.home|.*\.arpa)$/.test(host)) return true;
  if (!/^[\d.]+$/.test(host)) return false;
  const [first, second] = host.split(".").map(Number);
  return first === 0 || first === 10 || first === 127 || first >= 224 ||
    first === 100 && second >= 64 && second <= 127 ||
    first === 169 && second === 254 || first === 172 && second >= 16 && second <= 31 ||
    first === 192 && [0, 168].includes(second);
}

function validatePublicChannelData(file, content) {
  const issues = [];
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    return [issue(file, 1, "public-channel-data-invalid", "invalid JSON")];
  }
  if (Object.prototype.hasOwnProperty.call(data || {}, "urlRules")) {
    issues.push(issue(file, 1, "public-channel-private-rules", "urlRules"));
  }
  if (!Array.isArray(data?.channels) || data.channels.length < 1 || data.channels.length > 2000) {
    issues.push(issue(file, 1, "public-channel-data-shape", "channels[]"));
    return issues;
  }
  for (const channel of data.channels) {
    if (!Array.isArray(channel?.urls) || channel.urls.length > 32) {
      issues.push(issue(file, 1, "public-channel-data-shape", "urls[]"));
      continue;
    }
    for (const raw of channel.urls) {
      try {
        const address = new URL(raw);
        if (!/^https?:$/.test(address.protocol) || address.username || address.password ||
            address.search || address.hash || privateHostname(address.hostname)) {
          issues.push(issue(file, 1, "public-channel-unsafe-url", raw));
        }
      } catch {
        issues.push(issue(file, 1, "public-channel-unsafe-url", String(raw)));
      }
    }
  }
  return issues;
}

function validatePublicSite(file, content) {
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    return [issue(file, 1, "public-site-invalid", "invalid JSON")];
  }
  const allowed = new Set(["url", "visibility", "data", "service"]);
  const keys = Object.keys(data || {});
  let address;
  try {
    address = new URL(data?.url);
  } catch {
    return [issue(file, 1, "public-site-invalid", "url")];
  }
  if (keys.some(key => !allowed.has(key)) || address.protocol !== "https:" ||
      !/^[a-z0-9][a-z0-9.-]*\.workers\.dev$/i.test(address.hostname) || address.pathname !== "/" ||
      data.visibility !== "public" || data.data !== "sanitized-only" || data.service !== "cloudflare-worker") {
    return [issue(file, 1, "public-site-invalid", data?.url || "site")];
  }
  return [];
}

export function scanPublicArtifact(file, content) {
  const relative = normalizeRelative(file);
  const issues = [];
  for (const [rule, pattern] of CONTENT_RULES) {
    const match = pattern.exec(content);
    if (match) {
      issues.push(issue(relative, lineNumber(content, match.index), rule, match[0]));
    }
  }
  const sourcesMatch = /const sources = ([^;\n]+);/.exec(content);
  if (sourcesMatch && sourcesMatch[1].trim() !== "/*SOURCES*/[]" && sourcesMatch[1].trim() !== "[]") {
    issues.push(issue(relative, lineNumber(content, sourcesMatch.index), "public-artifact-embedded-sources", sourcesMatch[0]));
  }
  const policyMatch = /const sourcePolicy = ([^;\n]+);/.exec(content);
  if (policyMatch && policyMatch[1].trim() !== "/*POLICY*/{}" && policyMatch[1].trim() !== "{}") {
    issues.push(issue(relative, lineNumber(content, policyMatch.index), "public-artifact-embedded-policy", policyMatch[0]));
  }
  const seedMatch = /const seed = (\{[^\n]+\});/.exec(content);
  if (seedMatch) {
    issues.push(...validatePublicChannelData(relative, seedMatch[1]));
  }
  return issues;
}

export async function auditPublicArtifacts({root, files = [
  "outputs/TV.html",
  "outputs/TV-Sync.html",
  "android/app/src/public/assets/app-public.html",
  "work/site/index.html",
]} = {}) {
  const issues = [];
  let scanned = 0;
  for (const file of files) {
    const relative = normalizeRelative(file);
    let content;
    try {
      content = await readFile(path.join(root, relative), "utf8");
    } catch {
      continue;
    }
    scanned++;
    issues.push(...scanPublicArtifact(relative, content));
  }
  return {scanned, issues};
}

export async function auditPublicFiles({root, files}) {
  const issues = [];
  let scanned = 0;
  let binarySkipped = 0;
  for (const file of files) {
    const relative = normalizeRelative(file);
    const pathIssues = checkPublicPath(relative);
    if (pathIssues.length) {
      issues.push(...pathIssues);
      continue;
    }
    if (BINARY_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
      binarySkipped++;
      continue;
    }
    const content = await readFile(path.join(root, relative), "utf8");
    scanned++;
    issues.push(...scanPublicContent(relative, content));
  }
  return {scanned, binarySkipped, issues};
}

async function walk(root, current = root, result = []) {
  for (const entry of await readdir(current, {withFileTypes:true})) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) await walk(root, absolute, result);
    else result.push(normalizeRelative(path.relative(root, absolute)));
  }
  return result;
}

function trackedFiles(root) {
  const buffer = execFileSync("git", ["ls-files", "-z"], {cwd:root});
  return buffer.toString("utf8").split("\0").filter(Boolean);
}

async function main() {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf("--root");
  const root = path.resolve(rootIndex >= 0 ? args[rootIndex + 1] : process.cwd());
  const all = args.includes("--all");
  const artifacts = args.includes("--artifacts");
  if (artifacts) {
    const result = await auditPublicArtifacts({root});
    if (!result.scanned) throw new Error("未找到可审计的公开构建产物；请先运行构建脚本");
    console.log(`Public artifact audit: ${result.scanned} files, ${result.issues.length} issues`);
    for (const item of result.issues.slice(0, 80)) {
      console.error(`${item.file}:${item.line} [${item.rule}] ${item.sample}`);
    }
    if (result.issues.length) process.exitCode = 1;
    return;
  }
  const files = all ? await walk(root) : trackedFiles(root);
  if (!files.length && !all) {
    throw new Error("没有可审计的 Git 跟踪文件；导出目录请先执行 git add");
  }
  const result = await auditPublicFiles({root, files});
  console.log(`Public audit: ${result.scanned} text files, ${result.binarySkipped} binary files, ${result.issues.length} issues`);
  for (const item of result.issues.slice(0, 80)) {
    console.error(`${item.file}:${item.line} [${item.rule}] ${item.sample}`);
  }
  if (result.issues.length > 80) console.error(`... and ${result.issues.length - 80} more`);
  if (result.issues.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
