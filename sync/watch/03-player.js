const apkPlayer = typeof window.AndroidTV?.liveStart === "function";
const deck = el("deck");
let hideTimer, hintTimer, tapTimer, fillVideo = false;
let surfaceFrame = 0, lastSurfaceKey = "";
const isPaused = () => player?.native ? player.paused : video.paused;
const frameHeight = () => player?.native ? player.height : video.videoHeight;
const liveCommand = (action,value=0)=>window.AndroidTV.liveCommand(action,value);
const reportHtmlState = playing => {
  try { window.AndroidTV?.liveHtmlState?.(Boolean(playing)); } catch {}
};

function syncSurfaceNow() {
  surfaceFrame = 0;
  if (!player?.native) {
    lastSurfaceKey = "";
    return;
  }
  const bounds = el("screen").getBoundingClientRect();
  const pixels = [bounds.left,bounds.top,bounds.width,bounds.height].map(value=>Math.round(value*devicePixelRatio));
  const key = pixels.join(",") + "," + (fillVideo ? 1 : 0);
  if (key === lastSurfaceKey) return;
  lastSurfaceKey = key;
  window.AndroidTV.livePosition(...pixels,fillVideo);
}

function positionSurface(immediate = false) {
  if (!player?.native) {
    lastSurfaceKey = "";
    return;
  }
  if (immediate === true) {
    if (surfaceFrame) {
      cancelAnimationFrame(surfaceFrame);
      surfaceFrame = 0;
    }
    syncSurfaceNow();
    return;
  }
  if (surfaceFrame) return;
  surfaceFrame = requestAnimationFrame(syncSurfaceNow);
}

function formatDeckQuality(selected) {
  if (!selected) return t("auto");
  const base = selected.height ? selected.height + "p" : t("auto");
  if (!selected.height || !selected.bitrate) return base;
  const sameHeight = currentLevels.filter(level => level.height === selected.height).length > 1;
  if (!sameHeight) return base;
  const kbps = Math.round(selected.bitrate / 1000);
  return base + " · " + (kbps >= 1000 ? (kbps / 1000).toFixed(1) + "M" : kbps + "k");
}

function startNative(token,url,fail,wait,compatibility) {
  let pathname = "";
  try { pathname = new URL(url).pathname; } catch {}
  const directFile = /\.(ts|m2ts|flv|mp4|m4v|mkv|webm)$/i.test(pathname);
  const kind = directFile ? "file" : /\.mpd$/i.test(pathname) ? "dash" : /\.m3u8$/i.test(pathname) ? "hls" : "auto";
  const session = {
    native:true, paused:false, height:0, audios:[],
    set currentLevel(index) {liveCommand("quality",currentLevels[index]?.id || 0)},
    destroy(){
      window.liveEvent = null;
      lastSurfaceKey = "";
      liveCommand("stop");
      document.documentElement.classList.remove("native-live");
    }
  };
  player = session;
  lastSurfaceKey = "";
  document.documentElement.classList.add("native-live");
  positionSurface(true);
  window.liveEvent = (id,event,value)=>{
    if (id!==run || token!==run || player!==session) return;
    if (event==="error") {
      playbackConnecting = false;
      el("liveHint").textContent = "";
      if (value.startsWith("HTTP ")) return fail(value);
      if (value==="ended") return fail("直播流已结束");
      const reason = /DECOD|decoder|FORMAT_UNSUPPORTED/.test(value) ? "视频解码失败" :
        /PARSING|MANIFEST/.test(value) ? "清单格式无效" :
        /TIMEOUT/.test(value) ? "连接超时" : "网络请求失败";
      if ((kind==="hls" || kind==="auto") && !session.height && reason!=="连接超时") return compatibility(reason);
      return fail(reason);
    }
    if (event==="levels") {
      const selected = el("quality").value;
      const levels = JSON.parse(value).map(level=>typeof level==="number" ? {height:level,id:level} : level);
      populateQuality(levels);
      if ([...el("quality").options].some(option=>option.value===selected)) el("quality").value = selected;
    }
    if (event==="audios") {
      session.audios = JSON.parse(value);
      renderDeck();
    }
    if (event==="pause") {
      session.paused = true;
      playbackConnecting = false;
      el("liveHint").textContent = "";
      clearTimeout(timeout);
      showDeck();
    }
    if (event==="pending") {
      session.paused = false;
      playbackConnecting = true;
      el("liveHint").textContent = language==="ko" ? "버퍼링 중…" : "正在缓冲…";
      showDeck();
      wait();
    }
    if (event==="frame" || event==="resume") {
      if (event==="frame") {
        session.height = Number(value);
        rememberPlaybackChannel(current);
      }
      session.paused = false;
      playbackConnecting = false;
      el("liveHint").textContent = "";
      video.onplaying?.();
    }
    renderDeck();
  };
  window.AndroidTV.liveStart(token,url,kind);
}

