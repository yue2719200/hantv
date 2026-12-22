function readHealth() {
  const saved = readSetting("health", {});
  const cutoff = Date.now() - HEALTH_MAX_AGE;
  const result = new Map();
  if (!saved || typeof saved !== "object") return result;
  for (const [url, record] of Object.entries(saved)) {
    if (!record || !["ok","bad","unknown"].includes(record.state) ||
        !Number.isFinite(record.checkedAt) || record.checkedAt < cutoff) continue;
    if (record.state==="bad" && isLegacyPlaybackReason(record.reason)) continue;
    result.set(url, {
      state: record.state,
      ms: Number.isFinite(record.ms) ? Math.max(0, Math.round(record.ms)) : 0,
      reason: typeof record.reason === "string" ? record.reason.slice(0, 80) : "",
      source: typeof record.source === "string" ? record.source.slice(0, 12) : "",
      checkedAt: record.checkedAt,
    });
  }
  return result;
}

function selectInitialCatalog(cached, bundled) {
  const validCached = Boolean(cached?.revision===4 && Array.isArray(cached.channels) && cached.channels.length);
  const validSeed = Boolean(bundled && Array.isArray(bundled.channels) && bundled.channels.length);
  const seedCreated = Number(bundled?.created) || 0;
  const cachedCreated = Number(cached?.created) || 0;
  if (validSeed && (!validCached || seedCreated > cachedCreated)) {
    return {catalog:bundled, fromSeed:true, upgraded:validCached && seedCreated > cachedCreated};
  }
  if (validCached) return {catalog:cached, fromSeed:false, upgraded:false};
  return {catalog:bundled || {schema:1,revision:4,created:0,channels:[]}, fromSeed:true, upgraded:false};
}

const cached = readSetting("catalog",null);
const initialSelection = selectInitialCatalog(cached, seed);
let catalog = initialSelection.catalog;
if (initialSelection.upgraded) {
  saveSetting("catalog", catalog);
} else if (!initialSelection.fromSeed && catalog===cached) {
  const channels = liveChannels(cached.channels);
  if (!channels.length && seed) catalog = seed;
  else if (channels.length!==cached.channels.length) {
    catalog = {...cached,channels};
    saveSetting("catalog",catalog);
  }
}
let pairing = readSetting("pair",null);
if (runtimeConfig.owner && /^https:\/\/[a-z0-9.-]+$/i.test(runtimeConfig.owner.host||"") &&
    /^[a-f0-9]{24}$/.test(runtimeConfig.owner.code||"")) {
  pairing = {host:runtimeConfig.owner.host,code:runtimeConfig.owner.code};
}
let current, player, timeout, run = 0, generation = 0;
let syncing = false, syncPromise = null, probePromise = null;
let probeRunning = false, activeUrl = null, playbackConnecting = false;
let deferredCatalog = null;
let resolveController = null;
let currentLevels = [];

const savedFavorites = readSetting("favorites",[]);
const favorites = new Set(Array.isArray(savedFavorites) ? savedFavorites : []);
const savedLastGood = readSetting("lastGood",{});
const lastGood = savedLastGood && typeof savedLastGood === "object" ? {...savedLastGood} : {};
let lastChannelKey = readSetting("lastChannel","");
const health = readHealth();
const buttons = new Map();
const activeControllers = new Set();
const nativeProbeBridge = typeof window.AndroidTV?.liveProbe === "function" ? window.AndroidTV : null;
const activeNativeProbes = new Map();
let nativeProbeSeq = 1 + Math.floor(Math.random() * 1_000_000_000);
let healthDirty = 0;

