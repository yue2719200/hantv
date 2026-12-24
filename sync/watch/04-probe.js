const BROWSER_PLAYLIST_SAMPLE_BYTES = 64 * 1024;
const BROWSER_NON_PLAYLIST_SAMPLE_BYTES = 2 * 1024;
const PROBE_PLAYING_CONCURRENCY = 2;

function playlistLines(text, truncated = false) {
  const rawLines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const limit = truncated && rawLines.length > 1 ? rawLines.length - 1 : rawLines.length;
  return rawLines.slice(0, limit).map(line=>line.trim());
}

function hasEncryptedKey(text, truncated = false) {
  const lines = playlistLines(text, truncated);
  for (const line of lines) {
    if (!line.toUpperCase().startsWith("#EXT-X-KEY:")) continue;
    const match = line.match(/METHOD=([^,\s]+)/i);
    if (match && match[1].toUpperCase() !== "NONE") return true;
  }
  return false;
}

function nextUris(text, truncated = false) {
  const lines = playlistLines(text, truncated);
  const isMaster = lines.some(line=>line.toUpperCase().startsWith("#EXT-X-STREAM-INF"));
  if (isMaster) {
    const scored = new Map();
    for (let index=0;index<lines.length;index++) {
      const attrs = lines[index];
      if (!attrs.toUpperCase().startsWith("#EXT-X-STREAM-INF")) continue;
      const bandwidth = Number(attrs.match(/(?:^|[,:])BANDWIDTH=(\d+)/i)?.[1] || 0);
      const resolution = attrs.match(/RESOLUTION=(\d+)x(\d+)/i);
      const height = Number(resolution?.[2] || 0);
      const score = height * 1_000_000_000 + Math.min(999_999_999, bandwidth);
      for (let next=index+1;next<lines.length;next++) {
        if (lines[next] && !lines[next].startsWith("#")) {
          const prev = scored.get(lines[next]);
          if (prev === undefined || score > prev) scored.set(lines[next], score);
          break;
        }
      }
    }
    return [...scored.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3).map(item=>item[0]);
  }
  const media = lines.filter(line=>line && !line.startsWith("#"));
  return media.slice(-2).reverse();
}

function nextUri(text, truncated = false) {
  return nextUris(text, truncated)[0] || "";
}

function looksLikeMedia(sample,length,text) {
  if (length<3) return false;
  if (sample[0]===70 && sample[1]===76 && sample[2]===86) return true;
  if (sample[0]===0x49 && sample[1]===0x44 && sample[2]===0x33) return true;
  if (sample[0]===0xff && (sample[1] & 0xf6)===0xf0) return true;
  if (length>=4 && sample[0]===0x1a && sample[1]===0x45 && sample[2]===0xdf && sample[3]===0xa3) return true;
  if (length>=377) {
    const maxOffset = Math.min(187, length - 377);
    for (let offset=0;offset<=maxOffset;offset++) {
      if (sample[offset]===0x47 && sample[offset+188]===0x47 && sample[offset+376]===0x47) return true;
    }
  } else if (length>=189) {
    const maxOffset = Math.min(187, length - 189);
    for (let offset=0;offset<=maxOffset;offset++) {
      if (sample[offset]===0x47 && sample[offset+188]===0x47) return true;
    }
  }
  return length>=12 && /ftyp|moof|styp/.test(text.slice(0,96));
}

function normalizeNativeProbeResult(value) {
  const state = ["ok","bad","unknown"].includes(value?.state) ? value.state : "unknown";
  return {
    state,
    ms: state==="ok" && Number.isFinite(value?.ms) ? Math.max(0,Math.round(value.ms)) : 0,
    reason: typeof value?.reason==="string" ? value.reason.slice(0,80) : "",
    source:"native",
  };
}

function finishNativeProbe(id, payload) {
  const key = Number(id);
  const pending = activeNativeProbes.get(key);
  if (!pending) return;
  activeNativeProbes.delete(key);
  clearTimeout(pending.timer);
  let result;
  try { result = normalizeNativeProbeResult(JSON.parse(payload)); }
  catch { result = {state:"unknown",reason:"本机网络检测失败",source:"native"}; }
  pending.resolve(pending.epoch===generation ? result : {cancelled:true});
}
window.liveProbeResult = finishNativeProbe;