function renderDeck() {
  if (!apkPlayer) return;
  deck.hidden = !activeUrl;
  if (deck.hidden) return;
  const korean = language==="ko";
  const audios = player?.audios || [];
  const audioIndex = Math.max(0,audios.findIndex(audio=>audio.selected));
  const activeAudio = audios[audioIndex];
  el("stationLabel").textContent = current.displayName;
  el("streamInfo").textContent = [
    frameHeight()?frameHeight()+"p":"",
    audios.length>1?(activeAudio?.label||activeAudio?.language||""):"",
    new Date().toLocaleTimeString(locale(),{hour:"2-digit",minute:"2-digit",hour12:false})
  ].filter(Boolean).join("   ·   ");
  el("pauseLive").textContent = isPaused() ? "▶" : "Ⅱ";
  el("pauseLive").ariaLabel = isPaused() ? (korean?"재생":"播放") : (korean?"일시 정지":"暂停");
  el("previousLive").ariaLabel = korean?"이전 채널":"上一台";
  el("nextLive").ariaLabel = korean?"다음 채널":"下一台";
  el("expandLive").ariaLabel = t(cinemaActive()?"exitFullscreen":"fullscreen");
  el("expandLive").textContent = cinemaActive()?"↙":"⛶";
  el("switchLine").textContent = t("line")+" "+(current.urls.indexOf(activeUrl)+1)+"/"+current.urls.length;
  el("switchLine").hidden = current.urls.length<2;
  el("switchQuality").hidden = currentLevels.length<2;
  const selected = currentLevels[Number(el("quality").value)];
  el("switchQuality").textContent = formatDeckQuality(selected);
  el("switchAudio").hidden = audios.length<=1;
  el("switchAudio").textContent = t("audio")+" "+(audioIndex+1)+"/"+audios.length;
  el("switchAudio").title = audios.map(audio=>audio.label||audio.language||"?").join(" / ");
  el("switchAudio").ariaLabel = t("audioCycleAria");
  el("fillLive").textContent = fillVideo ? (korean?"원본":"适应") : (korean?"확대":"铺满");
}
function showDeck(){
  if (!apkPlayer) return;
  renderDeck();
  deck.classList.add("visible");
  clearTimeout(hideTimer);
  hideTimer = setTimeout(()=>{
    deck.classList.remove("visible");
    deck.querySelector(".hot")?.classList.remove("hot");
  },3600);
}
function deckKeys(key,confirm){
  const hot = deck.querySelector(".hot");
  if (key==="ArrowLeft" || key==="ArrowRight"){
    const actions = [...deck.querySelectorAll("footer button:not([hidden])")];
    const index = hot ? actions.indexOf(hot) : -1;
    hot?.classList.remove("hot");
    const step = key==="ArrowRight"?1:-1;
    actions[index<0 ? (step>0?0:actions.length-1) : (index+step+actions.length)%actions.length].classList.add("hot");
    showDeck();
    return true;
  }
  if (confirm && hot) {
    hot.classList.remove("hot");
    hot.click();
    return true;
  }
  hot?.classList.remove("hot");
  return false;
}
function setupDeck(){
  document.body.classList.add("apk");
  video.controls = false;
  el("pip").hidden = true;
  new ResizeObserver(()=>positionSurface()).observe(el("screen"));
  addEventListener("resize",()=>positionSurface());
  video.addEventListener("playing",showDeck);
  video.addEventListener("pause",renderDeck);
  el("previousLive").onclick = ()=>zap(-1);
  el("nextLive").onclick = ()=>zap(1);
  el("pauseLive").onclick = togglePlayPause;
  el("expandLive").onclick = toggleFullscreen;
  el("edge").onclick = ()=>{
    if (player?.native) liveCommand("live");
    else if (player?.liveSyncPosition!=null) {
      video.currentTime = player.liveSyncPosition;
      video.play().catch(()=>{});
    } else el("retry").click();
  };
  el("switchLine").onclick = ()=>play(ordered(current,(current.urls.indexOf(activeUrl)+1)%current.urls.length));
  el("switchQuality").onclick = ()=>{
    const quality = el("quality");
    quality.selectedIndex = (quality.selectedIndex+1)%quality.options.length;
    quality.onchange();
  };
  el("switchAudio").onclick = ()=>{
    if (!player?.native || !player.audios?.length) return;
    const currentIndex = Math.max(0,player.audios.findIndex(audio=>audio.selected));
    const nextIndex = (currentIndex+1)%player.audios.length;
    const next = player.audios[nextIndex];
    if (!next) return;
    liveCommand("audio",next.id);
    player.audios = player.audios.map(audio=>({...audio,selected:audio.id===next.id}));
    showDeck();
  };
  el("fillLive").onclick = ()=>{
    fillVideo = !fillVideo;
    video.style.objectFit = fillVideo?"cover":"contain";
    positionSurface(true);
  };
  let drag;
  let suppressDeckClickUntil = 0;
  deck.onclick = event=>{
    if (Date.now() < suppressDeckClickUntil) return;
    if (event.target.closest("button")) return showDeck();
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = null;
      togglePlayPause();
      showDeck();
    } else tapTimer = setTimeout(()=>{
      tapTimer = null;
      if (deck.classList.contains("visible")) deck.classList.remove("visible");
      else showDeck();
    },230);
  };
  deck.onpointerdown = event=>{
    if (tvMode || event.target.closest("button")) return;
    const bounds = deck.getBoundingClientRect();
    drag = {top:event.clientY,side:event.clientX-bounds.left<bounds.width/2?"brightness":"volume",height:bounds.height,moved:false};
  };
  deck.onpointermove = event=>{
    if (!drag || Math.abs(event.clientY-drag.top)<10) return;
    drag.moved = true;
    const amount = Math.round((drag.top-event.clientY)*100/drag.height);
    drag.top = event.clientY;
    const level = window.AndroidTV.liveAdjust(drag.side,amount);
    el("liveHint").textContent = (drag.side==="brightness"?"☀  ":"♫  ")+level+"%";
    clearTimeout(hintTimer);
    hintTimer = setTimeout(()=>el("liveHint").textContent="",900);
  };
  deck.onpointerup = deck.onpointercancel = ()=>{
    if (drag?.moved) suppressDeckClickUntil = Date.now() + 350;
    drag = null;
  };
}

