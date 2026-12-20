import { performance } from "node:perf_hooks";
import { fetchBuffer } from "./http.mjs";
import {
  chooseVariant,
  extractHlsInfo,
  resolutionLabel,
} from "./hls.mjs";
import { classifyError, errorMessage, nowIso } from "./util.mjs";

function absorbCookies(setCookie, jar) {
  const values = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const value of values) {
    const pair = String(value).split(";")[0];
    const separator = pair.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const name = pair.slice(0, separator).trim();
    const cookieValue = pair.slice(separator + 1).trim();
    jar.set(name, cookieValue);
  }
}

function buildHeaders(candidate, jar, extra = {}) {
  const headers = {
    ...(candidate.headers || {}),
    ...extra,
  };
  if (jar.size) {
    headers.Cookie = [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }
  return headers;
}

function isLikelyHtml(buffer, contentType = "") {
  const head = buffer.subarray(0, 256).toString("utf8").replace(/^\uFEFF/, "").trimStart().toLowerCase();
  return (
    /text\/html|application\/xhtml/i.test(contentType) ||
    head.startsWith("<!doctype html") ||
    head.startsWith("<html") ||
    head.startsWith("<head") ||
    head.startsWith("<body")
  );
}

function isMpegTs(buffer) {
  if (buffer.length < 189 * 2) {
    return false;
  }
  return buffer[0] === 0x47 && buffer[188] === 0x47;
}

function isFlv(buffer) {
  return buffer.length >= 9 && buffer.subarray(0, 3).toString("ascii") === "FLV";
}

function isMp4(buffer) {
  return buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp";
}

function isSuccess(statusCode) {
  return statusCode >= 200 && statusCode < 300;
}

function statusReasonForHttp(statusCode) {
  if (statusCode === 401 || statusCode === 403) {
    return "access_denied";
  }
  if (statusCode === 404 || statusCode === 410) {
    return "not_found";
  }
  if (statusCode === 429) {
    return "rate_limited";
  }
  return `http_${statusCode}`;
}

function baseResult(candidate, startedAt) {
  return {
    status: "unknown",
    reason: "not_probed",
    note: "",
    checkedAt: nowIso(),
    ttfbMs: null,
    totalMs: Math.round(performance.now() - startedAt),
    httpStatus: null,
    contentType: "",
    protocol: candidate.protocol === "unsupported" ? "unsupported" : "unknown",
    resolution: "",
    bandwidth: null,
    bytesRead: 0,
    redirects: 0,
    finalHost: "",
    error: "",
  };
}

function responseMetadata(result, response) {
  result.httpStatus = response.statusCode;
  result.ttfbMs = response.ttfbMs;
  result.redirects = response.redirects;
  result.contentType = String(response.headers?.["content-type"] || "").split(";")[0].trim().toLowerCase();
  try {
    result.finalHost = new URL(response.finalUrl).host;
  } catch {
    result.finalHost = "";
  }
}

function failureResult(result, reason, error = "") {
  result.status = "offline";
  result.reason = reason;
  result.error = error;
  result.protocol = result.protocol === "unsupported" ? "unsupported" : "unknown";
  return result;
}

async function requestPart(candidate, url, options, bodyOptions = {}) {
  const startedAt = performance.now();
  const response = await fetchBuffer(url, {
    headers: buildHeaders(candidate, options.jar, bodyOptions.headers),
    timeoutMs: options.timeoutMs,
    proxyUrl: options.proxyUrl,
    allowPrivateUrls: options.allowPrivateUrls,
    maxBytes: bodyOptions.maxBytes ?? 131072,
    bodyTimeoutMs: options.timeoutMs,
  });
  const bodyMs = Math.max(1, Math.round(performance.now() - startedAt - response.ttfbMs));
  absorbCookies(response.headers["set-cookie"], options.jar);
  return {
    ...response,
    bodyMs,
    bytesPerSecond: response.bytesRead > 0 ? Math.round((response.bytesRead / bodyMs) * 1000) : 0,
  };
}

async function verifyMediaPart(candidate, url, options, extraHeaders, maxBytes = 131072) {
  const response = await requestPart(
    candidate,
    url,
    options,
    { headers: extraHeaders, maxBytes },
  );
  if (!isSuccess(response.statusCode)) {
    const error = new Error(`HTTP ${response.statusCode}`);
    error.httpStatus = response.statusCode;
    error.response = response;
    throw error;
  }
  return response;
}

async function probeHlsMedia(candidate, mediaInfo, options, context, variant = null, depth = 0) {
  if (depth > 2) {
    return {
      status: "offline",
      reason: "nested_playlist_too_deep",
    };
  }
  const method = String(mediaInfo.keyMethod || "").toUpperCase();
  const keyFormat = String(mediaInfo.keyFormat || "").toLowerCase();
  if (
    ["SAMPLE-AES", "SAMPLE-AES-CTR", "SAMPLE-AES-CENC"].includes(method) ||
    /widevine|playready|fairplay|edef8ba9|9a04f079|94ce86fb/i.test(keyFormat)
  ) {
    return {
      status: "unsupported",
      reason: "drm_protected",
      note: "该流使用 DRM 或受保护加密，当前客户端不尝试绕过。",
    };
  }

  const extraHeaders = context.referer ? { Referer: context.referer } : {};
  let cumulativeTtfbMs = context.manifestTtfbMs ?? 0;
  if (mediaInfo.keyUri && method === "AES-128") {
    const keyResponse = await verifyMediaPart(
      candidate,
      mediaInfo.keyUri,
      options,
      extraHeaders,
      4096,
    );
    if (keyResponse.bytesRead < 8 || isLikelyHtml(keyResponse.buffer, keyResponse.contentType)) {
      return {
        status: "offline",
        reason: "invalid_hls_key",
        bytesRead: keyResponse.bytesRead,
      };
    }
    cumulativeTtfbMs += keyResponse.ttfbMs;
  }

  let mapResponse = null;
  if (mediaInfo.mapUri) {
    mapResponse = await verifyMediaPart(
      candidate,
      mediaInfo.mapUri,
      options,
      { ...extraHeaders, Range: "bytes=0-98303" },
      98304,
    );
    if (
      mapResponse.bytesRead < options.minSegmentBytes ||
      isLikelyHtml(mapResponse.buffer, mapResponse.contentType)
    ) {
      return {
        status: "offline",
        reason: "invalid_init_segment",
        bytesRead: mapResponse.bytesRead,
      };
    }
    cumulativeTtfbMs += mapResponse.ttfbMs;
  }

  const segmentUrl = mediaInfo.segments[0];
  if (!segmentUrl) {
    return {
      status: "offline",
      reason: "empty_playlist",
      note: "清单可读，但没有发现媒体分片。",
    };
  }

  const segmentResponse = await verifyMediaPart(
    candidate,
    segmentUrl,
    options,
    { ...extraHeaders, Range: "bytes=0-131071" },
    131072,
  );
  const sample = segmentResponse.buffer;
  const hasUsableBinary = sample.byteLength >= options.minSegmentBytes;
  const looksHtml = isLikelyHtml(sample, segmentResponse.contentType);
  if (!hasUsableBinary || looksHtml) {
    return {
      status: "offline",
      reason: "invalid_media_segment",
      bytesRead: sample.byteLength,
      httpStatus: segmentResponse.statusCode,
      ttfbMs: segmentResponse.ttfbMs,
      totalMs: segmentResponse.totalMs,
      contentType: segmentResponse.contentType,
      finalHost: (() => {
        try {
          return new URL(segmentResponse.finalUrl).host;
        } catch {
          return "";
        }
      })(),
    };
  }

  const totalTtfbMs = cumulativeTtfbMs + segmentResponse.ttfbMs;
  const slow = totalTtfbMs > options.degradedTtfbMs;
  const result = {
    status: slow ? "degraded" : "verified",
    reason: slow ? "slow_first_response" : "segment_ok",
    note: method === "AES-128" ? "标准 AES-128 加密，可正常交给播放器处理。" : "",
    checkedAt: nowIso(),
    ttfbMs: totalTtfbMs,
    totalMs: segmentResponse.totalMs,
    httpStatus: segmentResponse.statusCode,
    contentType: segmentResponse.contentType,
    protocol: "hls",
    resolution: resolutionLabel(variant?.resolution || ""),
    bandwidth: variant?.bandwidth || null,
    bytesRead: sample.byteLength,
    bytesPerSecond: segmentResponse.bytesPerSecond,
    redirects: segmentResponse.redirects,
    finalHost: (() => {
      try {
        return new URL(segmentResponse.finalUrl).host;
      } catch {
        return "";
      }
    })(),
    error: "",
  };
  if (mapResponse) {
    result.note = [result.note, "fMP4/CMAF init segment 可读"].filter(Boolean).join(" ");
  }
  return result;
}

async function probeHls(candidate, initial, options, startedAt) {
  let text = initial.buffer.toString("utf8");
  let contentType = initial.contentType;
  let finalUrl = initial.finalUrl;
  let manifestTtfbMs = initial.ttfbMs;
  const jar = initial.jar;

  if (!text.trimStart().replace(/^\uFEFF/, "").startsWith("#EXTM3U")) {
    return failureResult(
      {
        ...baseResult(candidate, startedAt),
        ...initial.result,
      },
      "invalid_hls_manifest",
      "清单内容不以 #EXTM3U 开头",
    );
  }

  let info = extractHlsInfo(text, finalUrl);
  let variant = null;
  const errors = [];
  const resolveMediaPlaylist = async (
    playlistInfo,
    playlistUrl,
    depth,
    visited,
    variantMeta,
  ) => {
    if (!playlistInfo.isMaster) {
      return {
        info: playlistInfo,
        finalUrl: playlistUrl,
        variant: variantMeta,
        playlistChainTtfbMs: 0,
      };
    }
    if (depth > 3) {
      throw new Error("HLS 主清单嵌套超过 3 层");
    }
    const variants = chooseVariant(playlistInfo, 4);
    if (!variants.length) {
      throw new Error("HLS 主清单没有变体");
    }
    for (const currentVariant of variants) {
      if (visited.has(currentVariant.uri)) {
        continue;
      }
      try {
        const response = await verifyMediaPart(
          candidate,
          currentVariant.uri,
          { ...options, jar },
          { Referer: playlistUrl },
          2 * 1024 * 1024,
        );
        const candidateText = response.buffer.toString("utf8");
        if (!candidateText.trimStart().replace(/^\uFEFF/, "").startsWith("#EXTM3U")) {
          throw new Error("变体清单无效");
        }
        const nestedInfo = extractHlsInfo(candidateText, response.finalUrl);
        const resolved = await resolveMediaPlaylist(
          nestedInfo,
          response.finalUrl,
          depth + 1,
          new Set([...visited, currentVariant.uri]),
          currentVariant,
        );
        return {
          ...resolved,
          playlistChainTtfbMs:
            response.ttfbMs + (resolved.playlistChainTtfbMs || 0),
          contentType: response.contentType,
        };
      } catch (error) {
        errors.push(errorMessage(error));
      }
    }
    throw new Error(errors.join(" | ").slice(0, 500) || "HLS 变体全部失败");
  };

  if (info.isMaster) {
    try {
      const resolved = await resolveMediaPlaylist(info, finalUrl, 0, new Set([finalUrl]), null);
      info = resolved.info;
      finalUrl = resolved.finalUrl;
      variant = resolved.variant;
      manifestTtfbMs += resolved.playlistChainTtfbMs || 0;
      contentType = resolved.contentType || contentType;
    } catch (error) {
      errors.push(errorMessage(error));
      const result = { ...baseResult(candidate, startedAt), ...initial.result };
      const status = errors.some((item) => /HTTP 40[13]/.test(item)) ? "blocked" : "offline";
      result.status = status;
      result.reason = status === "blocked" ? "access_denied" : "variant_failed";
      result.error = errors.join(" | ").slice(0, 500);
      result.protocol = "unknown";
      return result;
    }
  }

  try {
    const mediaResult = await probeHlsMedia(
      candidate,
      info,
      { ...options, jar },
      { referer: finalUrl, manifestTtfbMs },
      variant,
    );
    return {
      ...baseResult(candidate, startedAt),
      ...initial.result,
      ...mediaResult,
      checkedAt: nowIso(),
      totalMs: Math.round(performance.now() - startedAt),
      contentType: mediaResult.contentType || contentType,
      ttfbMs: mediaResult.ttfbMs ?? manifestTtfbMs,
      redirects: initial.result.redirects,
      protocol: mediaResult.status === "unsupported" ? "hls-drm" : "hls",
      finalHost: mediaResult.finalHost || initial.result.finalHost,
    };
  } catch (error) {
    const result = {
      ...baseResult(candidate, startedAt),
      ...initial.result,
    };
    if (error.httpStatus) {
      result.httpStatus = error.httpStatus;
      result.status = [401, 403].includes(error.httpStatus) ? "blocked" : "offline";
      result.reason = statusReasonForHttp(error.httpStatus);
    } else {
      result.status = "offline";
      result.reason = classifyError(error);
    }
    result.protocol = "hls";
    result.error = errorMessage(error);
    result.totalMs = Math.round(performance.now() - startedAt);
    return result;
  }
}

export async function probeCandidate(candidate, settings = {}) {
  const startedAt = performance.now();
  const options = {
    proxyUrl: settings.proxyUrl || "",
    timeoutMs: settings.timeoutMs || 9000,
    degradedTtfbMs: settings.degradedTtfbMs || 3500,
    minSegmentBytes: settings.minSegmentBytes || 1024,
    allowPrivateUrls: Boolean(settings.allowPrivateUrls),
  };
  const result = baseResult(candidate, startedAt);

  if (!/^https?:\/\//i.test(candidate.url || "")) {
    result.status = "unsupported";
    result.reason = "unsupported_protocol";
    result.protocol = "unsupported";
    result.note = "当前只支持 HTTP(S) 的 HLS、MPEG-TS、FLV 与 MP4 流。";
    return result;
  }

  const jar = new Map();
  try {
    const initialStartedAt = performance.now();
    const response = await fetchBuffer(candidate.url, {
      headers: {
        ...buildHeaders(candidate, jar),
        Range: "bytes=0-524287",
      },
      timeoutMs: options.timeoutMs,
      proxyUrl: options.proxyUrl,
      allowPrivateUrls: options.allowPrivateUrls,
      maxBytes: 524288,
      bodyTimeoutMs: options.timeoutMs,
    });
    const bodyMs = Math.max(
      1,
      Math.round(performance.now() - initialStartedAt - response.ttfbMs),
    );
    absorbCookies(response.headers["set-cookie"], jar);
    responseMetadata(result, response);
    result.bytesRead = response.bytesRead;
    result.bytesPerSecond =
      response.bytesRead > 0 ? Math.round((response.bytesRead / bodyMs) * 1000) : 0;
    result.totalMs = Math.round(performance.now() - startedAt);

    if (!isSuccess(response.statusCode)) {
      result.status = [401, 403].includes(response.statusCode) ? "blocked" : "offline";
      result.reason = statusReasonForHttp(response.statusCode);
      result.error = `HTTP ${response.statusCode}`;
      return result;
    }

    const contentType = result.contentType;
    const textPreview = response.buffer
      .subarray(0, 1024)
      .toString("utf8")
      .replace(/^\uFEFF/, "")
      .trimStart();
    if (
      response.finalUrl.toLowerCase().includes(".m3u8") ||
      /mpegurl|m3u8/.test(contentType) ||
      textPreview.startsWith("#EXTM3U")
    ) {
      return probeHls(
        candidate,
        {
          buffer: response.buffer,
          finalUrl: response.finalUrl,
          contentType,
          ttfbMs: response.ttfbMs,
          jar,
          result: {
            ...result,
            protocol: "hls",
          },
        },
        options,
        startedAt,
      );
    }

    if (isLikelyHtml(response.buffer, contentType)) {
      result.status = "offline";
      result.reason = "html_not_stream";
      result.error = "上游返回 HTML 页面而不是媒体流";
      return result;
    }

    if (isMpegTs(response.buffer) || /video\/mp2t|video\/mpegts/i.test(contentType)) {
      if (response.bytesRead < options.minSegmentBytes) {
        result.status = "offline";
        result.reason = "empty_stream";
        return result;
      }
      result.status = result.ttfbMs > options.degradedTtfbMs ? "degraded" : "verified";
      result.reason = result.status === "degraded" ? "slow_first_response" : "mpegts_bytes_ok";
      result.protocol = "mpegts";
      return result;
    }

    if (isFlv(response.buffer) || /video\/x-flv/i.test(contentType)) {
      if (response.bytesRead < options.minSegmentBytes) {
        result.status = "offline";
        result.reason = "empty_stream";
        return result;
      }
      result.status = result.ttfbMs > options.degradedTtfbMs ? "degraded" : "verified";
      result.reason = "flv_bytes_ok";
      result.protocol = "flv";
      return result;
    }

    if (isMp4(response.buffer) || /^video\/mp4/i.test(contentType)) {
      if (response.bytesRead < options.minSegmentBytes) {
        result.status = "offline";
        result.reason = "empty_stream";
        return result;
      }
      result.status = result.ttfbMs > options.degradedTtfbMs ? "degraded" : "verified";
      result.reason = "mp4_bytes_ok";
      result.protocol = "mp4";
      return result;
    }

    result.status = "unsupported";
    result.reason = "unknown_container";
    result.protocol = "unsupported";
    result.note = "返回内容不是已识别的 HLS、MPEG-TS、FLV 或 MP4。";
    return result;
  } catch (error) {
    result.status = "offline";
    result.reason = classifyError(error);
    result.error = errorMessage(error);
    result.protocol = result.protocol === "unsupported" ? "unsupported" : "unknown";
    result.totalMs = Math.round(performance.now() - startedAt);
    return result;
  }
}

export async function probeMany(candidates, options = {}) {
  const concurrency = Math.max(1, Math.min(32, options.concurrency || 6));
  const results = new Map();
  let cursor = 0;
  let completed = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const index = cursor;
      cursor += 1;
      const candidate = candidates[index];
      const result = await probeCandidate(candidate, options);
      results.set(candidate.id, result);
      completed += 1;
      options.onProgress?.({ completed, total: candidates.length, candidate, result });
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, candidates.length)) }, () => worker()),
  );
  return results;
}
