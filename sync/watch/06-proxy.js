const proxyBridge = window.AndroidTV && typeof window.AndroidTV.proxyState === "function"
  ? window.AndroidTV : null;
let proxyState = null;
let proxyAutoRetried = false;
let proxyPollTimer = null;
const proxyReasonKeys = {
  invalid_url:"proxyInvalidUrl", not_configured:"proxyNotConfigured",
  subscription_format:"proxyFormat", network:"proxyDownload",
  core:"proxyCore", profile:"proxyProfile", webview_proxy:"proxyWebView",
  core_timeout:"proxyCore", core_port:"proxyCore", core_stopped:"proxyCore",
};
function proxyStatusText(state) {
  if (!state) return "";
  if (state.phase === "unsupported") return t("proxyUnsupported");
  if (state.phase === "unconfigured") return t("proxyUnconfigured");
  if (state.phase === "disabled") return t("proxyDisabled");
  if (state.phase === "paused") return t("proxyPaused");
  if (state.phase === "updating") return t("proxyUpdating");
  if (state.phase === "connecting") return t("proxyConnecting");
  if (state.phase === "connected") {
    if (state.error) {
      const reason = t(proxyReasonKeys[state.error] || "proxyCore");
      return t("proxyRollback", {reason});
    }
    return t("proxyConnected");
  }
  if (state.phase === "error") {
    const reason = t(proxyReasonKeys[state.error] || "proxyCore");
    return t("proxyError",{reason});
  }
  return t("proxyUnconfigured");
}
function syncProxyPolling(phase) {
  const shouldPoll = Boolean(proxyBridge && el("panel").open && (phase === "updating" || phase === "connecting"));
  if (shouldPoll && !proxyPollTimer) {
    proxyPollTimer = setInterval(()=>pollProxyState(false), 1500);
  } else if (!shouldPoll && proxyPollTimer) {
    clearInterval(proxyPollTimer);
    proxyPollTimer = null;
  }
}
function renderProxyState(state, force = false) {
  if (!proxyBridge || !state) return;
  const previous = proxyState ? proxyState.phase : null;
  proxyState = state;
  const phase = state.phase || "idle";
  if (phase === "connected" && previous && previous !== "connected"
      && !proxyAutoRetried && current && el("status").classList.contains("error")) {
    proxyAutoRetried = true;
    el("retry").click();
  }
  if (phase !== "connected") proxyAutoRetried = false;
  el("proxyStateText").textContent = proxyStatusText(state);
  el("proxyStateText").dataset.phase = phase;
  const busy = phase === "updating" || phase === "connecting";
  el("proxyLogin").disabled = busy || !state.supported;
  el("proxySave").disabled = busy || !state.supported;
  el("proxyRefresh").disabled = busy || !state.configured || !state.supported;
  el("proxyDisable").disabled = busy || !state.enabled;
  el("proxyForget").disabled = busy || !state.configured;
  syncProxyPolling(phase);
}
function pollProxyState(force = false) {
  if (!proxyBridge) return;
  try {
    renderProxyState(JSON.parse(proxyBridge.proxyState()), force);
  } catch {
    el("proxyStateText").textContent = t("proxyCore");
    syncProxyPolling("error");
  }
}
window.onProxyState = payload => {
  if (!proxyBridge || !payload) return;
  try {
    const parsed = typeof payload === "string" ? JSON.parse(payload) : payload;
    renderProxyState(parsed, false);
  } catch {}
};
if (proxyBridge) {
  el("proxy-section").hidden = false;
  el("proxyLogin").onclick = ()=>proxyBridge.openIkuuuLogin();
  el("proxySave").onclick = ()=>{
    const value = el("proxyUrl").value.trim();
    if (!value && !proxyState?.configured) {
      el("proxyStateText").textContent = t("proxyNotConfigured");
      el("proxyUrl").focus();
      return;
    }
    proxyBridge.saveProxySubscription(value);
    el("proxyUrl").value = "";
    renderProxyState({...proxyState,phase:"updating",error:"",enabled:true},true);
  };
  el("proxyRefresh").onclick = ()=>{
    proxyBridge.refreshProxySubscription();
    renderProxyState({...proxyState,phase:"updating",error:""},true);
  };
  el("proxyDisable").onclick = ()=>{
    proxyBridge.disableProxy();
    renderProxyState({...proxyState,phase:"disabled",error:"",enabled:false},true);
  };
  el("proxyForget").onclick = ()=>{
    proxyBridge.removeProxyProfile();
    el("proxyUrl").value = "";
    renderProxyState({...proxyState,phase:"unconfigured",error:"",configured:false,enabled:false,updatedAt:0},true);
  };
  pollProxyState(true);
}