function cancelNativeProbes() {
  for (const [id,pending] of activeNativeProbes) {
    clearTimeout(pending.timer);
    try { nativeProbeBridge?.liveProbeCancel?.(id); } catch {}
    pending.resolve({cancelled:true});
  }
  activeNativeProbes.clear();
}

function nextNativeProbeId() {
  do {
    nativeProbeSeq = nativeProbeSeq >= 2_147_000_000 ? 1 : nativeProbeSeq + 104729;
  } while (activeNativeProbes.has(nativeProbeSeq));
  return nativeProbeSeq;
}

function probeNative(url, epoch) {
  return new Promise((resolve,reject)=>{
    const id = nextNativeProbeId();
    const timer = setTimeout(()=>finishNativeProbe(
      id,
      JSON.stringify({state:"bad",reason:"检测超时"}),
    ), PROBE_TIMEOUT_MS + 1000);
    activeNativeProbes.set(id,{resolve,reject,epoch,timer});
    try {
      nativeProbeBridge.liveProbe(id,url);
    } catch (error) {
      activeNativeProbes.delete(id);
      clearTimeout(timer);
      reject(error);
    }
  });
}

async function fetchBrowserSample(target, signal) {
  const response = await fetch(target,{signal,credentials:"omit",cache:"no-store",redirect:"follow"});
  if (!response.ok) return {ok:false,state:"bad",reason:"HTTP "+response.status};
  const reader = response.body?.getReader();
  if (!reader) return {ok:false,state:"bad",reason:"未返回内容"};
  const sample = new Uint8Array(BROWSER_PLAYLIST_SAMPLE_BYTES);
  let length = 0;
  let reachedEof = false;
  let prefixChecked = false;
  let isPlaylistPrefix = false;
  while (length<sample.length) {
    const {done,value} = await reader.read();
    if (done) {
      reachedEof = true;
      break;
    }
    const chunk = value.subarray(0,sample.length-length);
    sample.set(chunk,length);
    length += chunk.length;
    if (!prefixChecked && length>=16) {
      prefixChecked = true;
      const head = new TextDecoder().decode(sample.subarray(0,16)).replace(/^\uFEFF/,"").trimStart();
      isPlaylistPrefix = head.startsWith("#");
    }
    if (prefixChecked && !isPlaylistPrefix && length>=BROWSER_NON_PLAYLIST_SAMPLE_BYTES) {
      break;
    }
  }
  reader.cancel().catch(()=>{});
  if (!length) return {ok:false,state:"bad",reason:"内容为空"};
  return {
    ok:true,
    url:response.url || target,
    sample,
    length,
    truncated:!reachedEof && length>=sample.length,
  };
}