function choose(channel, start) {
  if (start && tvMode && current === channel && (player || video.currentSrc) && !isPaused()) {
    setCinema(!cinemaActive());
    return;
  }
  const old = current;
  current = channel;
  if (old) paint(old);
  paint(current);
  updateChannelMeta();
  resetQuality();
  renderLines();
  if (start) {
    if (!channel.urls.length) {
      play([]);
      setStatus("chooseNoAddress",{},true);
    } else play(ordered(channel));
  } else if (!player && !video.currentSrc) {
    el("start").hidden = false;
    if (channel.urls.length) setStartLabel("startPlay",{name:channel.displayName});
    else setStartLabel("startWaiting");
  }
}

function errorText() {
  return nativePlaybackErrorText(video.error?.code);
}

function stopPlayback() {
  run++;
  playbackConnecting = false;
  reportHtmlState(false);
  clearTimeout(timeout);
  timeout = null;
  if (player) {
    player.destroy();
    player = null;
  }
  resolveController?.abort();
  resolveController = null;
  video.onerror = video.onwaiting = video.onstalled = video.onplaying = video.onended = video.onpause = null;
  video.pause();
  video.removeAttribute("src");
  video.load();
  activeUrl = null;
  if (apkPlayer) deck.hidden = true;
  resetQuality();
  if (current) {
    renderLines();
    el("start").hidden = false;
    if (current.urls.length) setStartLabel("startPlay",{name:current.displayName});
    else setStartLabel("startWaiting");
  }
  setStatus(runtimeConfig.desktop ? "desktopStatus" : "defaultStatus");
  if (tvMode) focusCurrentRow();
  if (deferredCatalog) {
    const next = deferredCatalog;
    deferredCatalog = null;
    apply(next);
    setStatus("tableUpdated");
  }
}

