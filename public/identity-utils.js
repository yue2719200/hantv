(function attachIdentityUtils(root) {
  function nameFromItem(item) {
    if (typeof item === "string") {
      return item;
    }
    if (item && typeof item === "object") {
      return item.displayName || item.name || item.rawName || item.tvgName || "";
    }
    return "";
  }

  function conflictNames(candidate) {
    const raw =
      candidate?.conflictNames ??
      candidate?.conflictingNames ??
      [];
    const items = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(/[,，;；\n]+/)
        : [];
    const seen = new Set();
    const names = [];
    for (const item of items) {
      const value = nameFromItem(item).replace(/\s+/g, " ").trim();
      if (!value) {
        continue;
      }
      const key = value.normalize("NFKC").toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(value);
      }
    }
    return names;
  }

  function hasIdentityConflict(candidate) {
    return Boolean(candidate?.identityConflict) || conflictNames(candidate).length > 0;
  }

  function isSafeFailoverCandidate(candidate) {
    return !hasIdentityConflict(candidate);
  }

  function describeIdentityConflict(candidate) {
    const names = conflictNames(candidate);
    return {
      title: "身份待确认",
      label: "同名 URL 多身份",
      names,
      summary:
        names.length > 0
          ? `同一播放地址对应的频道名称：${names.join(" / ")}`
          : "同一播放地址对应多个频道名称，当前频道归属尚未确认。",
      caution: "这条线路暂不能确定属于当前频道，不建议作为默认主线路。",
    };
  }

  root.YuauxuanIdentity = Object.freeze({
    conflictNames,
    describeIdentityConflict,
    hasIdentityConflict,
    isSafeFailoverCandidate,
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
