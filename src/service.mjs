import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import {
  applySettingsPatch,
  DEFAULT_DATA_DIR,
  getPublicSettings,
  loadConfig,
  saveConfig,
} from "./config.mjs";
import {
  applyProbeResults,
  buildCatalog,
  findCandidate,
  recalculateCatalog,
} from "./catalog.mjs";
import { clearHttpAgentCache, fetchBuffer } from "./http.mjs";
import { dedupeEntries, parseM3u } from "./m3u.mjs";
import { probeCandidate, probeMany } from "./probe.mjs";
import { loadRelaySecret, RelayManager, RelaySigner } from "./relay.mjs";
import {
  ensureDir,
  errorMessage,
  nowIso,
  readJson,
  sleep,
  writeJsonAtomic,
  writeTextAtomic,
} from "./util.mjs";

const RETRYABLE_PROBE_REASONS = new Set([
  "timeout",
  "connection_reset",
  "network_error",
  "dns_error",
]);

function normalizeRefreshState(state) {
  return {
    state: "idle",
    message: "尚未更新",
    startedAt: null,
    finishedAt: null,
    progress: { completed: 0, total: 0 },
    error: "",
    ...state,
  };
}

function sanitizeProbe(probe) {
  if (!probe) {
    return {
      status: "unknown",
      reason: "not_probed",
      note: "",
      checkedAt: null,
      ttfbMs: null,
      totalMs: null,
      httpStatus: null,
      contentType: "",
      protocol: "unknown",
      resolution: "",
      bandwidth: null,
      bytesRead: 0,
    };
  }
  return {
    status: probe.status || "unknown",
    reason: probe.reason || "",
    note: probe.note || "",
    checkedAt: probe.checkedAt || null,
    ttfbMs: probe.ttfbMs ?? null,
    totalMs: probe.totalMs ?? null,
    httpStatus: probe.httpStatus ?? null,
    contentType: probe.contentType || "",
    protocol: probe.protocol || "unknown",
    resolution: probe.resolution || "",
    bandwidth: probe.bandwidth ?? null,
    bytesRead: probe.bytesRead || 0,
    bytesPerSecond: probe.bytesPerSecond ?? null,
    redirects: probe.redirects || 0,
    finalHost: probe.finalHost || "",
    error: probe.error || "",
  };
}

function publicCandidate(candidate) {
  return {
    id: candidate.id,
    sourceId: candidate.sourceId,
    sourceIds: candidate.sourceIds || [candidate.sourceId],
    sourceName: candidate.sourceName,
    rawName: candidate.rawName,
    displayName: candidate.displayName,
    groupTitle: candidate.groupTitle,
    logo: candidate.logo,
    identityConflict: Boolean(candidate.identityConflict),
    conflictingNames: candidate.conflictingNames || [],
    protocol: candidate.protocol,
    playPath: candidate.playPath,
    probe: sanitizeProbe(candidate.probe),
    score: candidate.score,
  };
}

function publicCatalog(catalog, refreshState) {
  return {
    version: catalog?.version || 1,
    generatedAt: catalog?.generatedAt || null,
    probedAt: catalog?.probedAt || null,
    refresh: refreshState,
    sources: (catalog?.sources || []).map((source) => ({
      id: source.id,
      name: source.name,
      enabled: source.enabled !== false,
      status: source.status || null,
    })),
    stats: catalog?.stats || {
      channels: 0,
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
    },
    channels: (catalog?.channels || []).map((channel) => ({
      id: channel.id,
      name: channel.name,
      displayName: channel.displayName,
      group: channel.group,
      replay: channel.replay,
      logo: channel.logo,
      tvgId: channel.tvgId,
      aliases: channel.aliases,
      bestCandidateId: channel.bestCandidateId,
      bestStatus: channel.bestStatus,
      availableCount: channel.availableCount,
      candidateCount: channel.candidates?.length || 0,
      candidates: (channel.candidates || []).map(publicCandidate),
    })),
  };
}

export class IptvService extends EventEmitter {
  constructor({
    dataDir = DEFAULT_DATA_DIR,
    autoRefresh = true,
    scheduler = true,
  } = {}) {
    super();
    this.dataDir = dataDir;
    this.autoRefresh = autoRefresh;
    this.schedulerEnabled = scheduler;
    this.config = null;
    this.catalog = null;
    this.refreshState = normalizeRefreshState();
    this.refreshPromise = null;
    this.probePromise = null;
    this.schedulerTimer = null;
    this.sseClients = new Set();
    this.relay = null;
  }

