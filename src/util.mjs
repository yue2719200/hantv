import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export function nowIso() {
  return new Date().toISOString();
}

export function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

export function shortHash(value, length = 16) {
  return sha256(value).slice(0, length);
}

export function base64UrlEncode(value) {
  return Buffer.from(String(value), "utf8").toString("base64url");
}

export function base64UrlDecode(value) {
  return Buffer.from(String(value), "base64url").toString("utf8");
}

export function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function toPositiveInteger(value, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

export function errorMessage(error) {
  if (!error) {
    return "未知错误";
  }
  return String(error.message || error).slice(0, 500);
}

export function classifyError(error) {
  const message = errorMessage(error);
  const code = String(error?.code || "").toUpperCase();
  if (code === "ETIMEDOUT" || /timed? ?out|timeout|aborted/i.test(message)) {
    return "timeout";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "dns_error";
  }
  if (code === "ECONNREFUSED") {
    return "connection_refused";
  }
  if (code === "ECONNRESET" || /socket hang up/i.test(message)) {
    return "connection_reset";
  }
  if (/unsafe|private|loopback|forbidden host|invalid url/i.test(message)) {
    return "unsafe_target";
  }
  return "network_error";
}

export async function ensureDir(directory) {
  await fs.mkdir(directory, { recursive: true });
}

export async function readJson(filePath, fallback = null) {
  try {
    const content = await fs.readFile(filePath, "utf8");
    return JSON.parse(content);
  } catch (error) {
    if (error?.code === "ENOENT" || error instanceof SyntaxError) {
      return fallback;
    }
    throw error;
  }
}

export async function writeJsonAtomic(filePath, value) {
  await ensureDir(path.dirname(filePath));
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(tempPath, filePath);
}

export async function writeTextAtomic(filePath, value) {
  await ensureDir(path.dirname(filePath));
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, value, "utf8");
  await fs.rename(tempPath, filePath);
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}
