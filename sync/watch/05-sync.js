function validUrlRules(rules) {
  if (rules === undefined) return [];
  if (!Array.isArray(rules) || rules.length > 128) return null;
  const cleaned = [];
  for (const rule of rules) {
    if (!rule || typeof rule !== "object" || typeof rule.host !== "string" || !rule.host.trim()) return null;
    const hasPath = ["pathname", "pathnamePrefix", "pathnameSuffix"].some(
      key => typeof rule[key] === "string" && rule[key].length > 0,
    );
    if (!hasPath) return null;
    cleaned.push(rule);
  }
  return cleaned;
}

function activeUrlRulesFor(data) {
  const fromData = validUrlRules(data?.urlRules);
  if (fromData === null) return null;
  if (fromData.length) return fromData;
  const fromCatalog = validUrlRules(catalog?.urlRules);
  if (fromCatalog?.length) return fromCatalog;
  const fromSeed = validUrlRules(seed?.urlRules);
  if (fromSeed?.length) return fromSeed;
  const fromPolicy = typeof sourcePolicy === "object" && sourcePolicy ? validUrlRules(sourcePolicy.urlRules) : [];
  return fromPolicy?.length ? fromPolicy : [];
}

function apply(data, cloud = false, deferWhilePlaying = false) {
  const effectiveRules = activeUrlRulesFor(data);
  if (effectiveRules === null || data.schema!==1 || !Number.isSafeInteger(data.created) || !Array.isArray(data.channels) ||
    data.channels.length<30 || data.channels.length>2000 || data.channels.some(channel=>
      typeof channel.displayName!=="string" || typeof channel.replay!=="boolean" || !Array.isArray(channel.urls) ||
      channel.urls.length>32 || (!channel.urls.length && channel.pending!==true) ||
      channel.urls.some(url=>!supportedUrl(url, effectiveRules))))
    throw Error("频道表格式无效");
  data = {...data,channels:liveChannels(data.channels)};
  if (!data.channels.length) throw Error("没有直播频道");
  if (cloud && data.revision!==4 && catalog.revision===4) return setNote("cloudOld");
  if (cloud && data.created<=catalog.created) return setNote("localLatest");
  if (cloud && data.channels.length<catalog.channels.length*0.65) throw Error("频道数量异常，保留旧表");
  const byName = new Map(catalog.channels.map(channel=>[keyOf(channel),channel]));
  if (data.channels.length===byName.size && data.channels.every(channel=>{
    const old = byName.get(keyOf(channel));
    return old && old.pending===channel.pending && old.urls.length===channel.urls.length &&
      old.urls.every((url,index)=>url===channel.urls[index]);
  })) {
    if (data.created>catalog.created) {
      catalog.created = data.created;
      saveSetting("catalog",catalog);
    }
    return;
  }
  if (deferWhilePlaying && playbackActive()) {
    deferredCatalog = data;
    return;
  }
  const oldKey = current ? keyOf(current) : lastChannelKey;
  const playingUrl = activeUrl;
  const wasPlaying = Boolean(player || video.currentSrc);
  catalog = data;
  rankCatalog();
  const saved = saveSetting("catalog",data);
  draw();
  const replacement = data.channels.find(channel=>keyOf(channel)===oldKey) || startupChannel();
  if (replacement) {
    if (wasPlaying && playingUrl && replacement.urls.includes(playingUrl)) {
      current = replacement;
      activeUrl = playingUrl;
      updateChannelMeta();
      renderLines();
      paint(current);
      syncLineSelect(playingUrl);
    } else {
      if (wasPlaying) play([]);
      choose(replacement,false);
      if (wasPlaying) setStatus("tableUpdatedReplay");
    }
  }
  updateCounts();
  filterRows();
  setNote(saved?"tableUpdated":"updatedNotSaved");
  if (probePromise) cancelProbe();
  measure();
}

const SYNC_VISIBILITY_COOLDOWN_MS = 60 * 1000;
let lastSyncSuccessAt = 0;

function sync(pair) {
  if (!pair) return Promise.resolve(false);
  if (syncPromise) return syncPromise;
  syncing = true;
  el("pair").disabled = true;
  syncPromise = (async()=>{
    try {
      if (!/^https:\/\/[a-z0-9.-]+$/i.test(pair.host)||!/^([a-f0-9]{24})$/.test(pair.code)) {
        throw Error("检查中转地址和配对码");
      }
      if (!globalThis.crypto?.subtle) throw Error("当前页面无法使用加密同步");
      const response = await fetch(pair.host+"/tv",{cache:"no-store",signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw Error("未获取到云端频道表");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length>1048576) throw Error("频道表过大");
      const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(pair.code));
      const key = await crypto.subtle.importKey("raw",digest,"AES-GCM",false,["decrypt"]);
      const plain = await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},key,bytes.slice(12));
      apply(JSON.parse(new TextDecoder().decode(plain)),true,true);
      pairing = pair;
      saveSetting("pair",pair);
      lastSyncSuccessAt = Date.now();
      setNote("cloudSynced",{time:new Date().toLocaleString(locale())});
      return true;
    } catch (error) {
      setNote("syncFailedKeep",{detail:localizeReason(error?.message||"网络错误")});
      return false;
    } finally {
      syncing = false;
      el("pair").disabled = false;
      syncPromise = null;
    }
  })();
  return syncPromise;
}

function configureOwner() {
  const owner = runtimeConfig.owner;
  if (!owner) return;
  el("host").readOnly = true;
  el("code").readOnly = true;
  el("pair").textContent = t("readCloud");
  el("forget").hidden = true;
  el("refresh").textContent = t("updateUpload");
  if (!el("showKey")) {
    const tools = document.createElement("div");
    tools.className = "action-row";
    const showKey = document.createElement("button");
    showKey.id = "showKey";
    showKey.type = "button";
    showKey.dataset.i18n = "showKey";
    showKey.textContent = t("showKey");
    tools.append(showKey);
    const privateNote = document.createElement("p");
    const noteText = document.createElement("span");
    noteText.dataset.i18n = "privateNote";
    noteText.textContent = t("privateNote");
    const paired = document.createElement("a");
    paired.id = "paired";
    paired.target = "_blank";
    paired.rel = "noopener noreferrer";
    paired.dataset.i18n = "openPaired";
    paired.textContent = t("openPaired");
    privateNote.append(noteText,paired);
    el("note").before(tools,privateNote);
  }
  el("showKey").onclick = ()=>{
    el("code").type = el("code").type==="password" ? "text" : "password";
  };
  el("paired").href = owner.host+"/#pair="+owner.code;
}