function play(urls, attempted = 0, fallbackReason = '') {
  const token = ++run;
  playbackConnecting = false;
  reportHtmlState(false);
  clearTimeout(timeout);
  timeout = null;
  if (player) {
    player.destroy();
    player = null;
  }
  resolveController?.abort();
  resolveController = null;
  video.onerror = video.onwaiting = video.onstalled = video.onplaying = video.onended = video.onpause = null;
  video.pause();
  video.removeAttribute("src");
  video.load();
  activeUrl = null;
  if (apkPlayer) deck.hidden = true;
  resetQuality();
  if (!current) return;
  if (!urls.length) {
    renderLines();
    el("start").hidden = false;
    setStartLabel(attempted ? "startRetry" : "chooseChannel");
    if (attempted) {
      setStatus("allLinesFailed",{},true);
    } else if (!current.urls.length) {
      setStatus("noTempAddress",{},true);
    } else {
      setStatus(current.urls.every(url=>url.startsWith("http:")) && location.protocol==="https:" ?
        "httpOnly" : "noUsableLine",{},true);
    }
    return;
  }

  const url = urls[0];
  const total = current.urls.length;
  const index = Math.max(0,current.urls.indexOf(url));
  activeUrl = url;
  playbackConnecting = true;
  syncLineSelect(url);
  el("start").hidden = true;
  setStatus("connecting",{
    index:index+1,
    total,
    attempted:attempted?t("switchedTimes",{n:attempted}):"",
  });
  const started = performance.now();
  let ready = false;
  let settled = false;
  let waitingRecovery = false;

  const next = () => fail("连接超时或播放中断");
  function fail(reason) {
    if (token!==run || settled) return;
    settled = true;
    playbackConnecting = false;
    reportHtmlState(false);
    clearTimeout(timeout);
    if (fallbackReason && !/^HTTP /.test(reason)) reason = fallbackReason;
    recordHealth(url,{state:"bad",reason},true);
    paint(current);
    if (el("filter").value==="good") filterRows();
    renderLines();
    play(urls.slice(1),attempted+1);
  }
  const wait = () => {
    if (token!==run || settled) return;
    clearTimeout(timeout);
    if (runtimeConfig.desktop) timeout=setTimeout(next,22000);
    else timeout=setTimeout(next,14000);
  };
  const attempt = () => {
    if (token!==run || settled) return;
    const result = video.play();
    if (!result?.catch) return;
    result.catch(error=>{
      if (token!==run || settled) return;
      if (error.name==="NotAllowedError") {
        clearTimeout(timeout);
        settled = true;
        playbackConnecting = false;
        el("start").hidden = false;
        setStartLabel("startContinue");
        setStatus("autoplayBlocked");
      } else if (error.name!=="AbortError") {
        fail(error.name==="NotSupportedError" ? nativePlaybackErrorText(3) : "无法开始播放");
      }
    });
  };

  video.onplaying = () => {
    if (token!==run) return;
    clearTimeout(timeout);
    playbackConnecting = false;
    if (!player?.native) reportHtmlState(true);
    if (!ready) {
      ready = true;
      waitingRecovery = false;
      rememberPlaybackChannel(current);
      const elapsed = Math.max(1,Math.round(performance.now()-started));
      recordHealth(url,{state:"ok",ms:elapsed},true);
      lastGood[keyOf(current)] = url;
      saveSetting("lastGood",lastGood);
      paint(current);
      if (el("filter").value==="good") filterRows();
      renderLines();
      syncLineSelect(url);
      setStatus("playingLine",{index:index+1,total,ms:elapsed+" ms",quality:frameHeight()?frameHeight()+"p":t("liveLabel")});
    } else if (waitingRecovery) {
      waitingRecovery = false;
      setStatus("resumedLine",{index:index+1,total,quality:frameHeight()?frameHeight()+"p":t("liveLabel")});
    }
  };
  video.onwaiting = () => {if (ready) waitingRecovery = true;playbackConnecting = true;wait()};
  video.onstalled = () => {if (ready) waitingRecovery = true;playbackConnecting = true;wait()};
  video.onpause = () => {
    playbackConnecting = false;
    if (!player?.native) reportHtmlState(false);
    if (ready) clearTimeout(timeout);
  };
  video.onerror = () => fail(errorText());
  video.onended = () => {
    if (token!==run) return;
    reportHtmlState(false);
    fail("直播流已结束");
  };
  wait();

  if (apkPlayer && !fallbackReason) {
    startNative(token,url,fail,wait,reason=>play(urls,attempted,reason));
    showDeck();
    return;
  }
  if (apkPlayer) showDeck();
  if (window.Hls && Hls.isSupported()) {
    const controller = new AbortController();
    resolveController = controller;
    const sourceUrl = runtimeConfig.routes?.[url] || url;
    resolvePlaybackSource(sourceUrl,{fetchImpl:fetch,signal:controller.signal})
      .then(resolved=>{
        if (token!==run || settled || controller.signal.aborted) return;
        if (resolved.error) return fail(resolved.error);
        player = new Hls({
          enableWorker:true,
          progressive:true,
          lowLatencyMode:false,
          backBufferLength:30,
          maxBufferLength:30,
          maxMaxBufferLength:60,
          manifestLoadingMaxRetry:1,
          levelLoadingMaxRetry:1,
          fragLoadingMaxRetry:2,
        });
        player.on(Hls.Events.MANIFEST_PARSED,(_,data)=>{
          if (token!==run) return;
          populateQuality(data.levels || []);
          attempt();
        });
        player.on(Hls.Events.LEVEL_SWITCHED,(_,data)=>{
          if (token!==run) return;
          const level = currentLevels[data.level];
          if (level?.height) {
            const quality = el("quality");
            if (quality.value!=="-1") quality.value=String(data.level);
          }
        });
        player.on(Hls.Events.ERROR,(_,data)=>{
          if (token!==run || !data.fatal) return;
          fail(playbackErrorText(data));
        });
        player.loadSource(resolved.url);
        player.attachMedia(video);
      })
      .catch(error=>{
        if (token!==run || settled || error?.name==="AbortError") return;
        fail("无法解析直播清单");
      });
  } else if (nativeHls) {
    if (runtimeConfig.routes?.[url]) video.src=runtimeConfig.routes[url];
    else video.src=url;
    attempt();
  } else fail("浏览器不支持此直播格式");
}
