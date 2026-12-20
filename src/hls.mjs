export function isHlsUrl(url) {
  try {
    return /\.m3u8?(?:$|[?#])/i.test(new URL(url).pathname + new URL(url).search);
  } catch {
    return /\.m3u8?(?:$|[?#])/i.test(String(url || ""));
  }
}

export function looksLikeHls(text, contentType = "", url = "") {
  const sample = String(text || "").slice(0, 512).replace(/^\uFEFF/, "").trimStart();
  return (
    sample.startsWith("#EXTM3U") ||
    /mpegurl|m3u8/i.test(String(contentType || "")) ||
    isHlsUrl(url)
  );
}

function parseAttributeList(value) {
  const attributes = {};
  const pattern = /([A-Z0-9-]+)=("(?:[^"\\]|\\.)*"|[^,]*)/gi;
  let match;
  while ((match = pattern.exec(String(value || ""))) !== null) {
    let parsed = match[2].trim();
    if (parsed.startsWith('"') && parsed.endsWith('"')) {
      parsed = parsed.slice(1, -1);
    }
    attributes[match[1].toUpperCase()] = parsed;
  }
  return attributes;
}

export function resolveHlsUri(uri, baseUrl) {
  const value = String(uri || "").trim();
  if (!value || value.startsWith("data:") || value.startsWith("skd:")) {
    return value;
  }
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return value;
  }
}

export function extractHlsInfo(text, baseUrl) {
  const lines = String(text || "").split(/\r?\n/);
  const variants = [];
  const segments = [];
  const media = [];
  let pendingVariant = null;
  let mapUri = "";
  let keyUri = "";
  let keyMethod = "";
  let keyFormat = "";
  let targetDuration = 0;
  let endList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const attributes = parseAttributeList(line.slice("#EXT-X-STREAM-INF:".length));
      pendingVariant = {
        bandwidth: Number.parseInt(attributes.BANDWIDTH || attributes["AVERAGE-BANDWIDTH"] || "0", 10) || 0,
        resolution: attributes.RESOLUTION || "",
        codecs: attributes.CODECS || "",
        attributes,
      };
      continue;
    }
    if (line.startsWith("#EXT-X-MEDIA:")) {
      const attributes = parseAttributeList(line.slice("#EXT-X-MEDIA:".length));
      if (attributes.URI) {
        media.push({
          type: attributes.TYPE || "",
          groupId: attributes["GROUP-ID"] || "",
          name: attributes.NAME || "",
          uri: resolveHlsUri(attributes.URI, baseUrl),
          attributes,
        });
      }
      continue;
    }
    if (line.startsWith("#EXT-X-MAP:")) {
      const attributes = parseAttributeList(line.slice("#EXT-X-MAP:".length));
      if (attributes.URI) {
        mapUri = resolveHlsUri(attributes.URI, baseUrl);
      }
      continue;
    }
    if (line.startsWith("#EXT-X-KEY:")) {
      const attributes = parseAttributeList(line.slice("#EXT-X-KEY:".length));
      keyMethod = String(attributes.METHOD || "").toUpperCase();
      keyFormat = attributes.KEYFORMAT || "";
      if (attributes.URI && keyMethod && keyMethod !== "NONE") {
        keyUri = resolveHlsUri(attributes.URI, baseUrl);
      }
      continue;
    }
    if (line.startsWith("#EXT-X-TARGETDURATION:")) {
      targetDuration = Number.parseFloat(line.slice("#EXT-X-TARGETDURATION:".length)) || 0;
      continue;
    }
    if (line === "#EXT-X-ENDLIST") {
      endList = true;
      continue;
    }
    if (line.startsWith("#")) {
      continue;
    }

    const resolved = resolveHlsUri(line, baseUrl);
    if (!resolved) {
      continue;
    }
    if (pendingVariant) {
      variants.push({ ...pendingVariant, uri: resolved });
      pendingVariant = null;
    } else {
      segments.push(resolved);
    }
  }

  return {
    isMaster: variants.length > 0,
    isMedia: segments.length > 0 || targetDuration > 0 || keyMethod !== "",
    variants,
    segments,
    media,
    mapUri,
    keyUri,
    keyMethod,
    keyFormat,
    targetDuration,
    endList,
  };
}

export function chooseVariant(info, limit = 4) {
  return [...info.variants]
    .sort((left, right) => {
      const leftHeight = Number.parseInt(String(left.resolution).split("x")[1] || "0", 10) || 0;
      const rightHeight = Number.parseInt(String(right.resolution).split("x")[1] || "0", 10) || 0;
      if (rightHeight !== leftHeight) {
        return rightHeight - leftHeight;
      }
      return right.bandwidth - left.bandwidth;
    })
    .slice(0, limit);
}

export function rewriteHlsManifest(text, baseUrl, transformUri) {
  const transform = (uri) => {
    const resolved = resolveHlsUri(uri, baseUrl);
    if (!resolved || resolved.startsWith("data:") || resolved.startsWith("skd:")) {
      return resolved;
    }
    if (!/^https?:\/\//i.test(resolved)) {
      return resolved;
    }
    return transformUri(resolved);
  };

  const output = [];
  let expectVariantUri = false;
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      expectVariantUri = true;
      output.push(rawLine);
      continue;
    }
    if (line.startsWith("#") && line.includes('URI="')) {
      output.push(
        rawLine.replace(/URI="([^"]*)"/g, (_match, uri) => `URI="${transform(uri)}"`),
      );
      continue;
    }
    if (line && !line.startsWith("#")) {
      output.push(expectVariantUri || !line.startsWith("#") ? transform(line) : line);
      expectVariantUri = false;
      continue;
    }
    output.push(rawLine);
  }
  return `${output.join("\n").replace(/\n+$/, "")}\n`;
}

export function resolutionLabel(resolution) {
  if (!resolution) {
    return "";
  }
  const match = String(resolution).match(/^(\d+)x(\d+)$/i);
  if (!match) {
    return String(resolution);
  }
  return `${match[2]}p`;
}
