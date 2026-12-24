el("star").onclick = ()=>{
  if (!current) return;
  const key = keyOf(current);
  if (favorites.has(key)) favorites.delete(key);
  else favorites.add(key);
  saveSetting("favorites",[...favorites]);
  paint(current);
  updateChannelMeta();
  updateCounts();
  filterRows();
};
let searchTimer = null;
el("query").oninput = ()=>{
  clearTimeout(searchTimer);
  searchTimer = setTimeout(filterRows, 120);
};
el("filter").onchange = ()=>{
  if (rankCatalog()) draw();
  else filterRows();
  el("rows").scrollTop = 0;
  if (!playbackActive()) {
    const first = catalog.channels.find(channel=>visible(channel));
    if (first && first!==current) choose(first,false);
  }
};
el("line").onchange = ()=>{
  if (!current) return;
  const value = el("line").value;
  if (value==="") play(ordered(current));
  else play(ordered(current,Number(value)));
};
el("retry").onclick = ()=>{
  if (!current) return;
  if (!current.urls.length) setStatus("noTempAddress",{},true);
  else play(ordered(current));
};
el("start").onclick = ()=>{
  if (!current) return;
  if (!current.urls.length) choose(current,true);
  else play(ordered(current));
};
el("retest").onclick = ()=>{
  if (probeRunning) cancelProbe();
  else measure({force:true});
};

el("quality").onchange = ()=>{
  if (!player || !currentLevels.length) return;
  const index = Number(el("quality").value);
  player.currentLevel = Number.isInteger(index) ? index : -1;
};

const cinemaActive = () => document.body.classList.contains("cinema");
function setCinema(active) {
  document.body.classList.toggle("cinema",Boolean(active));
  if (apkPlayer) {
    positionSurface();
    showDeck();
  }
  updateFullscreenLabel();
  if (guideMode && active) {
    el("screen").focus({preventScroll:true});
    showBanner();
    return;
  }
  if (active) el("fs").focus({preventScroll:true});
  else if (tvMode) focusCurrentRow();
}
function toggleFullscreen() {
  if (apkPlayer) return setCinema(!cinemaActive());
  if (tvMode) {
    setCinema(!cinemaActive());
    return;
  }
  const screen = el("screen");
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(()=>{});
  } else if (screen.requestFullscreen) {
    screen.requestFullscreen().catch(()=>setStatus("fullscreenDenied",{},true));
  } else if (video.webkitEnterFullscreen) {
    video.webkitEnterFullscreen();
  } else {
    setStatus("fullscreenUnsupported",{},true);
  }
}
function updateFullscreenLabel() {
  el("fs").textContent = (tvMode || apkPlayer) ? (cinemaActive()?t("exitFullscreen"):t("fullscreen"))
    : document.fullscreenElement ? t("exitFullscreen") : t("fullscreen");
}
el("fs").onclick = toggleFullscreen;
document.addEventListener("fullscreenchange",updateFullscreenLabel);

async function togglePip() {
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (video.requestPictureInPicture) {
      await video.requestPictureInPicture();
    } else if (video.webkitSupportsPresentationMode && video.webkitSetPresentationMode) {
      video.webkitSetPresentationMode(video.webkitPresentationMode==="picture-in-picture" ? "inline" : "picture-in-picture");
    }
  } catch {
    setStatus("pipDenied",{},true);
  }
}
el("pip").hidden = !(document.pictureInPictureEnabled || video.webkitSupportsPresentationMode);
el("pip").onclick = togglePip;

