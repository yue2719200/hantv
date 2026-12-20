import { groupEntries } from "./m3u.mjs";
import { compareChannels, isReplay } from "./ranking.mjs";
import { nowIso, shortHash } from "./util.mjs";

const PLAYABLE_STATUSES = new Set(["verified", "degraded"]);

function frequencyWinner(values, fallback = "") {
  const counts = new Map();
  for (const value of values.filter(Boolean)) {
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return (
    [...counts.entries()].sort((left, right) => {
      if (right[1] !== left[1]) {
        return right[1] - left[1];
      }
      if (left[0].length !== right[0].length) {
        return left[0].length - right[0].length;
      }
      return left[0].localeCompare(right[0], "ko");
    })[0]?.[0] || fallback
  );
}

function normalizeGroup(groupTitle) {
  const value = String(groupTitle || "").trim();
  if (!value || /^(?:kr|korea|korean|south korea|韩国|南韩)$/i.test(value)) {
    return "韩国频道";
  }
  return value.slice(0, 48);
}

function resolutionHeight(label) {
  const match = String(label || "").match(/(\d{3,4})p/i);
  return match ? Number.parseInt(match[1], 10) : 0;
}

export function scoreProbe(probe, { identityConflict = false } = {}) {
  const status = probe?.status || "unknown";
  let score = {
    verified: 1000,
    degraded: 600,
    unknown: 120,
    unsupported: 10,
    offline: 0,
  }[status] ?? 0;

  if (status === "verified" || status === "degraded") {
    if (Number.isFinite(probe.ttfbMs)) {
      score += Math.max(0, 100 - Math.min(100, probe.ttfbMs / 20));
    }
    const height = resolutionHeight(probe.resolution);
    if (height >= 2160) {
      score += 80;
    } else if (height >= 1080) {
      score += 55;
    } else if (height >= 720) {
      score += 35;
    } else if (height >= 480) {
      score += 15;
    }
    if (Number.isFinite(probe.bytesPerSecond) && probe.bytesPerSecond > 0) {
      score += Math.min(50, Math.log2(probe.bytesPerSecond / 32000 + 1) * 9);
    }
    if (probe.protocol === "hls") {
      score += 35;
    } else if (probe.protocol === "mp4") {
      score += 20;
    } else if (probe.protocol === "mpegts") {
      score += 8;
    }
    if (probe.httpStatus === 206) {
      score += 3;
    }
  }
  if (identityConflict) {
    score = PLAYABLE_STATUSES.has(status) ? Math.max(150, score - 700) : score - 1;
  }
  return Math.round(score * 100) / 100;
}

function sortCandidates(candidates) {
  return [...candidates].sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    const statusOrder = { verified: 5, degraded: 4, unknown: 3, unsupported: 2, blocked: 1, offline: 0 };
    const statusDifference =
      (statusOrder[right.probe?.status] ?? 0) - (statusOrder[left.probe?.status] ?? 0);
    if (statusDifference !== 0) {
      return statusDifference;
    }
    const leftTtfb = left.probe?.ttfbMs ?? Number.MAX_SAFE_INTEGER;
    const rightTtfb = right.probe?.ttfbMs ?? Number.MAX_SAFE_INTEGER;
    if (leftTtfb !== rightTtfb) {
      return leftTtfb - rightTtfb;
    }
    return left.rawName.localeCompare(right.rawName, "ko");
  });
}

function recomputeStats(channels) {
  const stats = {
    channels: channels.length,
    candidates: 0,
    verifiedChannels: 0,
    degradedChannels: 0,
    offlineChannels: 0,
    unknownChannels: 0,
    verifiedCandidates: 0,
    degradedCandidates: 0,
    offlineCandidates: 0,
    unsupportedCandidates: 0,
    unknownCandidates: 0,
  };
  for (const channel of channels) {
    stats.candidates += channel.candidates.length;
    const hasVerified = channel.candidates.some((candidate) => candidate.probe?.status === "verified");
    const hasDegraded = channel.candidates.some((candidate) => candidate.probe?.status === "degraded");
    if (hasVerified) {
      stats.verifiedChannels += 1;
    } else if (hasDegraded) {
      stats.degradedChannels += 1;
    } else if (channel.candidates.some((candidate) => candidate.probe?.status === "unknown")) {
      stats.unknownChannels += 1;
    } else {
      stats.offlineChannels += 1;
    }
    for (const candidate of channel.candidates) {
      const status = candidate.probe?.status || "unknown";
      if (status === "verified") {
        stats.verifiedCandidates += 1;
      } else if (status === "degraded") {
        stats.degradedCandidates += 1;
      } else if (status === "unsupported" || status === "blocked") {
        stats.unsupportedCandidates += 1;
      } else if (status === "unknown") {
        stats.unknownCandidates += 1;
      } else {
        stats.offlineCandidates += 1;
      }
    }
  }
  return stats;
}

