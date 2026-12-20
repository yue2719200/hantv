import { shortHash } from "./util.mjs";

const COUNTRY_TOKENS = new Set(["kr", "korea", "korean", "republic of korea", "south korea"]);
const QUALITY_TOKENS = new Set([
  "4k",
  "uhd",
  "fhd",
  "hd",
  "sd",
  "1080",
  "1080p",
  "720",
  "720p",
  "480",
  "480p",
  "h264",
  "h265",
  "hevc",
  "aac",
  "hls",
  "m3u8",
  "live",
  "backup",
  "backup1",
  "backup2",
  "alt",
  "alternative",
  "mirror",
  "stream",
  "高清",
  "超清",
  "标清",
  "流畅",
  "直播",
  "备用",
  "备源",
  "平替",
  "线路1",
  "线路2",
  "线路3",
]);

const KNOWN_ALIASES = new Map([
  ["jtbcgolfspot", "jtbcgolfandsports"],
  ["obs", "obsgyeongin"],
  ["ktv", "korea"],
  ["스크린골프", "스크린골프존"],
  ["mbctv", "mbc"],
  ["mbc1", "mbc"],
  ["mbckr", "mbc"],
  ["sbstelevision", "sbs"],
  ["sbstv", "sbs"],
  ["sbs1", "sbs"],
  ["sbskr", "sbs"],
  ["kbs1tv", "kbs1"],
  ["kbs1kr", "kbs1"],
  ["kbs2tv", "kbs2"],
  ["kbs2kr", "kbs2"],
  ["mbceveryone", "mbcevery1"],
  ["mbcevery1tv", "mbcevery1"],
  ["tv조선", "tvchosun"],
  ["채널a", "channela"],
  ["obs경인", "obsgyeongin"],
  ["bbs불교방송", "bbsbuddhistbroadcasting"],
  ["btn불교", "btn"],
  ["cjon스타일", "cjonstyle"],
  ["cjon스타일플러스", "cjonstyleplus"],
  ["gugaktv국악방송", "gugak"],
  ["국악방송", "gugak"],
  ["nationalassemblytv", "nationalassembly"],
  ["국회방송", "nationalassembly"],
  ["nbs한국농업방송", "nbskoreaagriculturalbroadcasting"],
  ["ns홈쇼핑", "nshomeshopping"],
  ["공영쇼핑", "gongyoungshopping"],
  ["롯데홈쇼핑", "lottehomeshopping"],
  ["신세계쇼핑", "shinsegaeshopping"],
  ["현대홈쇼핑", "hyundaihomeshopping"],
  ["현대홈쇼핑+shop", "hyundaihomeshoppingplus"],
  ["홈and쇼핑", "homeandshopping"],
  ["w쇼핑", "wshopping"],
  ["ebs어린이", "ebskids"],
]);

const PREFERRED_NAMES = new Map([
  ["sbscjb", "SBS CJB"],
  ["sbskbc", "SBS KBC"],
  ["jtbcgolfandsports", "JTBC Golf & Sports"],
  ["mbc", "MBC"],
  ["sbs", "SBS"],
  ["kbs1", "KBS 1TV"],
  ["kbs2", "KBS 2TV"],
  ["mbcevery1", "MBC every1"],
  ["mbcdrama", "MBC Drama"],
  ["mbcsportsplus", "MBC Sports+"],
  ["sbssports", "SBS Sports"],
  ["tvchosun", "TV Chosun"],
  ["channela", "Channel A"],
  ["obsgyeongin", "OBS Gyeongin TV"],
  ["gugak", "GugakTV 国乐放送"],
  ["nationalassembly", "National Assembly TV"],
  ["bbsbuddhistbroadcasting", "BBS Buddhist Broadcasting"],
  ["btn", "BTN TV"],
  ["cjonstyle", "CJ OnStyle"],
  ["cjonstyleplus", "CJ OnStyle Plus"],
  ["nbskoreaagriculturalbroadcasting", "NBS Korea Agricultural Broadcasting"],
  ["nshomeshopping", "NS Home Shopping"],
  ["gongyoungshopping", "Gongyoung Shopping"],
  ["lottehomeshopping", "Lotte Home Shopping"],
  ["shinsegaeshopping", "Shinsegae Shopping TV"],
  ["hyundaihomeshopping", "Hyundai Home Shopping"],
  ["hyundaihomeshoppingplus", "Hyundai Home Shopping Plus"],
  ["homeandshopping", "Home & Shopping"],
  ["wshopping", "W Shopping"],
  ["ebskids", "EBS kids"],
]);

function stripBracketedDecorations(value) {
  return value.replace(/[【\[(（]([^】\])）]*)[】\])）]/g, " ");
}