const keyOf = channel => channel.displayName + "/" + channel.replay;
function rememberPlaybackChannel(channel) {
  if (!channel) return;
  const key = keyOf(channel);
  if (key === lastChannelKey) return;
  lastChannelKey = key;
  saveSetting("lastChannel",key);
}
function startupChannel() {
  return catalog.channels.find(channel=>keyOf(channel)===lastChannelKey) || catalog.channels[0];
}
const isFresh = record => Boolean(record && Date.now() - record.checkedAt <= HEALTH_TTL);
const hasResponse = channel => channel.urls.some(url=>{
  const record = health.get(url);
  return record?.state==="ok" && isFresh(record);
});
let browsing = false;
for (const eventName of ["keydown","pointerdown","wheel","touchstart"]) {
  document.addEventListener(eventName,()=>{browsing=true},{capture:true,passive:true,once:true});
}

function rankCatalog() {
  const sorted = rankedLive(catalog.channels,health,Date.now()-HEALTH_TTL);
  if (sorted.every((channel,index)=>channel===catalog.channels[index])) return false;
  catalog.channels = sorted;
  return true;
}

function refreshOrder() {
  if (browsing || playbackActive() || el("panel").open || !rankCatalog()) return;
  const first = catalog.channels[0];
  if (!first) return;
  const fragment = document.createDocumentFragment();
  const orderedButtons = catalog.channels.map((channel,index)=>{
    const row = buttons.get(channel);
    row.firstChild.textContent = String(index+1).padStart(3,"0");
    fragment.append(row);
    return [channel,row];
  });
  buttons.clear();
  for (const [channel,row] of orderedButtons) buttons.set(channel,row);
  el("rows").append(fragment);
  el("rows").scrollTop = 0;
  choose(first,false);
  if (tvMode) focusCurrentRow();
}

