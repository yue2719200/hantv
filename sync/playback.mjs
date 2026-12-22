const PLAYLIST_SAMPLE_BYTES = 64 * 1024;
const LEGACY_PLAYBACK_REASONS = new Set([
  "格式不支持",
  "网络错误",
  "播放失败",
  "无法开始播放",
]);

function playlistKind(text) {
  const normalized = text.replace(/^\uFEFF/, "").trimStart();
  if (!normalized.startsWith("#EXTM3U")) return "other";
  return normalized.includes("#EXT-X-STREAM-INF") ? "master" : "media";
}

export function bestPlaylistUri(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim());
  let best = null;
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].startsWith("#EXT-X-STREAM-INF")) continue;
    const attributes = lines[index];
    const bandwidth = Number(attributes.match(/(?:^|[,:])BANDWIDTH=(\d+)/i)?.[1] || 0);
    const resolution = attributes.match(/RESOLUTION=(\d+)x(\d+)/i);
    const height = Number(resolution?.[2] || 0);
    let uri = "";
    for (let next = index + 1; next < lines.length; next++) {
      if (lines[next] && !lines[next].startsWith("#")) {
        uri = lines[next];
        break;
      }
    }
    if (!uri) continue;
    const score = height * 1_000_000_000 + bandwidth;
    if (!best || score > best.score) best = {uri, score};
  }
  return best?.uri || "";
}

async function readSample(response) {
  if (!response.body?.getReader) {
    return (await response.text()).slice(0, PLAYLIST_SAMPLE_BYTES);
  }
  const reader = response.body.getReader();
  const parts = [];
  let length = 0;
  try {
    while (length < PLAYLIST_SAMPLE_BYTES) {
      const {done, value} = await reader.read();
      if (done) break;
      const part = value.subarray(0, PLAYLIST_SAMPLE_BYTES - length);
      parts.push(part);
      length += part.length;
      if (length >= 512 && parts[0]?.[0] !== 35 && parts[0]?.[0] !== 0xef) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const combined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }
  return new TextDecoder().decode(combined).trimStart();
}

export async function resolvePlaybackSource(initialUrl, {
  fetchImpl = fetch,
  signal,
  maxDepth = 4,
} = {}) {
  const inspect = async (url, depth) => {
    if (depth > maxDepth) {
      return {kind: "error", url, error: "清单嵌套层级过多"};
    }
    let response;
    try {
      response = await fetchImpl(url, {
        signal,
        credentials: "omit",
        cache: "no-store",
        redirect: "follow",
      });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      return {kind: "unknown", url};
    }
    const base = response.url || url;
    if (!response.ok) {
      return {kind: "error", url: base, error: "HTTP " + response.status};
    }
    let text;
    try {
      text = await readSample(response);
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      return {kind: "unknown", url: base};
    }
    const kind = playlistKind(text);
    if (kind === "media") return {kind, url: base};
    if (kind !== "master") {
      return {kind: "error", url: base, error: "返回内容不是 HLS 清单"};
    }
    const variant = bestPlaylistUri(text);
    if (!variant) {
      return {kind: "error", url: base, error: "清单没有可播放地址"};
    }
    let next;
    try {
      next = new URL(variant, base).href;
    } catch {
      return {kind: "error", url: base, error: "清单地址无效"};
    }
    if (!/^https?:/i.test(next)) {
      return {kind: "error", url: base, error: "清单协议不支持"};
    }
    const child = await inspect(next, depth + 1);
    if (child.kind === "master") {
      return {kind: "master", url: base, flatUrl: child.flatUrl || child.url};
    }
    if (child.kind === "media") {
      return {kind: "master", url: base, flatUrl: null};
    }
    return {kind: "master", url: base, flatUrl: null, warning: child.error};
  };

  const result = await inspect(initialUrl, 0);
  if (result.kind === "media") return {url: result.url};
  if (result.kind === "master" && result.flatUrl) {
    return {url: new URL(result.flatUrl, result.url).href};
  }
  if (result.kind === "error") return {url: initialUrl, error: result.error};
  return {url: initialUrl};
}

export function playbackErrorText(data) {
  const responseCode = Number(data?.response?.code ?? data?.response?.status);
  if (Number.isFinite(responseCode) && responseCode >= 400) {
    return "HTTP " + responseCode;
  }
  const details = String(data?.details || "");
  if (/timeout/i.test(details)) return "连接超时";
  if (/ParsingError|EmptyError/i.test(details)) return "清单格式无效";
  if (data?.type === "networkError") return "网络请求失败（跨域或连接受限）";
  if (data?.type === "mediaError") return "视频解码或播放失败";
  return "直播流播放失败";
}

export function nativePlaybackErrorText(code) {
  return ({
    1: "播放被中止",
    2: "网络请求失败",
    3: "视频解码失败",
    4: "内置播放器无法解码或请求受限",
  })[code] || "播放失败";
}

export function isLegacyPlaybackReason(reason) {
  return LEGACY_PLAYBACK_REASONS.has(reason);
}