export function cleanChannelName(rawValue) {
  let value = String(rawValue || "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!value) {
    return "未命名频道";
  }

  value = stripBracketedDecorations(value);
  value = value.replace(
    /^(?:(?:kr|korea|korean|south korea|韩国|南韩|韓国)\s*[-–—_:|·]\s*)/i,
    "",
  );
  value = value.replace(
    /\s*[-–—_:|·]\s*(?:kr|korea|korean|south korea|韩国|南韩|韓国)$/i,
    "",
  );

  for (let pass = 0; pass < 5; pass += 1) {
    const before = value;
    value = value
      .replace(
        /(?:^|[\s._\-|/+])(?:4k|uhd|fhd|hd|sd|1080p?|720p?|480p?|h\.?264|h\.?265|hevc|aac|hls|m3u8|live|backup\d*|alt(?:ernative)?|mirror)(?=$|[\s._\-|/+])/gi,
        " ",
      )
      .replace(
        /(?:^|\s)(?:高清|超清|标清|流畅|直播|备用源?|备源|平替源?|源\s*\d+|线路\s*\d+)(?=$|\s)/g,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim();
    if (value === before) {
      break;
    }
  }

  value = value.replace(/^[\s\-–—_:|·]+|[\s\-–—_:|·]+$/g, "").trim();
  if (!value) {
    return "未命名频道";
  }
  return value;
}

export function normalizeNameKey(rawValue) {
  const cleaned = cleanChannelName(rawValue);
  let key = cleaned
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[\s\-_./:|·–—]+/g, "")
    .replace(/[^a-z0-9가-힣+]/g, "");
  if (key.length > 4 && key.endsWith("tv")) {
    key = key.slice(0, -2);
  }
  return KNOWN_ALIASES.get(key) || key;
}

function normalizeTvgId(tvgId) {
  const raw = String(tvgId || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .split("@")[0]
    .replace(/\.[a-z]{2}$/, "")
    .replace(/[^a-z0-9가-힣+]/g, "");
  if (!raw || /^\d+$/.test(raw) || ["undefined", "null", "none", "na"].includes(raw)) {
    return "";
  }
  return KNOWN_ALIASES.get(raw) || raw;
}

function parseAttributes(line) {
  const attributes = {};
  const pattern = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = pattern.exec(line)) !== null) {
    attributes[match[1].toLowerCase()] = match[2].trim();
  }
  return attributes;
}

function parseExtInf(line) {
  const colonIndex = line.indexOf(":");
  const body = colonIndex >= 0 ? line.slice(colonIndex + 1) : "";
  let quoted = false;
  let commaIndex = -1;
  for (let index = 0; index < body.length; index++) {
    if (body[index] === '"' && body[index - 1] !== "\\") quoted = !quoted;
    if (!quoted && body[index] === ",") {
      commaIndex = index;
      break;
    }
  }
  const metadataPart = commaIndex >= 0 ? body.slice(0, commaIndex) : body;
  const title = commaIndex >= 0 ? body.slice(commaIndex + 1).trim() : "";
  return {
    title,
    attributes: parseAttributes(metadataPart),
  };
}

export function normalizeEntryUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return "";
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(key) || ["fbclid", "gclid", "igshid"].includes(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function parseM3u(text, source = { id: "source", name: "播放列表" }) {
  const lines = String(text || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  const entries = [];
  let pending = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const parsed = parseExtInf(line);
      pending = {
        rawName: parsed.title || parsed.attributes["tvg-name"] || parsed.attributes["tvg-id"] || "未命名频道",
        tvgName: parsed.attributes["tvg-name"] || "",
        tvgId: parsed.attributes["tvg-id"] || "",
        logo: parsed.attributes["tvg-logo"] || "",
        groupTitle: parsed.attributes["group-title"] || "",
        headers: {},
      };
      continue;
    }
    if (!pending) {
      continue;
    }
    if (line.startsWith("#EXTGRP:")) {
      pending.groupTitle = line.slice("#EXTGRP:".length).trim();
      continue;
    }
    if (line.startsWith("#EXTVLCOPT:")) {
      const option = line.slice("#EXTVLCOPT:".length);
      const separator = option.indexOf("=");
      if (separator > 0) {
        const key = option.slice(0, separator).trim().toLowerCase();
        const value = option.slice(separator + 1).trim();
        if (key === "http-referrer" && value) {
          pending.headers.Referer = value;
        }
        if (key === "http-user-agent" && value) {
          pending.headers["User-Agent"] = value;
        }
      }
      continue;
    }
    if (line.startsWith("#")) {
      continue;
    }

    const normalizedUrl = normalizeEntryUrl(line);
    if (!normalizedUrl) {
      pending = null;
      continue;
    }
    const cleanName = cleanChannelName(pending.tvgName || pending.rawName);
    const nameKey = normalizeNameKey(pending.tvgName || pending.rawName);
    const epgKey = normalizeTvgId(pending.tvgId);
    const isHttp = /^https?:\/\//i.test(normalizedUrl);
    entries.push({
      id: shortHash(`${source.id || "source"}\0${normalizedUrl}`),
      sourceId: source.id || "source",
      sourceName: source.name || source.id || "播放列表",
      rawName: pending.rawName,
      displayName: PREFERRED_NAMES.get(nameKey) || cleanName,
      nameKey,
      epgKey,
      tvgId: pending.tvgId,
      tvgName: pending.tvgName,
      logo: pending.logo,
      groupTitle: pending.groupTitle,
      headers: pending.headers,
      url: normalizedUrl,
      protocol: isHttp ? "http" : "unsupported",
    });
    pending = null;
  }
  return entries;
}