function applyLanguage() {
  if (guideMode) updateGuideClock();
  document.documentElement.lang = language === "ko" ? "ko" : "zh-CN";
  document.title = t("title");
  document.querySelectorAll("[data-i18n]").forEach(node => {
    node.textContent = t(node.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(node => {
    node.placeholder = t(node.getAttribute("data-i18n-placeholder"));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach(node => {
    node.setAttribute("aria-label", t(node.getAttribute("data-i18n-aria")));
  });
  if (el("lang")) el("lang").value = language;
  el("settings").textContent = runtimeConfig.desktop || window.AndroidTV ? t("settings") : t("sync");
  el("refresh").textContent = runtimeConfig.owner ? t("updateUpload") : t("refreshSources");
  el("pair").textContent = runtimeConfig.owner ? t("readCloud") : t("connectSync");
  el("retest").textContent = probeRunning ? t("stopProbe") : t("retest");
  if (el("android-section")) el("android-section").hidden = !window.AndroidTV;
  updateCounts();
  if (buttons.size) {
    const focused = current && document.activeElement === buttons.get(current) ? current : null;
    draw();
    if (current) {
      updateChannelMeta();
      renderLines();
      paint(current);
    }
    filterRows();
    if (focused) buttons.get(focused)?.focus({preventScroll:true});
  }
  renderProbeStatus();
  renderStatus();
  renderNote();
  if (!el("start").hidden) el("start").textContent = t(startState.key,startState.vars);
  if (!el("quality-wrap").hidden && currentLevels.length) {
    const selectedQuality = el("quality").value;
    populateQuality(currentLevels);
    el("quality").value = selectedQuality;
  }
  updateFullscreenLabel();
}

function persistHealth() {
  const cutoff = Date.now() - HEALTH_MAX_AGE;
  const entries = [...health.entries()]
    .filter(([,record])=>record.checkedAt>=cutoff)
    .sort((left,right)=>right[1].checkedAt-left[1].checkedAt)
    .slice(0,HEALTH_MAX_ITEMS);
  health.clear();
  for (const [url,record] of entries) health.set(url,record);
  saveSetting("health",Object.fromEntries(entries));
  healthDirty = 0;
}

function recordHealth(url, result, save = true) {
  const previous = health.get(url);
  if (result.state==="unknown" && previous?.state==="ok" && isFresh(previous)) return;
  health.set(url,{
    state:result.state,
    ms:Number.isFinite(result.ms) ? Math.max(0,Math.round(result.ms)) : 0,
    reason:typeof result.reason === "string" ? result.reason.slice(0,80) : "",
    source:result.source==="native" || result.source==="browser" ? result.source : "",
    checkedAt:Date.now(),
  });
  healthDirty++;
  if (save || healthDirty>=24) persistHealth();
  if (save) updateCounts();
}

function lineState(record) {
  if (!record) return t("lineUnchecked");
  if (!isFresh(record)) {
    const minutes = Math.max(1,Math.round((Date.now()-record.checkedAt)/60000));
    if (record.state==="ok") return t("lineStaleOk",{ms:formatMs(record.ms),minutes});
    if (record.state==="unknown") return t("lineStaleUnknown",{minutes});
    return t("lineStaleBad",{minutes,reason:record.reason?" · "+localizeReason(record.reason):""});
  }
  if (record.state==="ok") return (record.ms>=3500?t("lineSlow"):t("lineAvailable"))+" · "+formatMs(record.ms);
  if (record.state==="unknown") return t("lineUnknown");
  return t("lineUnavailable")+(record.reason?" · "+localizeReason(record.reason):"");
}

function healthSummary(channel) {
  if (!channel.urls.length) {
    return {cls:"unknown",text:t("waitUpdate"),title:t("waitAddressTitle"),knownGood:false};
  }
  const records = channel.urls.map(url=>health.get(url));
  const fresh = records.filter(record=>isFresh(record));
  const stale = records.filter(record=>record && !isFresh(record));
  const freshGood = fresh.filter(record=>record.state==="ok" && record.ms<3500).sort((a,b)=>a.ms-b.ms);
  const freshSlow = fresh.filter(record=>record.state==="ok" && record.ms>=3500).sort((a,b)=>a.ms-b.ms);
  const staleGood = stale.filter(record=>record.state==="ok").sort((a,b)=>a.ms-b.ms);
  const unknownFresh = fresh.filter(record=>record.state==="unknown");
  const unchecked = records.filter(record=>!record);
  const freshBad = fresh.filter(record=>record.state==="bad");
  const staleUnknown = stale.filter(record=>record.state==="unknown");
  const staleBad = stale.filter(record=>record.state==="bad");
  const title = channel.urls.map((url,index)=>t("lineTitle",{n:index+1,state:lineState(health.get(url))})).join("\n");
  const knownGood = freshGood.length+freshSlow.length>0;
  if (freshGood.length) return {
    cls:"good",text:(freshGood.length>1?t("healthGoodMany",{n:freshGood.length}):t("lineAvailable"))+" · "+formatMs(freshGood[0].ms),
    title,knownGood
  };
  if (freshSlow.length) return {
    cls:"slow",text:(freshSlow.length>1?t("healthSlowMany",{n:freshSlow.length}):t("lineSlow"))+" · "+formatMs(freshSlow[0].ms),
    title,knownGood
  };
  if (staleGood.length) return {
    cls:"stale",text:t("healthStaleGood",{ms:formatMs(staleGood[0].ms)}),title,knownGood
  };
  if (unknownFresh.length) return {cls:"unknown",text:t("healthTry"),title,knownGood};
  if (unchecked.length) return {cls:"unknown",text:t("healthUntested"),title,knownGood};
  if (freshBad.length) return {cls:"bad",text:freshBad.length>1?t("healthBadMany",{n:freshBad.length}):t("lineUnavailable"),title,knownGood};
  if (staleUnknown.length) return {cls:"stale",text:t("healthStaleTry"),title,knownGood};
  if (staleBad.length) return {cls:"stale",text:t("healthStaleBad"),title,knownGood};
  return {cls:"unknown",text:t("healthUntested"),title,knownGood};
}

function hasRegion(channel) {
  return Boolean(regions[channel.displayName]);
}
function normalizedQuery() {
  return el("query").value.toLowerCase().replace(/\s/g,"");
}
function visible(channel, query = normalizedQuery(), filterValue = el("filter").value) {
  const region = regions[channel.displayName] || "";
  if (query && !(channel.displayName+region+regionName(region)).toLowerCase().replace(/\s/g,"").includes(query)) return false;
  switch (filterValue) {
    case "region":return hasRegion(channel);
    case "fav":return favorites.has(keyOf(channel));
    case "major":return broadcastPriority(channel)<=10;
    case "good":return hasResponse(channel);
    default:return true;
  }
}

function candidateScore(channel,url,index) {
  const record = health.get(url);
  const fresh = isFresh(record);
  const preferred = lastGood[keyOf(channel)] === url;
  let rank = 5;
  if (preferred && fresh && record.state==="ok") rank = 0;
  else if (fresh && record.state==="ok" && record.ms<3500) rank = 1;
  else if (record?.state==="ok") rank = 2;
  else if (fresh && record.state==="unknown") rank = 3;
  else if (!record) rank = 4;
  else if (fresh && record.state==="bad") rank = 6;
  else if (record.state==="unknown") rank = 5;
  else rank = 7;
  return {rank,ms:record?.state==="ok"?record.ms:Number.MAX_SAFE_INTEGER,index};
}

function ordered(channel, selectedIndex = null) {
  const entries = channel.urls.map((url,index)=>({url,...candidateScore(channel,url,index)}));
  entries.sort((left,right)=>left.rank-right.rank || left.ms-right.ms || left.index-right.index);
  if (Number.isInteger(selectedIndex) && entries.some(item=>item.index===selectedIndex)) {
    const selected = entries.splice(entries.findIndex(item=>item.index===selectedIndex),1)[0];
    entries.unshift(selected);
  }
  return entries.map(item=>item.url);
}

function updateCounts() {
  const channels = catalog.channels;
  const counts = {
    "":channels.length,
    major:channels.filter(channel=>broadcastPriority(channel)<=10).length,
    region:channels.filter(hasRegion).length,
    fav:channels.filter(channel=>favorites.has(keyOf(channel))).length,
    good:channels.filter(hasResponse).length,
  };
  const labels = {"":t("filterAll"),major:t("filterMajor"),region:t("filterRegion"),fav:t("filterFav"),good:t("filterGood")};
  for (const option of el("filter").options) {
    option.dataset.count = counts[option.value];
    option.textContent = labels[option.value];
  }
  if (guideMode) updateGuideLabels();
}

function paint(channel) {
  const row = buttons.get(channel);
  if (!row) return;
  const active = Boolean(current && keyOf(current)===keyOf(channel));
  row.setAttribute("aria-current",String(active));
  if (guideMode) row.classList.toggle("saved",favorites.has(keyOf(channel)));
  const summary = healthSummary(channel);
  const healthNode = row.querySelector(".station-health");
  healthNode.className = "station-health "+summary.cls;
  healthNode.querySelector(".health-text").textContent = guideMode ? summary.text.split(" · ").pop() : summary.text;
  healthNode.title = summary.title;
  const region = regionName(regions[channel.displayName]);
  row.setAttribute("aria-label", t("ariaChannel",{
    name:channel.displayName,
    region:region?t("ariaRegion",{region}):"",
    kind:channel.replay?t("kindReplay"):t("kindLive"),
    lines:channel.urls.length?t("ariaLines",{n:channel.urls.length}):t("ariaWait"),
    health:summary.text,
  }));
}

function draw() {
  const previous = guideMode && [...buttons].find(([,row])=>row===document.activeElement)?.[0];
  const fragment = document.createDocumentFragment();
  buttons.clear();
  catalog.channels.forEach((channel,index)=>{
    const row = document.createElement("button");
    row.type = "button";
    row.className = "station";
    const number = document.createElement("span");
    number.className = "station-index";
    number.textContent = String(index+1).padStart(3,"0");
    const copy = document.createElement("span");
    copy.className = "station-copy";
    const name = document.createElement("span");
    name.className = "station-name";
    name.textContent = channel.displayName;
    const sub = document.createElement("span");
    sub.className = "station-sub";
    sub.textContent = regionName(regions[channel.displayName]);
    copy.append(name,sub);
    const status = document.createElement("span");
    status.className = "station-health unknown";
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.setAttribute("aria-hidden","true");
    const statusText = document.createElement("span");
    statusText.className = "health-text";
    status.append(dot,statusText);
    const lines = document.createElement("span");
    lines.className = "station-lines";
    lines.textContent = channel.urls.length ? t("linesCount",{n:channel.urls.length}) : t("waitUpdate");
    if (language==="ko" && channel.urls.length) lines.textContent = channel.urls.length+"개";
    row.append(number,copy,status,lines);
    row.onclick = ()=>choose(channel,true);
    if (guideMode) row.onfocus = ()=>{
      guideRow = row;
      if (channel!==current && !playbackActive()) {
        choose(channel,false);
        setStatus("defaultStatus");
      }
    };
    buttons.set(channel,row);
    paint(channel);
    fragment.append(row);
  });
  el("rows").replaceChildren(fragment);
  updateCounts();
  filterRows();
  if (previous) {
    const next = catalog.channels.find(channel=>keyOf(channel)===keyOf(previous));
    focusRow(buttons.get(next));
  }
  el("hint").textContent = (catalog.created ? new Date(catalog.created).toLocaleString(locale()) : t("hintBuiltIn")) +
    " · "+t("hintChannels",{n:catalog.channels.length});
}

function filterRows() {
  let count = 0;
  const query = normalizedQuery();
  const filterValue = el("filter").value;
  for (const [channel,row] of buttons) {
    const show = visible(channel, query, filterValue);
    row.hidden = !show;
    if (show) count++;
  }
  el("empty").hidden = count!==0 || catalog.channels.length===0;
  el("count").textContent = count===catalog.channels.length ?
    t("countAll",{n:catalog.channels.length}) : t("countFiltered",{n:count,total:catalog.channels.length});
  if (guideMode) {
    updateGuideLabels();
    if (document.activeElement?.classList.contains("station") && document.activeElement.hidden) focusGuideList();
  }
}

function updateChannelMeta() {
  if (!current) return;
  const region = regionName(regions[current.displayName]);
  const parts = [region,t("liveLabel")];
  if (!current.urls.length) parts.push(t("waitingTemp"));
  el("title").textContent = current.displayName;
  el("channel-meta").textContent = parts.filter(Boolean).join(" · ");
  const favorite = favorites.has(keyOf(current));
  el("star").textContent = favorite ? t("favorited") : t("favorite");
  el("star").setAttribute("aria-pressed",String(favorite));
}

function renderLines() {
  if (!current) return;
  const select = el("line");
  const activeIndex = activeUrl ? current.urls.indexOf(activeUrl) : -1;
  select.replaceChildren(new Option(t("autoBest"),""));
  current.urls.forEach((url,index)=>{
    const record = health.get(url);
    const prefix = t("line")+" "+(index+1)+" · ";
    const summary = lineState(record);
    select.add(new Option(prefix+summary,String(index)));
  });
  select.value = activeIndex>=0 ? String(activeIndex) : "";
}

function syncLineSelect(url) {
  if (!current) return;
  const index = current.urls.indexOf(url);
  el("line").value = index>=0 ? String(index) : "";
}

function resetQuality() {
  currentLevels = [];
  el("quality").replaceChildren();
  el("quality-wrap").hidden = true;
}

function populateQuality(levels) {
  currentLevels = Array.isArray(levels) ? levels : [];
  const select = el("quality");
  select.replaceChildren(new Option(t("auto"),"-1"));
  currentLevels.forEach((level,index)=>{
    const height = level.height ? level.height+"p" : (language==="ko" ? "레벨 " : "档位 ")+(index+1);
    const bitrate = level.bitrate ? " · "+Math.round(level.bitrate/1000)+" kbps" : "";
    select.add(new Option(height+bitrate,String(index)));
  });
  el("quality-wrap").hidden = currentLevels.length<=1;
}