  async init() {
    await ensureDir(this.dataDir);
    await ensureDir(path.join(this.dataDir, "sources"));
    this.config = await loadConfig(this.dataDir);
    const storedCatalog = await readJson(path.join(this.dataDir, "catalog.json"), null);
    this.catalog = storedCatalog?.channels?.length
      ? recalculateCatalog(storedCatalog)
      : storedCatalog || {
          version: 1,
          generatedAt: null,
          probedAt: null,
          sources: [],
          channels: [],
          stats: null,
        };
    const secret = await loadRelaySecret(this.dataDir);
    this.relay = new RelayManager({
      dataDir: this.dataDir,
      getConfig: () => this.config,
      getCatalog: () => this.catalog,
      signer: new RelaySigner(secret),
    });

    if (this.schedulerEnabled) {
      this.startScheduler();
    }
    if (this.autoRefresh) {
      const generatedAt = this.catalog.generatedAt ? Date.parse(this.catalog.generatedAt) : 0;
      const maxAgeMs = this.config.fetch.refreshMinutes * 60 * 1000;
      if (!this.catalog.channels?.length || Date.now() - generatedAt >= maxAgeMs) {
        this.refreshNow({ runProbe: true, background: true }).catch(() => {});
      }
    }
    return this;
  }

  getConfig() {
    return this.config;
  }

  getCatalog() {
    return this.catalog;
  }

  getPublicCatalog() {
    return publicCatalog(this.catalog, this.refreshState);
  }

  getAccessUrls() {
    const urls = [];
    if (this.config.server.publicBaseUrl) {
      urls.push(this.config.server.publicBaseUrl);
    }
    const port = this.config.server.port;
    for (const addresses of Object.values(os.networkInterfaces())) {
      for (const address of addresses || []) {
        if (address.family === "IPv4" && !address.internal) {
          const url = `http://${address.address}:${port}`;
          if (!urls.includes(url)) {
            urls.push(url);
          }
        }
      }
    }
    if (!urls.length) {
      urls.push(`http://localhost:${port}`);
    }
    return urls;
  }

  getSettings() {
    const settings = getPublicSettings(this.config, this.getAccessUrls());
    settings.sources = settings.sources.map((source) => ({
      ...source,
      status: this.catalog?.sources?.find((item) => item.id === source.id)?.status || source.status,
    }));
    return settings;
  }

  async updateSettings(patch) {
    const previousProxy = this.config?.fetch?.proxyUrl || "";
    const next = applySettingsPatch(this.config, patch);
    await saveConfig(next, this.dataDir);
    this.config = next;
    if ((next.fetch?.proxyUrl || "") !== previousProxy) {
      clearHttpAgentCache();
    }
    const active = this.refreshPromise || this.probePromise;
    if (active) {
      active.then(() => {
        if (this.config === next) return this.refreshNow({ background: true });
      }).catch((error) => console.error("设置更新后刷新失败", errorMessage(error)));
    }

    return this.getSettings();
  }

  setRefreshState(patch, { broadcast = true } = {}) {
    this.refreshState = normalizeRefreshState({ ...this.refreshState, ...patch });
    if (broadcast) {
      this.broadcast("refresh", this.refreshState);
    }
  }