export function dedupeEntries(entries) {
  const unique = new Map();
  for (const entry of entries) {
    const key = normalizeEntryUrl(entry.url);
    const existing = unique.get(key);
    if (existing) {
      const sourceIds = new Set([...(existing.sourceIds || [existing.sourceId]), entry.sourceId]);
      const sourceNames = new Set([...(existing.sourceNames || [existing.sourceName]), entry.sourceName]);
      existing.sourceIds = [...sourceIds];
      existing.sourceNames = [...sourceNames];
      existing.sourceName = existing.sourceNames.join(" + ");
      const nameKeys = new Set([existing.nameKey, entry.nameKey].filter(Boolean));
      const epgKeys = new Set([existing.epgKey, entry.epgKey].filter(Boolean));
      if (nameKeys.size > 1 || epgKeys.size > 1) {
        existing.identityConflict = true;
        existing.conflictingNames = [
          ...new Set([...(existing.conflictingNames || [existing.rawName]), entry.rawName].filter(Boolean)),
        ];
        existing.conflictingEpgKeys = [...new Set([...(existing.conflictingEpgKeys || []), ...epgKeys])];
      }
      if (!existing.logo && entry.logo) {
        existing.logo = entry.logo;
      }
      if (!existing.groupTitle && entry.groupTitle) {
        existing.groupTitle = entry.groupTitle;
      }
      continue;
    }
    unique.set(key, {
      ...entry,
      sourceIds: entry.sourceIds || [entry.sourceId],
      sourceNames: entry.sourceNames || [entry.sourceName],
    });
  }
  return [...unique.values()];
}

export function groupEntries(entries) {
  const parent = entries.map((_, index) => index);
  const find = (index) => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  const union = (left, right) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) {
      parent[rightRoot] = leftRoot;
    }
  };

  const byName = new Map();
  entries.forEach((entry, index) => {
    const nameKey = entry.nameKey || normalizeNameKey(entry.rawName);
    if (nameKey) {
      if (byName.has(nameKey)) {
        union(byName.get(nameKey), index);
      } else {
        byName.set(nameKey, index);
      }
    }
  });

  const groups = new Map();
  entries.forEach((entry, index) => {
    const root = find(index);
    if (!groups.has(root)) {
      groups.set(root, []);
    }
    groups.get(root).push(entry);
  });
  return [...groups.values()];
}

export function escapeM3uText(value) {
  return String(value || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/"/g, "'")
    .trim();
}

export function buildM3u(channels, { baseUrl = "", includeAll = false } = {}) {
  const lines = ["#EXTM3U"];
  let written = 0;
  for (const channel of channels) {
    const playableStatuses = new Set(["verified", "degraded"]);
    const eligible = channel.candidates.filter(
      (item) =>
        (includeAll || !item.identityConflict) &&
        (includeAll || playableStatuses.has(item.probe?.status)),
    );
    const candidate =
      eligible.find((item) => item.id === channel.bestCandidateId) || eligible[0];
    if (!candidate) {
      continue;
    }
    const name = escapeM3uText(channel.displayName || channel.name);
    const attributes = [`tvg-name="${name}"`];
    if (channel.tvgId) {
      attributes.push(`tvg-id="${escapeM3uText(channel.tvgId)}"`);
    }
    if (channel.logo) {
      attributes.push(`tvg-logo="${escapeM3uText(channel.logo)}"`);
    }
    const group = escapeM3uText(channel.group || channel.candidates[0]?.groupTitle || "IPTV");
    attributes.push(`group-title="${group}"`);
    const path = candidate.playPath || `/relay/${candidate.id}`;
    const playUrl = baseUrl ? new URL(path, `${baseUrl}/`).toString() : path;
    lines.push(`#EXTINF:-1 ${attributes.join(" ")},${name}`);
    lines.push(playUrl);
    written += 1;
  }
  return { content: `${lines.join("\n")}\n`, written };
}