function focusCurrentRow() {
  const selected = current ? buttons.get(current) : null;
  const row = selected && !selected.hidden ? selected : [...buttons.values()].find(item=>!item.hidden);
  if (!row) return;
  row.focus({preventScroll:true});
  row.scrollIntoView({block:"nearest"});
}
function focusRow(row) {
  if (!row) return;
  row.focus({preventScroll:true});
  row.scrollIntoView({block:"nearest"});
}
function headerControls() {
  return [el("retest"),el("settings"),el("lang"),el("query"),el("filter")]
    .filter(node=>node && !node.hidden && node.offsetParent!==null);
}
function playerControls() {
  return [...document.querySelectorAll(".controls button:not([hidden]), .controls select:not([hidden]), #star, #start:not([hidden])")]
    .filter(node=>node.offsetParent!==null);
}
function focusPlayerControl() {
  const target = (player || video.currentSrc) ? el("retry") : (el("start").hidden ? el("line") : el("start"));
  (target && target.offsetParent!==null ? target : el("line"))?.focus({preventScroll:true});
}
function visibleChannels() {
  const query = normalizedQuery();
  const filterValue = el("filter").value;
  return catalog.channels.filter(channel=>visible(channel, query, filterValue));
}
function zap(step) {
  const list = visibleChannels();
  if (!list.length) return;
  let index = current ? list.indexOf(current) : -1;
  if (index < 0) index = step > 0 ? -1 : 0;
  const next = list[(index+step+list.length)%list.length];
  if (!next || next === current) return;
  choose(next,true);
  if (!cinemaActive()) focusRow(buttons.get(next));
}
let digitBuffer = "";
let digitTimer = null;
function jumpToChannelNumber(channelNumber) {
  const list = visibleChannels();
  const target = Number.isInteger(channelNumber) && channelNumber >= 1 ? list[channelNumber - 1] : null;
  if (!target) return false;
  choose(target, true);
  if (!cinemaActive()) focusRow(buttons.get(target));
  else if (guideMode) showBanner();
  return true;
}
function flushChannelDigits() {
  clearTimeout(digitTimer);
  digitTimer = null;
  const num = Number(digitBuffer);
  digitBuffer = "";
  if (apkPlayer && el("liveHint").textContent.startsWith("CH ")) el("liveHint").textContent = "";
  if (num >= 1) return jumpToChannelNumber(num);
  return false;
}
function inputChannelDigit(digit) {
  if (!/^[0-9]$/.test(String(digit))) return false;
  if (digitBuffer.length >= 3) digitBuffer = "";
  digitBuffer += String(digit);
  const label = "CH " + digitBuffer;
  if (apkPlayer) {
    el("liveHint").textContent = label;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(()=>{ if (el("liveHint").textContent === label) el("liveHint").textContent = ""; }, 1400);
  } else if (guideMode && cinemaActive()) {
    clearTimeout(bannerTimer);
    el("banner").textContent = label;
    el("banner").classList.add("show");
    bannerTimer = setTimeout(()=>el("banner").classList.remove("show"), 1400);
  }
  clearTimeout(digitTimer);
  if (digitBuffer.length >= 3) {
    flushChannelDigits();
  } else {
    digitTimer = setTimeout(flushChannelDigits, 1200);
  }
  return true;
}
function togglePlayPause() {
  if (player?.native) return liveCommand(player.paused?"play":"pause");
  if (!current) return;
  if (player || video.currentSrc) {
    if (video.paused) video.play().catch(()=>{});
    else video.pause();
  } else if (el("start").hidden) {
    return;
  } else if (current.urls.length) {
    play(ordered(current));
  } else {
    setStatus("noTempAddress",{},true);
  }
}
let guideRow;
let bannerTimer;
function drawLandscape(canvas) {
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  const sky = context.createLinearGradient(0,0,0,720);
  ["#11234e","#35558e","#9d93b7","#f5b393","#26395c"].forEach((color,index)=>sky.addColorStop(index/4,color));
  context.fillStyle = sky;
  context.fillRect(0,0,1280,720);
  context.fillStyle = "#fff4db";
  context.beginPath();
  context.arc(927,198,49,0,Math.PI*2);
  context.fill();
  for (let layer=0;layer<5;layer++) {
    context.fillStyle = ["#64648d","#484e78","#304266","#192f50","#0c1e38"][layer];
    context.beginPath();
    context.moveTo(0,720);
    for (let column=0;column<=1280;column++) {
      const phase = column+layer*194;
      const ridge = 403+layer*62+63*Math.sin(phase/179)+24*Math.cos(phase/67)+8*Math.sin(phase/19)+3*Math.sin(phase/5);
      context.lineTo(column,ridge);
    }
    context.lineTo(1280,720);
    context.fill();
  }
}

