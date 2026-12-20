import {readFile} from "node:fs/promises";
import path from "node:path";

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function validSource(source) {
  if (!source || typeof source !== "object") return false;
  if (typeof source.id !== "string" || !source.id.trim()) return false;
  if (typeof source.name !== "string" || !source.name.trim()) return false;
  try {
    const url = new URL(source.url);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export async function loadBuildSources(root = process.cwd()) {
  for (const relative of ["data/source-presets.json", "data/config.json"]) {
    const value = await readJson(path.resolve(root, relative));
    const sources = Array.isArray(value?.sources) ? value.sources.filter(validSource) : [];
    if (sources.length) return sources;
  }
  return [];
}

export async function loadSourcePolicy(root = process.cwd()) {
  const value = await readJson(path.resolve(root, "data/source-policy.json"));
  if (!value || typeof value !== "object") return {};
  const urlRules = Array.isArray(value.urlRules)
    ? value.urlRules.filter(rule => {
        if (!rule || typeof rule !== "object" || typeof rule.host !== "string") return false;
        return ["pathname", "pathnamePrefix", "pathnameSuffix"].some(key => typeof rule[key] === "string");
      }).map(rule => ({
        host: rule.host,
        ...(typeof rule.pathname === "string" ? {pathname: rule.pathname} : {}),
        ...(typeof rule.pathnamePrefix === "string" ? {pathnamePrefix: rule.pathnamePrefix} : {}),
        ...(typeof rule.pathnameSuffix === "string" ? {pathnameSuffix: rule.pathnameSuffix} : {}),
        ...(typeof rule.preferName === "string" ? {preferName: rule.preferName} : {}),
      }))
    : [];
  const sourceFilters = Array.isArray(value.sourceFilters)
    ? value.sourceFilters.filter(item => item && typeof item.source === "string" &&
        item.allowedHosts && typeof item.allowedHosts === "object" &&
        !Array.isArray(item.allowedHosts)).map(item => ({
          source: item.source,
          allowedHosts: Object.fromEntries(
            Object.entries(item.allowedHosts).filter(([name, host]) =>
              typeof name === "string" && typeof host === "string"),
          ),
        }))
    : [];
  return {
    ...(urlRules.length ? {urlRules} : {}),
    ...(sourceFilters.length ? {sourceFilters} : {}),
  };
}