el("settings").onclick = ()=>{
  el("host").value = pairing?.host || (location.protocol==="https:" && !window.AndroidTV ? location.origin : "");
  el("code").value = pairing?.code || "";
  el("panel").showModal();
  pollProxyState(true);
};
el("close").onclick = ()=>el("panel").close();
el("pair").onclick = ()=>{
  const pair = {host:el("host").value.trim().replace(/\/+$/,""),code:el("code").value.trim().toLowerCase()};
  sync(pair).then(ok=>{if(ok) pairing=pair});
};
el("forget").onclick = ()=>{
  pairing = null;
  saveSetting("pair",null);
  el("code").value = "";
  setNote("unpairDone");
};

el("refresh").onclick = async ()=>{
  if (!Array.isArray(sources) || !sources.length) {
    setNote("noSourcesConfigured");
    if (statusState.key==="autoUpdating") setStatus("defaultStatus");
    return;
  }
  el("refresh").disabled = true;
  el("refresh").textContent = t("refreshUpdating");
  setNote("downloadingKr");
  try {
    const lists = await Promise.all(sources.map(async (url,index)=>{
      try {
        const response = await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(20000)});
        if (!response.ok) throw Error("上游不可用");
        return response.text();
      } catch (error) {
        if (index>=2) return "";
        throw error;
      }
    }));
    const activePolicy = typeof sourcePolicy === "object" && sourcePolicy ? sourcePolicy : {};
    const latest = snapshot(lists, Date.now(), false, activePolicy);
    if (runtimeConfig.owner) {
      if (latest.channels.length<Math.max(30,catalog.channels.length*0.65)) throw Error("频道数量异常");
      const result = await fetch(runtimeConfig.owner.host+"/tv",{
        method:"PUT",
        headers:{Authorization:"Bearer "+runtimeConfig.owner.token},
        body:await seal(latest,runtimeConfig.owner.code),
        redirect:"error",
        signal:AbortSignal.timeout(20000),
      });
      if (result.status!==204) throw Error("云端未确认写入");
      apply(latest,false,true);
      setNote("syncedChannels",{n:latest.channels.length,time:new Date().toLocaleString(locale())});
      if (video.paused && !player) setStatus("syncedClick",{n:latest.channels.length});
    } else {
      apply(latest,false,true);
    }
  } catch (error) {
    setNote("updateFailed",{detail:localizeReason(error?.message||"网络错误")});
    if (statusState.key==="autoUpdating") setStatus("defaultStatus");
  } finally {
    el("refresh").disabled = false;
    el("refresh").textContent = runtimeConfig.owner ? t("updateUpload") : t("refreshSources");
  }
};

el("import").onclick = ()=>el("file").click();
el("file").onchange = async event=>{
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size>1048576) throw Error();
    apply(JSON.parse(await file.text()));
  } catch {
    setNote("invalidFile");
  }
  event.target.value = "";
};
el("export").onclick = ()=>{
  const blob = new Blob([JSON.stringify(catalog,null,2)],{type:"application/json"});
  const link = document.createElement("a");
  const date = new Date().toISOString().slice(0,10).replace(/-/g,"");
  link.href = URL.createObjectURL(blob);
  link.download = "tv-channels-"+date+".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  setNote("exported");
};