function guideNode(tag,id,parent) {
  const node = document.createElement(tag);
  node.id = id;
  parent.append(node);
  return node;
}
function setupGuide() {
  document.body.classList.add("guide");
  video.controls = false;
  const groups = guideNode("nav","groups",document.body);
  for (const option of el("filter").options) {
    const item = document.createElement("button");
    item.dataset.group = option.value;
    item.append(document.createElement("span"),document.createElement("small"));
    item.onclick = ()=>{
      el("query").value = "";
      el("filter").value = option.value;
      el("filter").onchange();
      focusRow([...buttons.values()].find(row=>!row.hidden));
    };
    groups.append(item);
  }
  groups.append(el("retest"),el("settings"),el("lang"));
  guideNode("div","guideHeading",document.body).append(document.createElement("span"),document.createElement("small"));
  guideNode("div","keys",document.body);
  guideNode("div","banner",document.body);
  const clock = guideNode("div","timeBar",document.querySelector(".player-shell"));
  clock.prepend(document.createElement("span"));
  clock.append(document.createElement("time"));
  clock.style.order = "-1";
  setInterval(updateGuideClock,15000);
  drawLandscape(guideNode("canvas","scenery",el("screen")));
  el("screen").prepend(el("scenery"));
  el("screen").classList.add("idle");
  video.onclick = ()=>setCinema(!cinemaActive());
  el("screen").tabIndex = -1;
  const idle = ()=>{
    const stopped = !el("start").hidden;
    el("screen").classList.toggle("idle",stopped);
    if (stopped && cinemaActive()) setCinema(false);
  };
  new MutationObserver(idle).observe(el("start"),{attributes:true,attributeFilter:["hidden"]});
  video.addEventListener("playing",()=>{if (cinemaActive()) showBanner()});
}
function updateGuideClock() {
  const now = new Date();
  el("timeBar").firstChild.textContent = now.toLocaleDateString(locale(),{month:"long",day:"numeric",weekday:"short"});
  el("timeBar").lastChild.textContent = now.toLocaleTimeString(locale(),{hour:"2-digit",minute:"2-digit",hour12:false});
}
function updateGuideLabels() {
  const menu = el("groups").querySelectorAll("[data-group]");
  for (const [index,item] of menu.entries()) {
    const option = el("filter").options[index];
    item.firstChild.textContent = t(option.dataset.i18n);
    item.lastChild.textContent = option.dataset.count;
    item.setAttribute("aria-pressed",String(option.selected));
    if (option.selected) el("guideHeading").firstChild.textContent = item.firstChild.textContent;
  }
  el("guideHeading").lastChild.textContent = el("query").value ? el("count").textContent : "";
  el("keys").textContent = language==="ko" ? "← 그룹     ↑↓ 채널     확인  미리보기 / 전체 화면     → 옵션" : "← 分组      ↑↓ 选台      确认  预览 / 全屏      → 操作";
}
function showBanner() {
  if (apkPlayer) return showDeck();
  if (!current) return;
  clearTimeout(bannerTimer);
  const number = buttons.get(current)?.firstChild.textContent || "";
  el("banner").textContent = [number,current.displayName,video.videoHeight ? video.videoHeight+"p" : "",video.paused?"Ⅱ":""].filter(Boolean).join("     ");
  el("banner").classList.add("show");
  bannerTimer = setTimeout(()=>el("banner").classList.remove("show"),2400);
}
function focusGuideList() {
  if (guideRow?.isConnected && !guideRow.hidden) focusRow(guideRow);
  else if (el("empty").hidden) focusCurrentRow();
  else el("groups").querySelector("[aria-pressed=true]").focus();
}
function handleGuideKeys(event) {
  const key = event.key;
  const active = document.activeElement;
  const confirm = key==="Enter" || key===" ";
  const vertical = key==="ArrowUp" || key==="ArrowDown";
  const step = key==="ArrowUp" || key==="ArrowLeft" ? -1 : 1;
  const capture = ()=>{event.preventDefault();event.stopImmediatePropagation()};
  if (key==="Escape") {
    capture();
    if (digitBuffer) {
      clearTimeout(digitTimer);
      digitTimer = null;
      digitBuffer = "";
      if (apkPlayer && el("liveHint").textContent.startsWith("CH ")) el("liveHint").textContent = "";
      return true;
    }
    tvHandleBack();
    return true;
  }
  if (active!==el("query") && /^[0-9]$/.test(key)) {
    capture();
    if (!event.repeat) inputChannelDigit(key);
    return true;
  }
  if (confirm && digitBuffer && active!==el("query")) {
    capture();
    flushChannelDigits();
    return true;
  }
  if (cinemaActive()) {
    if (apkPlayer && !event.repeat && deckKeys(key,confirm)) {
      capture();
      return true;
    }
    if (!vertical && !confirm && !["ArrowLeft","ArrowRight"].includes(key)) return false;
    capture();
    if (event.repeat) return true;
    if (vertical) {
      zap(step);
      showBanner();
    } else if (key==="ArrowLeft") setCinema(false);
    else if (key==="ArrowRight") {
      setCinema(false);
      el("line").focus();
    } else {
      togglePlayPause();
      showBanner();
    }
    return true;
  }
  if (active===el("query") && !vertical && key!=="Enter") return true;
  if (confirm && active===el("query")) {
    capture();
    focusGuideList();
    return true;
  }
  if (confirm && event.repeat && active?.tagName==="BUTTON") {
    capture();
    return true;
  }
  if (!vertical && !["ArrowLeft","ArrowRight"].includes(key)) return false;
  capture();
  const rows = [...buttons.values()].filter(row=>!row.hidden);
  const menu = [el("query"),...el("groups").children];
  const actions = [el("star"),el("line"),el("quality"),el("retry"),el("fs")].filter(item=>item.offsetParent!==null);
  const move = list=>list[Math.max(0,Math.min(list.length-1,list.indexOf(active)+step))];
  if (menu.includes(active)) {
    if (vertical) move(menu).focus();
    else if (step>0) focusGuideList();
  } else if (rows.includes(active)) {
    if (vertical) focusRow(move(rows));
    else if (step<0) el("groups").querySelector("[aria-pressed=true]").focus();
    else actions[0]?.focus();
  } else if (actions.includes(active)) {
    if (key==="ArrowLeft") focusGuideList();
    else move(actions)?.focus();
  } else focusGuideList();
  return true;
}
const playbackActive = () => Boolean(player || video.currentSrc || el("start").hidden);
function tvHandleBack() {
  if (el("panel").open) {
    el("panel").close();
    return true;
  }
  if (cinemaActive()) {
    setCinema(false);
    return true;
  }
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(()=>{});
    return true;
  }
  if (guideMode && document.activeElement?.closest("#groups,.controls,.player-head,.search,#start")) {
    if (document.activeElement===el("query")) {
      el("query").value = "";
      filterRows();
    }
    if (el("empty").hidden) focusGuideList();
    else {
      el("groups").firstChild.click();
    }
    return true;
  }
  if (playbackActive()) {
    stopPlayback();
    return true;
  }
  if (guideMode && !el("empty").hidden) {
    el("groups").firstChild.click();
    return true;
  }
  if (tvMode) {
    const row = current ? buttons.get(current) : null;
    if (!row || document.activeElement !== row) {
      focusCurrentRow();
      return true;
    }
  }
  return false;
}
function tvRemoteKey(action) {
  if (action === "back") return tvHandleBack();
  if (action === "menu") {
    if (!el("panel").open) el("settings").click();
    return true;
  }
  if (el("panel").open) return false;
  const digitMatch = /^digit:([0-9])$/.exec(String(action || ""));
  if (digitMatch) return inputChannelDigit(digitMatch[1]);
  if (action === "play") {
    if (player?.native) liveCommand("play");
    else if (player || video.currentSrc) video.play().catch(()=>{});
    else if (current?.urls.length) play(ordered(current));
    if (guideMode && cinemaActive()) showBanner();
    return true;
  }
  if (action === "pause") {
    if (player?.native) liveCommand("pause");
    else if (player || video.currentSrc) video.pause();
    if (guideMode && cinemaActive()) showBanner();
    return true;
  }
  if (action === "channelUp") {
    zap(1);
    if (guideMode && cinemaActive()) showBanner();
    return true;
  }
  if (action === "channelDown") {
    zap(-1);
    if (guideMode && cinemaActive()) showBanner();
    return true;
  }
  if (action === "playPause") {
    togglePlayPause();
    if (guideMode && cinemaActive()) showBanner();
    return true;
  }
  if (action === "info") {
    if (!current) return false;
    if (guideMode && cinemaActive()) showBanner();
    const summary = healthSummary(current);
    const lineIndex = activeUrl ? current.urls.indexOf(activeUrl) : -1;
    const suffix = lineIndex>=0 ? " · "+t("line")+" "+(lineIndex+1)+" / "+current.urls.length : "";
    setStatus("infoStatus",{name:current.displayName,health:summary.text+suffix});
    return true;
  }
  return false;
}
window.tvHandleBack = tvHandleBack;
window.tvRemoteKey = tvRemoteKey;