function recomputeChannel(channel) {
  const candidates = sortCandidates(
    channel.candidates.map((candidate) => ({
      ...candidate,
      score: scoreProbe(candidate.probe, {
        identityConflict: Boolean(candidate.identityConflict),
      }),
    })),
  );
  const best = candidates[0] || null;
  return {
    ...channel,
    candidates,
    replay: isReplay(channel),
    bestCandidateId: best?.id || "",
    bestStatus: best?.probe?.status || "unknown",
    availableCount: candidates.filter((candidate) =>
      PLAYABLE_STATUSES.has(candidate.probe?.status),
    ).length,
  };
}

export function recalculateCatalog(catalog, changes = {}) {
  const channels = (changes.channels || catalog.channels || [])
    .map(recomputeChannel)
    .sort(compareChannels);
  return {
    ...catalog,
    ...changes,
    version: 1,
    channels,
    stats: recomputeStats(channels),
  };
}

export function buildCatalog({
  entries,
  sources = [],
  previousCatalog = null,
  generatedAt = nowIso(),
  probedAt = previousCatalog?.probedAt || null,
}) {
  const previousCandidates = new Map();
  for (const channel of previousCatalog?.channels || []) {
    for (const candidate of channel.candidates || []) {
      previousCandidates.set(candidate.urlKey || candidate.id, candidate);
    }
  }
  const live = [];
  const replay = [];
  for (const entry of entries) {
    const target = isReplay({ group: entry.groupTitle, displayName: entry.displayName }) ? replay : live;
    target.push(entry);
  }
  const groups = [...groupEntries(live), ...groupEntries(replay)];
  const channels = groups.map((group) => {
    const canonicalKey = frequencyWinner(
      group.map((entry) => entry.nameKey).filter(Boolean),
      group[0]?.nameKey || "channel",
    );
    const displayName = frequencyWinner(
      group.map((entry) => entry.displayName),
      group[0]?.displayName || "未命名频道",
    );
    const groupTitle = frequencyWinner(
      group.map((entry) => entry.groupTitle),
      "",
    );
    const tvgId = frequencyWinner(
      group.map((entry) => entry.tvgId),
      "",
    );
    const logo = group.find((entry) => /^https?:\/\//i.test(entry.logo || ""))?.logo || "";
    const aliases = [...new Set(group.map((entry) => entry.rawName).filter(Boolean))].slice(0, 12);
    const candidates = group.map((entry) => {
      const previous = previousCandidates.get(entry.url) || previousCandidates.get(entry.id);
      const probe =
        previous?.probe ||
        (entry.protocol === "unsupported"
          ? {
              status: "unsupported",
              reason: "unsupported_protocol",
              checkedAt: null,
            }
          : {
              status: "unknown",
              reason: "not_probed",
              checkedAt: null,
            });
      return {
        id: entry.id,
        urlKey: entry.url,
        sourceId: entry.sourceId,
        sourceIds: entry.sourceIds || [entry.sourceId],
        sourceName: entry.sourceName,
        rawName: entry.rawName,
        displayName: entry.displayName,
        groupTitle: entry.groupTitle,
        logo: entry.logo,
        identityConflict: Boolean(entry.identityConflict),
        conflictingNames: entry.conflictingNames || [],
        protocol: entry.protocol === "unsupported" ? "unsupported" : "http",
        headers: entry.headers || {},
        url: entry.url,
        playPath: `/relay/${entry.id}`,
        probe,
        score: scoreProbe(probe, {
          identityConflict: Boolean(entry.identityConflict),
        }),
      };
    });
    return recomputeChannel({
      id: shortHash(`channel:${canonicalKey}${isReplay({ group: groupTitle, displayName }) ? ":replay" : ""}`, 12),
      name: canonicalKey,
      displayName,
      group: normalizeGroup(groupTitle),
      logo,
      tvgId,
      aliases,
      candidates,
    });
  });

  const baseCatalog = {
    version: 1,
    generatedAt,
    probedAt,
    sources: sources.map((source) => ({
      id: source.id,
      name: source.name,
      url: source.url,
      enabled: source.enabled !== false,
      status: source.status || {
        state: "pending",
        lastAttemptAt: null,
        lastSuccessAt: null,
        entryCount: 0,
        error: "",
      },
    })),
    channels,
  };
  return recalculateCatalog(baseCatalog);
}

export function applyProbeResults(catalog, resultsByCandidateId, probedAt = nowIso()) {
  let changed = 0;
  const channels = (catalog.channels || []).map((channel) => ({
    ...channel,
    candidates: channel.candidates.map((candidate) => {
      const probe = resultsByCandidateId.get(candidate.id);
      if (!probe) {
        return candidate;
      }
      changed += 1;
      return { ...candidate, probe };
    }),
  }));
  return recalculateCatalog(catalog, { probedAt, channels, changed });
}

export function findCandidate(catalog, candidateId) {
  for (const channel of catalog?.channels || []) {
    const candidate = channel.candidates?.find((item) => item.id === candidateId);
    if (candidate) {
      return { channel, candidate };
    }
  }
  return null;
}