  broadcast(event, payload) {
    const message = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const response of this.sseClients) {
      try {
        response.write(message);
      } catch {
        this.sseClients.delete(response);
      }
    }
  }

  subscribe(request, response) {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.write("retry: 3000\n\n");
    this.sseClients.add(response);
    response.write(`event: refresh\ndata: ${JSON.stringify(this.refreshState)}\n\n`);
    response.write(`event: catalog\ndata: ${JSON.stringify(this.getPublicCatalog())}\n\n`);
    const ping = setInterval(() => {
      try {
        response.write(": ping\n\n");
      } catch {
        clearInterval(ping);
        this.sseClients.delete(response);
      }
    }, 20000);
    request.once("close", () => {
      clearInterval(ping);
      this.sseClients.delete(response);
    });
  }

  async persistCatalog(catalog = this.catalog) {
    await writeJsonAtomic(path.join(this.dataDir, "catalog.json"), catalog);
  }

  async snapshotForSource(sourceId) {
    const snapshotPath = path.join(this.dataDir, "sources", `${sourceId}.m3u`);
    try {
      const { promises: fs } = await import("node:fs");
      return await fs.readFile(snapshotPath, "utf8");
    } catch {
      return null;
    }
  }

  async fetchSource(source, previousState = null) {
    const attemptedAt = nowIso();
    const headers = {};
    if (previousState?.etag) {
      headers["If-None-Match"] = previousState.etag;
    }
    if (previousState?.lastModified) {
      headers["If-Modified-Since"] = previousState.lastModified;
    }

    try {
      const response = await fetchBuffer(source.url, {
        headers,
        timeoutMs: this.config.fetch.timeoutMs,
        proxyUrl: this.config.fetch.proxyUrl,
        allowPrivateUrls: this.config.security.allowPrivateUrls,
        maxBytes: 16 * 1024 * 1024,
        bodyTimeoutMs: this.config.fetch.timeoutMs,
      });

      if (response.statusCode === 304) {
        const snapshot = await this.snapshotForSource(source.id);
        if (!snapshot) {
          throw new Error("源返回 304，但本地没有可用快照");
        }
        const entries = parseM3u(snapshot, source);
        return {
          entries,
          state: {
            state: "ok",
            lastAttemptAt: attemptedAt,
            lastSuccessAt: previousState?.lastSuccessAt || attemptedAt,
            lastCheckedAt: attemptedAt,
            lastModifiedAt: previousState?.lastModifiedAt || null,
            etag: previousState?.etag || response.headers.etag || "",
            lastModified: previousState?.lastModified || response.headers["last-modified"] || "",
            entryCount: entries.length,
            error: "",
            source: "snapshot",
          },
        };
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`HTTP ${response.statusCode}`);
      }
      const text = response.buffer.toString("utf8").replace(/^\uFEFF/, "").trimStart();
      if (!text.startsWith("#EXTM3U")) {
        throw new Error("返回内容不是有效 M3U 播放列表");
      }
      const entries = parseM3u(text, source);
      if (!entries.length) {
        throw new Error("播放列表中没有可识别频道");
      }

      await writeTextAtomic(path.join(this.dataDir, "sources", `${source.id}.m3u`), text);
      return {
        entries,
        state: {
          state: "ok",
          lastAttemptAt: attemptedAt,
          lastSuccessAt: attemptedAt,
          lastCheckedAt: attemptedAt,
          lastModifiedAt: attemptedAt,
          etag: response.headers.etag || "",
          lastModified: response.headers["last-modified"] || "",
          entryCount: entries.length,
          error: "",
          source: "remote",
        },
      };
    } catch (error) {
      const snapshot = await this.snapshotForSource(source.id);
      if (snapshot) {
        const entries = parseM3u(snapshot, source);
        return {
          entries,
          state: {
            state: "stale",
            lastAttemptAt: attemptedAt,
            lastSuccessAt: previousState?.lastSuccessAt || previousState?.lastModifiedAt || null,
            lastCheckedAt: attemptedAt,
            lastModifiedAt: previousState?.lastModifiedAt || null,
            etag: previousState?.etag || "",
            lastModified: previousState?.lastModified || "",
            entryCount: entries.length,
            error: errorMessage(error),
            source: "snapshot",
          },
        };
      }
      return {
        entries: [],
        state: {
          state: "error",
          lastAttemptAt: attemptedAt,
          lastSuccessAt: previousState?.lastSuccessAt || null,
          lastCheckedAt: attemptedAt,
          lastModifiedAt: previousState?.lastModifiedAt || null,
          etag: previousState?.etag || "",
          lastModified: previousState?.lastModified || "",
          entryCount: 0,
          error: errorMessage(error),
          source: "none",
        },
      };
    }
  }

  async executeProbe(candidateId = null, baseCatalog = null) {
    const catalogAtStart = baseCatalog || this.catalog;
    const allCandidates = (catalogAtStart.channels || []).flatMap((channel) => channel.candidates || []);
    const candidates = candidateId
      ? allCandidates.filter((candidate) => candidate.id === candidateId)
      : allCandidates.filter((candidate) => candidate.protocol !== "unsupported");
    if (candidateId && !candidates.length) {
      throw new Error("未找到该候选源");
    }
    if (!candidates.length && !allCandidates.length) {
      this.setRefreshState({
        state: "idle",
        message: "暂无待探测频道",
        finishedAt: nowIso(),
        progress: { completed: 0, total: 0 },
      });
      return { completed: 0, total: 0 };
    }

    this.setRefreshState({
      state: "probing",
      message: `正在探测 ${candidates.length} 条线路`,
      startedAt: this.refreshState.startedAt || nowIso(),
      progress: { completed: 0, total: candidates.length },
      error: "",
    });

    let pendingResults = new Map();
    let flushQueue = Promise.resolve();
    const flushResults = () => {
      if (!pendingResults.size) {
        return flushQueue;
      }
      const batch = pendingResults;
      pendingResults = new Map();
      flushQueue = flushQueue
        .catch(() => {})
        .then(async () => {
          this.catalog = applyProbeResults(this.catalog, batch, catalogAtStart.probedAt);
          await this.persistCatalog();
          this.broadcast("catalog", this.getPublicCatalog());
        });
      return flushQueue;
    };

    const probeOptions = {
      concurrency: candidateId ? 1 : this.config.probe.concurrency,
      timeoutMs: this.config.probe.timeoutMs,
      degradedTtfbMs: this.config.probe.degradedTtfbMs,
      minSegmentBytes: this.config.probe.minSegmentBytes,
      proxyUrl: this.config.fetch.proxyUrl,
      allowPrivateUrls: this.config.security.allowPrivateUrls,
    };
    const results = await probeMany(candidates, {
      ...probeOptions,
      onProgress: ({ completed, total, candidate, result }) => {
        pendingResults.set(candidate.id, result);
        this.setRefreshState(
          {
            state: "probing",
            message: `正在探测 ${completed}/${total} 条线路`,
            progress: { completed, total },
          },
          { broadcast: completed === total || completed % 5 === 0 },
        );
        if (completed === 1 || completed % 10 === 0 || completed === total) {
          flushResults().catch(() => {});
        }
      },
    });
    const retryCandidates = candidates.filter((candidate) =>
      RETRYABLE_PROBE_REASONS.has(results.get(candidate.id)?.reason),
    );
    if (retryCandidates.length) {
      this.setRefreshState({
        state: "probing",
        message: `首次探测结束，即将复测 ${retryCandidates.length} 条波动线路`,
        progress: {
          completed: candidates.length,
          total: candidates.length + retryCandidates.length,
        },
      });
      await sleep(800);
      const retryResults = await probeMany(retryCandidates, {
        ...probeOptions,
        concurrency: Math.max(1, Math.min(4, probeOptions.concurrency)),
        onProgress: ({ completed, total, candidate, result }) => {
          results.set(candidate.id, result);
          pendingResults.set(candidate.id, result);
          this.setRefreshState(
            {
              state: "probing",
              message: `正在复测 ${completed}/${total} 条波动线路`,
              progress: {
                completed: candidates.length + completed,
                total: candidates.length + retryCandidates.length,
              },
            },
            { broadcast: completed === total || completed % 5 === 0 },
          );
          if (completed === 1 || completed % 10 === 0 || completed === total) {
            flushResults().catch(() => {});
          }
        },
      });
      for (const [id, result] of retryResults.entries()) {
        results.set(id, result);
      }
    }
    for (const [id, result] of results.entries()) {
      pendingResults.set(id, result);
    }
    await flushResults();
    await flushQueue;
    const probedAt = nowIso();
    this.catalog = recalculateCatalog(this.catalog, { probedAt: candidateId ? catalogAtStart.probedAt : probedAt });
    await this.persistCatalog();
    this.setRefreshState({
      state: "idle",
      message: retryCandidates.length
        ? `探测完成：${candidates.length} 条线路（复测 ${retryCandidates.length} 条）`
        : `探测完成：${candidates.length} 条线路`,
      finishedAt: probedAt,
      progress: {
        completed: candidates.length + retryCandidates.length,
        total: candidates.length + retryCandidates.length,
      },
      error: "",
    });
    this.broadcast("catalog", this.getPublicCatalog());
    return { completed: candidates.length, total: candidates.length };
  }

  async doRefresh(runProbe = true) {
    const startedAt = nowIso();
    this.setRefreshState({
      state: "refreshing",
      message: "正在更新播放列表",
      startedAt,
      finishedAt: null,
      progress: { completed: 0, total: this.config.sources.filter((source) => source.enabled !== false).length },
      error: "",
    });

    const previousStates = new Map(
      (this.catalog.sources || []).map((source) => [source.id, source.status]),
    );
    const enabledSources = this.config.sources.filter((source) => source.enabled !== false);
    if (!enabledSources.length) {
      throw new Error("尚未配置播放列表源，请先在设置中添加");
    }
    const sourceStates = new Map();
    const allEntries = [];

    for (let index = 0; index < enabledSources.length; index += 1) {
      const source = enabledSources[index];
      this.setRefreshState({
        state: "refreshing",
        message: `正在更新：${source.name}`,
        progress: { completed: index, total: enabledSources.length },
      });
      const result = await this.fetchSource(source, previousStates.get(source.id));
      sourceStates.set(source.id, result.state);
      allEntries.push(...result.entries);
      this.setRefreshState({
        state: "refreshing",
        message: `已处理：${source.name}`,
        progress: { completed: index + 1, total: enabledSources.length },
      });
    }

    const sourcesForCatalog = this.config.sources.map((source) => ({
      ...source,
      status:
        source.enabled === false
          ? {
              state: "disabled",
              lastAttemptAt: null,
              lastSuccessAt: previousStates.get(source.id)?.lastSuccessAt || null,
              entryCount: 0,
              error: "",
            }
          : sourceStates.get(source.id),
    }));
    const uniqueEntries = dedupeEntries(allEntries);
    let nextCatalog;
    if (!uniqueEntries.length && this.catalog.channels?.length) {
      nextCatalog = recalculateCatalog(this.catalog, {
        sources: sourcesForCatalog,
        generatedAt: nowIso(),
      });
    } else {
      nextCatalog = buildCatalog({
        entries: uniqueEntries,
        sources: sourcesForCatalog,
        previousCatalog: this.catalog,
        generatedAt: nowIso(),
      });
    }
    this.catalog = nextCatalog;
    this.relay?.pruneCookies(
      (nextCatalog.channels || []).flatMap((channel) => (channel.candidates || []).map((item) => item.id)),
    );
    await this.persistCatalog();
    this.broadcast("catalog", this.getPublicCatalog());

    if (runProbe) {
      const probeTask = this.executeProbe(null, this.catalog).finally(() => {
        if (this.probePromise === probeTask) {
          this.probePromise = null;
        }
      });
      this.probePromise = probeTask;
      await probeTask;
    } else {
      this.setRefreshState({
        state: "idle",
        message: `播放列表已更新：${uniqueEntries.length} 条原始线路`,
        finishedAt: nowIso(),
        progress: {
          completed: enabledSources.length,
          total: enabledSources.length,
        },
        error: "",
      });
      this.broadcast("catalog", this.getPublicCatalog());
    }
    return this.refreshState;
  }

  async refreshNow({ runProbe = true, background = false } = {}) {
    if (this.refreshPromise) {
      if (background) {
        return { started: false, reason: "refresh_running" };
      }
      await this.refreshPromise;
      return { started: false, completed: this.refreshState };
    }
    if (this.probePromise) {
      if (!background) {
        await this.probePromise;
      }
      return { started: false, reason: "probe_running" };
    }
    const task = this.doRefresh(runProbe)
      .catch((error) => {
        this.setRefreshState({
          state: "error",
          message: "更新失败",
          finishedAt: nowIso(),
          error: errorMessage(error),
        });
        this.broadcast("catalog", this.getPublicCatalog());
        return this.refreshState;
      })
      .finally(() => {
        if (this.refreshPromise === task) {
          this.refreshPromise = null;
        }
      });
    this.refreshPromise = task;
    if (background) {
      return { started: true };
    }
    await task;
    return { started: true, completed: this.refreshState };
  }

  async probeNow({ candidateId = null, background = false } = {}) {
    if (this.refreshPromise || this.probePromise) {
      if (!background && this.probePromise) {
        await this.probePromise;
      }
      return { started: false, reason: "operation_running" };
    }
    const task = this.executeProbe(candidateId, this.catalog)
      .catch((error) => {
        this.setRefreshState({
          state: "error",
          message: "探测失败",
          finishedAt: nowIso(),
          error: errorMessage(error),
        });
        return { error: errorMessage(error) };
      })
      .finally(() => {
        if (this.probePromise === task) {
          this.probePromise = null;
        }
      });
    this.probePromise = task;
    if (background) {
      return { started: true };
    }
    const completed = await task;
    return { started: true, completed, state: this.refreshState };
  }

  startScheduler() {
    if (this.schedulerTimer) {
      return;
    }
    this.schedulerTimer = setInterval(() => {
      if (this.refreshPromise || this.probePromise) {
        return;
      }
      const now = Date.now();
      const lastRefreshAttempt = this.catalog.generatedAt;
      const refreshAge = lastRefreshAttempt ? now - Date.parse(lastRefreshAttempt) : Number.POSITIVE_INFINITY;
      if (refreshAge >= this.config.fetch.refreshMinutes * 60 * 1000) {
        this.refreshNow({ runProbe: true, background: true }).catch(() => {});
        return;
      }
      const probeAge = this.catalog.probedAt ? now - Date.parse(this.catalog.probedAt) : Number.POSITIVE_INFINITY;
      if (probeAge >= this.config.probe.intervalMinutes * 60 * 1000) {
        this.probeNow({ background: true }).catch(() => {});
      }
    }, 30000);
    this.schedulerTimer.unref?.();
  }

  async stop() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    for (const response of this.sseClients) {
      try {
        response.end();
      } catch {
        // Client already disconnected.
      }
    }
    this.sseClients.clear();
  }
}