el("panel").addEventListener("close",()=>{
  syncProxyPolling("idle");
  if (tvMode) focusCurrentRow();
});
el("lang").onchange = ()=>{
  language = el("lang").value==="ko" ? "ko" : "zh";
  saveSetting("lang",language);
  applyLanguage();
  if (apkPlayer) renderDeck();
  renderProxyState(proxyState,true);
};

document.addEventListener("keydown",event=>{
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (el("panel").open) {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const items = [...el("panel").querySelectorAll(
        "button:not([hidden]):not([disabled]), input:not([hidden]):not([disabled]), select:not([hidden]):not([disabled]), a[href]",
      )].filter(node => node.offsetParent !== null);
      if (items.length) {
        event.preventDefault();
        const index = items.indexOf(document.activeElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = index < 0 ? 0 : (index + step + items.length) % items.length;
        items[next].focus({preventScroll:true});
        items[next].scrollIntoView({block:"nearest"});
      }
    }
    return;
  }
  if (guideMode && handleGuideKeys(event)) return;
  const target = event.target;
  const tag = target?.tagName || "";
  if (/INPUT|TEXTAREA|VIDEO/.test(tag)) return;
  if (tag === "SELECT") {
    if (event.key === "Escape") target.blur();
    return;
  }
  if (event.key==="/") {
    event.preventDefault();
    el("query").focus();
    return;
  }
  if (/^[0-9]$/.test(event.key)) {
    event.preventDefault();
    if (!event.repeat) inputChannelDigit(event.key);
    return;
  }
  if (event.key==="Enter" && digitBuffer) {
    event.preventDefault();
    flushChannelDigits();
    return;
  }
  if (event.key.toLowerCase()==="f") {
    event.preventDefault();
    toggleFullscreen();
    return;
  }
  if (event.key.toLowerCase()==="p") {
    event.preventDefault();
    if (!el("pip").hidden) togglePip();
    return;
  }
  const rows = [...buttons.values()].filter(row=>!row.hidden);
  const header = headerControls();
  const controls = playerControls();
  const active = document.activeElement;
  const rowIndex = rows.indexOf(active);
  const inHeader = header.includes(active);
  const inControls = controls.includes(active);
  if (event.key==="ArrowDown") {
    event.preventDefault();
    if (inHeader) {
      if (rows.length) focusCurrentRow();
    } else if (rowIndex>=0) {
      if (rows.length) focusRow(rows[Math.min(rows.length-1,rowIndex+1)]);
    } else if (rows.length) {
      focusRow(rows[0]);
    }
    return;
  }
  if (event.key==="ArrowUp") {
    event.preventDefault();
    if (rowIndex>0) {
      focusRow(rows[rowIndex-1]);
    } else if (inControls) {
      focusCurrentRow();
    } else if (inHeader) {
      if (rows.length) focusRow(rows[rows.length-1]);
    } else if (rows.length) {
      focusRow(rows[rows.length-1]);
    }
    return;
  }
  if (event.key==="ArrowRight") {
    if (rowIndex>=0) {
      event.preventDefault();
      focusPlayerControl();
    } else if (inControls) {
      event.preventDefault();
      const index = controls.indexOf(active);
      controls[(index+1)%controls.length]?.focus({preventScroll:true});
    } else if (inHeader) {
      event.preventDefault();
      const index = header.indexOf(active);
      header[(index+1)%header.length]?.focus({preventScroll:true});
    }
    return;
  }
  if (event.key==="ArrowLeft") {
    if (inControls) {
      event.preventDefault();
      const index = controls.indexOf(active);
      if (index>=0) focusCurrentRow();
    } else if (inHeader) {
      event.preventDefault();
      const index = header.indexOf(active);
      header[(index-1+header.length)%header.length]?.focus({preventScroll:true});
    }
    return;
  }
}, true);