async function probeBrowser(target, epoch) {
  const controller = new AbortController();
  activeControllers.add(controller);
  const started = performance.now();
  let timedOut = false;
  const timer = setTimeout(()=>{timedOut=true;controller.abort()},PROBE_TIMEOUT_MS);
  try {
    const inspect = async (url, depth, visited, encryptedLeaf = false) => {
      if (depth >= 5) return {state:"bad",reason:"跳转层级过多"};
      if (visited.has(url)) return {state:"bad",reason:"跳转层级循环"};
      visited.add(url);
      const fetched = await fetchBrowserSample(url, controller.signal);
      if (!fetched.ok) return {state:fetched.state,reason:fetched.reason};
      const text = new TextDecoder().decode(fetched.sample.subarray(0,fetched.length)).replace(/^\uFEFF/,"").trim();
      if (text.startsWith("#EXTM3U")) {
        const isMaster = /#EXT-X-STREAM-INF/i.test(text);
        const encrypted = !isMaster && hasEncryptedKey(text, fetched.truncated);
        const candidates = nextUris(text, fetched.truncated);
        if (!candidates.length) return {state:"bad",reason:"清单没有可播放地址"};
        let firstFailure = null;
        for (const item of candidates) {
          let next;
          try {next = new URL(item,fetched.url).href} catch {firstFailure ??= {state:"bad",reason:"清单地址无效"}; continue;}
          if (!/^https?:/i.test(next)) {firstFailure ??= {state:"bad",reason:"清单协议不支持"}; continue;}
          const child = await inspect(next, depth + 1, visited, encrypted);
          if (child.state==="ok") return child;
          firstFailure ??= child;
        }
        return firstFailure || {state:"bad",reason:"清单没有可播放地址"};
      }
      if (/<MPD[\s>]/i.test(text)) return {state:"unknown",reason:"DASH"};
      if (looksLikeMedia(fetched.sample,fetched.length,text)) {
        return {state:"ok",ms:Math.round(performance.now()-started)};
      }
      if (encryptedLeaf) return {state:"unknown",reason:"加密直播流"};
      return {state:"bad",reason:/^<(!doctype|html)/i.test(text)?"返回网页而非直播流":"内容不是直播流"};
    };
    return await inspect(target, 0, new Set(), false);
  } catch (error) {
    if (generation!==epoch) return {cancelled:true};
    if (timedOut || error?.name==="AbortError") return {state:"bad",reason:"检测超时"};
    return {state:"unknown",reason:"浏览器未能预检（跨域或网络限制）"};
  } finally {
    clearTimeout(timer);
    controller.abort();
    activeControllers.delete(controller);
  }
}

async function probe(url, epoch) {
  let target=url;
  target = runtimeConfig.routes?.[target] || target;
  if (nativeProbeBridge) {
    try { return await probeNative(target,epoch); } catch {}
  }
  const result = await probeBrowser(target,epoch);
  return result.cancelled ? result : {...result,source:"browser"};
}

function uniqueUrls() {
  return [...new Set(catalog.channels.flatMap(channel=>channel.urls))];
}

let probeState = "idle", probeCompleted = 0, probeTotal = 0;

function setProgress(completed,total) {
  probeState = "running";
  probeCompleted = completed;
  probeTotal = total;
  renderProbeStatus();
}

function renderProbeStatus() {
  const bar = el("probeBar");
  if (!bar) return;
  const text = el("probeText");
  const count = el("probeCount");
  if (probeState === "running") {
    const percent = probeTotal ? Math.round(probeCompleted/probeTotal*100) : 0;
    bar.style.width = percent+"%";
    text.textContent = t("probing");
    count.textContent = probeTotal ? probeCompleted+" / "+probeTotal : "";
    count.title = "";
    return;
  }
  if (probeState === "stopped") {
    text.textContent = t("probeStopped");
    count.textContent = t("probeKept");
    count.title = "";
    return;
  }
  if (probeState === "paused") {
    const percent = probeTotal ? Math.round(probeCompleted/probeTotal*100) : 0;
    bar.style.width = percent+"%";
    text.textContent = t("probePaused");
    count.textContent = t("probePausedDetail",{completed:probeCompleted,total:probeTotal});
    count.title = "";
    return;
  }
  const urls = uniqueUrls();
  let good = 0, bad = 0, unknown = 0;
  for (const url of urls) {
    const record = health.get(url);
    if (!isFresh(record)) continue;
    if (record.state==="ok") good++;
    else if (record.state==="bad") bad++;
    else unknown++;
  }
  probeState = good || bad || unknown ? "done" : "idle";
  text.textContent = t(probeState==="done"?"probeDone":"probeNone");
  count.textContent = urls.length ?
    t("probeSummary",{good,bad,unknown:unknown?t("probeUnknown",{n:unknown}):""}) : "";
  bar.style.width = probeState==="done" ? "100%" : "0";
  count.title = t("probeResultTitle");
}

function summarizeHealth() {
  probeState = "idle";
  renderProbeStatus();
}