if (guideMode) setupGuide();
if (apkPlayer) setupDeck();
configureOwner();
if (window.AndroidTV) {
  el("android-section").hidden = false;
  el("lan").onclick = ()=>{ if (typeof window.AndroidTV.openHub === "function") window.AndroidTV.openHub(); };
  el("exit").onclick = ()=>{ if (typeof window.AndroidTV.exitApp === "function") window.AndroidTV.exitApp(); };
}
rankCatalog();
applyLanguage();
draw();
if (catalog.channels.length) choose(startupChannel(),false);
if (tvMode) focusCurrentRow();
setStatus(runtimeConfig.desktop ? "desktopStatus" : "defaultStatus");
measure();

const invite = new URLSearchParams(location.hash.slice(1)).get("pair");
if (invite && /^[a-f0-9]{24}$/.test(invite) && location.protocol==="https:") {
  history.replaceState(null,"",location.pathname);
  sync({host:location.origin,code:invite});
} else sync(pairing);
if (runtimeConfig.owner && !invite && !window.AndroidTV) {
  setStatus("autoUpdating");
  sync(pairing).finally(()=>el("refresh").click());
}
if (!pairing && !invite && catalog===seed && catalog.channels.some(channel=>channel.pending) && sources.length) el("refresh").click();
setInterval(()=>{if(!document.hidden) sync(pairing)},120000);
window.addEventListener("pagehide",()=>{
  cancelNativeProbes();
  if (healthDirty) persistHealth();
});
document.addEventListener("visibilitychange",()=>{
  if (document.hidden && healthDirty) persistHealth();
  if (!document.hidden) {
    if (Date.now() - lastSyncSuccessAt >= SYNC_VISIBILITY_COOLDOWN_MS) sync(pairing);
    if (!probeRunning) measure();
  }
});