function cancelProbe() {
  generation++;
  for (const controller of activeControllers) controller.abort();
  activeControllers.clear();
  cancelNativeProbes();
  probeRunning = false;
  probePromise = null;
  probeState = "stopped";
  el("retest").textContent = t("retest");
  renderProbeStatus();
  persistHealth();
}

function needsProbe(record) {
  if (!record) return true;
  if (nativeProbeBridge && record.state==="unknown" && record.source!=="native") return true;
  if (record.state==="bad") return Date.now()-record.checkedAt > BAD_RECHECK_TTL;
  return !isFresh(record);
}

const pauseTick = ms => new Promise(resolve => setTimeout(resolve, ms));

function measure(options = {}) {
  if (probePromise) return probePromise;
  const epoch = ++generation;
  const tasks = [];
  const owners = new Map();
  for (const channel of catalog.channels) {
    const priority = broadcastPriority(channel);
    for (const [index,url] of ordered(channel).entries()) {
      if (!options.force && !needsProbe(health.get(url))) continue;
      if (owners.has(url)) {
        owners.get(url).push(channel);
        continue;
      }
      owners.set(url,[channel]);
      tasks.push({channel,url,priority,index});
    }
  }
  if (!tasks.length) {
    probeRunning = false;
    el("retest").textContent = t("retest");
    summarizeHealth();
    return Promise.resolve();
  }
  const total = tasks.length;
  let completed = 0;
  let inFlight = 0;
  probeRunning = true;
  el("retest").textContent = t("stopProbe");
  setProgress(0,total);
  const query = normalizedQuery();
  const filterValue = el("filter").value;
  for (const task of tasks) {
    task.group = task.channel===current && !task.index ? 0 : task.priority<=10 ? 1 : visible(task.channel, query, filterValue) ? 2 : 3;
  }
  tasks.sort((left,right)=>left.group-right.group || left.index-right.index || left.priority-right.priority);
  let cursor = 0;
  const takeTask = () => tasks[cursor++];
  const earlySort = setTimeout(()=>{if (generation===epoch) refreshOrder()},1800);
  const worker = async () => {
    while (cursor<tasks.length && generation===epoch) {
      if (document.hidden) return;
      // Yield bandwidth and proxy connections while starting playback or during active playback.
      let yielded = 0;
      while (generation===epoch && !document.hidden && (
        (playbackConnecting && yielded < 4000) ||
        (playbackActive() && inFlight >= Math.min(PROBE_PLAYING_CONCURRENCY, PROBE_CONCURRENCY))
      )) {
        await pauseTick(250);
        yielded += 250;
      }
      if (document.hidden || generation!==epoch) return;
      const task = takeTask();
      if (!task) return;
      const {channel,url} = task;
      const previous = health.get(url);
      inFlight++;
      let result;
      try {
        result = await probe(url,epoch);
      } finally {
        inFlight--;
      }
      if (result.cancelled || generation!==epoch) return;
      if (previous===health.get(url) && url!==activeUrl) recordHealth(url,result,false);
      for (const owner of owners.get(url) || [channel]) paint(owner);
      if (el("filter").value==="good") {
        const currentQuery = normalizedQuery();
        for (const owner of owners.get(url) || []) {
          const row = buttons.get(owner);
          if (row) row.hidden = !visible(owner, currentQuery, "good");
        }
      }
      completed++;
      if (completed%10===0) {
        updateCounts();
        if (el("filter").value==="good") filterRows();
      }
      if (completed===18 || completed===40) refreshOrder();
      setProgress(completed,total);
    }
  };
  probePromise = (async()=>{
    try {
      await Promise.all(Array.from({length:Math.min(PROBE_CONCURRENCY,Math.max(1,total))},worker));
    } finally {
      clearTimeout(earlySort);
      if (generation===epoch) {
        probeRunning = false;
        probePromise = null;
        persistHealth();
        updateCounts();
        filterRows();
        refreshOrder();
        if (completed===total) summarizeHealth();
        else {
          probeState = "paused";
          probeCompleted = completed;
          probeTotal = total;
          renderProbeStatus();
        }
        el("retest").textContent = t("retest");
      }
    }
  })();
  return probePromise;
}
