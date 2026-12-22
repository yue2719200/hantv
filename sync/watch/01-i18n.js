const el = id => document.getElementById(id);
const runtimeConfig = typeof runtime === "object" && runtime ? runtime : {};
if (!runtimeConfig.desktop && typeof routes !== "undefined") runtimeConfig.desktop = true;
const video = el("video");
const nativeHls = Boolean(video.canPlayType("application/vnd.apple.mpegurl"));
const HEALTH_TTL = 30 * 60 * 1000;
const HEALTH_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const HEALTH_MAX_ITEMS = 1400;

const readSetting = (name, fallback) => {
  try {return JSON.parse(localStorage.getItem("watch-"+name)) ?? fallback} catch {return fallback}
};
function saveSetting(name, value) {
  try {localStorage.setItem("watch-"+name,JSON.stringify(value));return true} catch {return false}
}

const tvMode = window.AndroidTV?.isTv?.() === true || new URLSearchParams(location.search).get("tv") === "1";
const guideMode = tvMode;
if (!tvMode) document.body.classList.add("touch-layout");
const PROBE_TIMEOUT_MS = 6500;
const PROBE_CONCURRENCY = tvMode ? 8 : (runtimeConfig.desktop || innerWidth>=1000 ? 10 : 6);
const BAD_RECHECK_TTL = 60 * 60 * 1000;

const I18N = {
  zh: {
    title:"直播频道", channelListAria:"频道列表", channels:"频道", retest:"复测", stopProbe:"停止检测",
    sync:"同步", settings:"设置", language:"界面语言", searchAria:"搜索频道或地区", searchPlaceholder:"搜索频道或地区",
    filterAria:"筛选频道", filterAll:"全部直播", filterMajor:"大台", filterRegion:"SBS 地方台",
    filterFav:"收藏", filterGood:"有响应", probeAria:"线路检测进度", probeReady:"准备检测线路",
    empty:"没有符合条件的频道", playerAria:"播放器", chooseChannel:"选择频道", favorite:"收藏", favorited:"已收藏",
    line:"线路", linePickerAria:"播放线路", autoBest:"自动优选", quality:"清晰度", qualityAria:"清晰度", audio:"音轨", audioCycleAria:"切换音轨", auto:"自动",
    retry:"重试", pip:"画中画", fullscreen:"全屏", exitFullscreen:"退出全屏",
    defaultStatus:"点击频道播放 · 响应时间由本机检测", desktopStatus:"电脑兼容模式 · 播放经过本机中继",
    dialogTitle:"频道与同步", close:"关闭", channelTable:"频道表", refreshSources:"更新韩国源", updateUpload:"更新并上传",
    importTable:"导入频道表", exportTable:"导出当前表", cloudRelay:"云端中转",
    cloudDescription:"频道表加密后同步到 Cloudflare。电脑更新源，手机和电视盒子只需读取同一个频道表。",
    relayHost:"中转地址", pairCode:"配对码", connectSync:"连接并同步", readCloud:"读取云端", unpair:"取消配对",
    unpairDone:"已取消配对", tvSection:"电视端", tvLan:"局域网 Hub", tvExit:"退出应用",
    tvHint:"方向键选择 · 确认键播放；播放中再按确认切换大屏，返回键退出播放，菜单键打开设置。",
    proxyTitle:"iKuuu 网络加速", proxyUrl:"Clash / Mihomo 订阅链接",
    proxyUrlPlaceholder:"粘贴 iKuuu 的 Clash / Mihomo 订阅链接",
    proxyDescription:"仅 APK 生效。只作用于本应用的 WebView；是否经节点由订阅分流规则决定，不修改电视系统 VPN，其他应用不受影响。",
    proxyPrivate:"订阅和节点只保存在这个 APK 的私有目录，不上传云端、不写进频道表或导出文件。暂停加速后全部直连；规则判为直连的频道不依赖节点。",
    proxyLogin:"登录 iKuuu", proxySave:"保存并连接", proxyRefresh:"更新节点", proxyDisable:"暂停加速", proxyForget:"删除配置",
    proxyUnsupported:"这个系统的 WebView 不支持应用内加速；普通频道仍可直接播放。",
    proxyUnconfigured:"粘贴 iKuuu 的 Clash / Mihomo 订阅链接，或点「登录 iKuuu」自动导入。",
    proxyDisabled:"网络加速已暂停，本应用 WebView 恢复全部直连。", proxyPaused:"重新打开应用后自动连接，也可点「保存并连接」。",
    proxyUpdating:"正在检查订阅…", proxyConnecting:"正在连接 iKuuu 节点…", proxyConnected:"网络加速已连接",
    proxyRollback:"已保持原加速节点运行（本次更新失败：{reason}）",
    proxyError:"连接未完成：{reason}", proxyInvalidUrl:"订阅链接格式无效",
    proxyNotConfigured:"还没有 iKuuu 订阅", proxyFormat:"这不是 Clash / Mihomo 订阅，请在 iKuuu 选择 Clash 订阅后重试",
    proxyDownload:"订阅下载失败，请检查电视网络后重试", proxyCore:"内置内核未能启动；请重试，或在设置中暂停加速恢复直连",
    proxyProfile:"订阅配置无法识别，或缺少可用节点", proxyWebView:"当前 WebView 不支持应用内代理",
    privateNote:"私人文件，请勿转发。", showKey:"查看配对码", openPaired:"打开已配对网页",
    footerNote:"浏览器可能限制跨域或 HTTP 直播。无法直连时可用安卓 APK 或家庭 Hub；浏览器受限的线路会显示“待试播”，播放时仍会自动换线。",
    lineUnchecked:"尚未检测", lineStaleOk:"上次可用 · {ms} · {minutes} 分钟前", lineStaleUnknown:"上次未能预检 · {minutes} 分钟前",
    lineStaleBad:"上次不可用{reason} · {minutes} 分钟前", lineSlow:"较慢", lineAvailable:"可用",
    lineUnknown:"本机未能预检，待试播", lineUnavailable:"不可用", lineTitle:"线路 {n}：{state}",
    waitUpdate:"待更新", waitAddressTitle:"此频道等待同步临时播放地址", healthGoodMany:"{n} 路可用",
    healthSlowMany:"{n} 路较慢", healthBadMany:"{n} 路不可用", healthStaleGood:"上次可用 · {ms}",
    healthTry:"待试播", healthUntested:"待测", healthStaleTry:"上次待试播", healthStaleBad:"上次不可用",
    ariaChannel:"{name}{region}，{kind}，{lines}，{health}", ariaRegion:"，{region}", kindLive:"直播", kindReplay:"轮播",
    ariaLines:"{n} 条线路", ariaWait:"等待更新", linesCount:"{n} 线", replayLabel:"轮播节目", liveLabel:"直播",
    waitingTemp:"等待同步临时地址", chooseNoAddress:"此台需要更新临时地址，请点「同步」更新韩国源或连接云端",
    startPlay:"播放 {name}", startWaiting:"待更新", startRetry:"重试", startContinue:"继续播放", startReplay:"重新播放",
    allLinesFailed:"已尝试当前频道的全部线路，仍未连通。可复测后再试。", noTempAddress:"此台暂无临时地址，请更新频道表。",
    httpOnly:"此台仅有 HTTP 地址，网页可能拦截。请用新版 APK 或家庭 Hub。", noUsableLine:"当前没有可用线路，可复测后再试。",
    connecting:"正在连接线路 {index} / {total}{attempted}…", switchedTimes:" · 已自动切换 {n} 次",
    timeoutOrInterrupted:"连接超时或播放中断", autoplayBlocked:"浏览器阻止了自动播放，请点击继续播放。", cannotStart:"无法开始播放",
    unsupportedLive:"浏览器不支持此直播格式", unsupportedHls:"浏览器不支持 HLS 解码",
    playingLine:"线路 {index} / {total} · {ms} · {quality}", resumedLine:"线路 {index} / {total} · 已恢复播放 · {quality}",
    replayEnded:"节目播放结束 · 可点击重新播放", probeDone:"检测完成", probeNone:"尚未检测线路",
    probeSummary:"{good} 可用 · {bad} 不可用{unknown}", probeUnknown:" · {n} 待试播",
    probeResultTitle:"本机预检结果；实际播放仍会自动换线", probeStopped:"已停止检测", probeKept:"保留已有结果",
    probing:"正在检测线路", probePaused:"检测已暂停", probePausedDetail:"{completed} / {total}，返回页面后继续",
    invalidTable:"频道表格式无效", cloudOld:"云端为旧表，保留新版频道", localLatest:"本地已是最新",
    tableUpdatedReplay:"频道表已更新，当前线路发生变化，请重新播放。", tableUpdated:"频道表已更新",
    updatedNotSaved:"已更新，浏览器未允许本地保存", cloudSynced:"云端频道表已同步 · {time}",
    syncFailedKeep:"同步未完成，保留本地频道。{detail}", refreshUpdating:"正在更新…", downloadingKr:"正在下载韩国频道…",
    noSourcesConfigured:"当前公开版本未内置更新源，请配置云端配对或导入频道表",
    upstreamDown:"上游不可用", cloudNotConfirmed:"云端未确认写入", syncedChannels:"已同步 {n} 个频道 · {time}",
    syncedClick:"已同步 {n} 个频道 · 点击频道播放", updateFailed:"更新失败，保留本地列表。{detail}",
    invalidFile:"文件无效，保留原表", exported:"已导出当前频道表", autoUpdating:"正在自动更新频道 · 可直接选台",
    fullscreenDenied:"当前浏览器不允许网页全屏，可使用视频右下角的全屏键。", fullscreenUnsupported:"当前浏览器不支持网页全屏。",
    pipDenied:"当前浏览器暂不允许画中画。", hintBuiltIn:"内置列表", hintChannels:"{n} 个频道",
    countAll:"{n} 个频道", countFiltered:"{n} / {total}", infoStatus:"{name} · {health}",
  },
  ko: {
    title:"실시간 채널", channelListAria:"채널 목록", channels:"채널", retest:"다시 검사", stopProbe:"검사 중지",
    sync:"동기화", settings:"설정", language:"인터페이스 언어", searchAria:"채널 또는 지역 검색", searchPlaceholder:"채널 또는 지역 검색",
    filterAria:"채널 필터", filterAll:"전체 생방송", filterMajor:"주요 방송", filterRegion:"SBS 지역 방송",
    filterFav:"즐겨찾기", filterGood:"응답 있음", probeAria:"회선 검사 진행률", probeReady:"회선 검사 준비",
    empty:"조건에 맞는 채널이 없습니다", playerAria:"플레이어", chooseChannel:"채널 선택", favorite:"즐겨찾기", favorited:"즐겨찾기됨",
    line:"회선", linePickerAria:"재생 회선", autoBest:"자동 선택", quality:"화질", qualityAria:"화질", audio:"음성", audioCycleAria:"음성 트랙 전환", auto:"자동",
    retry:"다시 시도", pip:"PIP", fullscreen:"전체 화면", exitFullscreen:"전체 화면 종료",
    defaultStatus:"채널을 선택하면 재생 · 응답 시간은 이 기기에서 측정", desktopStatus:"PC 호환 모드 · 재생은 이 PC 중계를 거칩니다",
    dialogTitle:"채널 및 동기화", close:"닫기", channelTable:"채널 목록", refreshSources:"한국 소스 업데이트", updateUpload:"업데이트 및 업로드",
    importTable:"채널 목록 가져오기", exportTable:"현재 목록 내보내기", cloudRelay:"클라우드 중계",
    cloudDescription:"채널 목록을 암호화해 Cloudflare로 동기화합니다. PC에서 소스를 업데이트하면 휴대폰과 TV 박스는 같은 채널 목록만 읽으면 됩니다.",
    relayHost:"중계 주소", pairCode:"페어링 코드", connectSync:"연결 및 동기화", readCloud:"클라우드에서 읽기", unpair:"페어링 해제",
    unpairDone:"페어링을 해제했습니다", tvSection:"TV", tvLan:"LAN 허브", tvExit:"앱 종료",
    tvHint:"방향키로 선택 · 확인키로 재생, 재생 중 확인키를 다시 누르면 대형 화면, 뒤로 가기로 재생 종료, 메뉴키로 설정을 엽니다.",
    proxyTitle:"iKuuu 네트워크 가속", proxyUrl:"Clash / Mihomo 구독 주소",
    proxyUrlPlaceholder:"iKuuu의 Clash / Mihomo 구독 주소를 붙여넣으세요",
    proxyDescription:"APK에서만 작동합니다. 앱의 재생 및 WebView 요청은 구독 규칙을 따르며 TV 시스템 VPN 설정은 바뀌지 않습니다. 다른 앱에는 영향을 주지 않습니다.",
    proxyPrivate:"구독과 노드는 이 APK의 비공개 폴더에만 저장되며 클라우드, 채널 목록, 내보내기 파일에는 포함되지 않습니다. 가속이 끊기면 프록시를 해제하고 일반 채널은 직접 재생됩니다.",
    proxyLogin:"iKuuu 로그인", proxySave:"저장 후 연결", proxyRefresh:"노드 업데이트", proxyDisable:"가속 일시 중지", proxyForget:"설정 삭제",
    proxyUnsupported:"이 시스템의 WebView는 앱 내 가속을 지원하지 않습니다. 일반 채널은 계속 직접 재생됩니다.",
    proxyUnconfigured:"iKuuu의 Clash / Mihomo 구독 주소를 붙여넣거나 「iKuuu 로그인」으로 가져오세요.",
    proxyDisabled:"네트워크 가속이 일시 중지되었습니다. 일반 채널은 직접 연결됩니다.",
    proxyPaused:"앱을 다시 열면 자동으로 연결됩니다. 「저장 후 연결」을 눌러도 됩니다.",
    proxyUpdating:"구독을 확인하는 중…", proxyConnecting:"iKuuu 노드에 연결하는 중…", proxyConnected:"네트워크 가속 연결됨",
    proxyRollback:"기존 가속 노드를 유지했습니다(업데이트 실패: {reason})",
    proxyError:"연결하지 못했습니다: {reason}", proxyInvalidUrl:"구독 주소 형식이 올바르지 않습니다",
    proxyNotConfigured:"저장된 iKuuu 구독이 없습니다",
    proxyFormat:"Clash / Mihomo 구독이 아닙니다. iKuuu에서 Clash 구독을 선택하세요",
    proxyDownload:"구독을 내려받지 못했습니다. TV 네트워크를 확인한 뒤 다시 시도하세요",
    proxyCore:"내장 커널을 시작하지 못했습니다. 일반 채널은 직접 재생할 수 있습니다",
    proxyProfile:"구독 설정을 인식하지 못했거나 사용할 노드가 없습니다",
    proxyWebView:"현재 WebView가 앱 내 프록시를 지원하지 않습니다",
    privateNote:"개인용 파일이므로 공유하지 마세요.", showKey:"페어링 코드 보기", openPaired:"페어링된 웹페이지 열기",
    footerNote:"브라우저에서는 CORS 또는 HTTP 생방송이 제한될 수 있습니다. 직접 재생이 안 되면 Android APK나 가정용 Hub를 사용하세요. 제한된 회선은 “시험 재생”으로 표시되며 재생 중 자동으로 다른 회선으로 전환됩니다.",
    lineUnchecked:"검사 전", lineStaleOk:"지난번 사용 가능 · {ms} · {minutes}분 전", lineStaleUnknown:"지난번 사전 검사 불가 · {minutes}분 전",
    lineStaleBad:"지난번 사용 불가{reason} · {minutes}분 전", lineSlow:"느림", lineAvailable:"사용 가능",
    lineUnknown:"이 기기에서 사전 검사 불가 · 시험 재생", lineUnavailable:"사용 불가", lineTitle:"회선 {n}: {state}",
    waitUpdate:"업데이트 대기", waitAddressTitle:"이 채널은 임시 재생 주소 동기화를 기다리는 중입니다", healthGoodMany:"{n}개 회선 사용 가능",
    healthSlowMany:"{n}개 회선 느림", healthBadMany:"{n}개 회선 사용 불가", healthStaleGood:"지난번 사용 가능 · {ms}",
    healthTry:"시험 재생", healthUntested:"검사 전", healthStaleTry:"지난번 시험 재생", healthStaleBad:"지난번 사용 불가",
    ariaChannel:"{name}{region}, {kind}, {lines}, {health}", ariaRegion:", {region}", kindLive:"생방송", kindReplay:"다시보기",
    ariaLines:"{n}개 회선", ariaWait:"업데이트 대기", linesCount:"{n}개 회선", replayLabel:"다시보기 프로그램", liveLabel:"생방송",
    waitingTemp:"임시 주소 동기화 대기 중", chooseNoAddress:"이 채널은 임시 주소를 업데이트해야 합니다. 「동기화」에서 한국 소스를 업데이트하거나 클라우드에 연결하세요.",
    startPlay:"{name} 재생", startWaiting:"업데이트 대기", startRetry:"다시 시도", startContinue:"계속 재생", startReplay:"다시 재생",
    allLinesFailed:"현재 채널의 모든 회선을 시도했지만 연결되지 않았습니다. 다시 검사한 후 시도하세요.", noTempAddress:"이 채널에는 임시 주소가 없습니다. 채널 목록을 업데이트하세요.",
    httpOnly:"이 채널은 HTTP 주소만 있어 웹페이지에서 차단될 수 있습니다. 최신 APK 또는 가정용 Hub를 사용하세요.", noUsableLine:"현재 사용 가능한 회선이 없습니다. 다시 검사한 후 시도하세요.",
    connecting:"회선 {index} / {total} 연결 중{attempted}…", switchedTimes:" · 자동 전환 {n}회",
    timeoutOrInterrupted:"연결 시간 초과 또는 재생 중단", autoplayBlocked:"브라우저가 자동 재생을 차단했습니다. 계속 재생을 누르세요.", cannotStart:"재생을 시작할 수 없습니다",
    unsupportedLive:"브라우저가 이 생방송 형식을 지원하지 않습니다", unsupportedHls:"브라우저가 HLS 디코딩을 지원하지 않습니다",
    playingLine:"회선 {index} / {total} · {ms} · {quality}", resumedLine:"회선 {index} / {total} · 재생 재개 · {quality}",
    replayEnded:"프로그램 종료 · 다시 재생할 수 있습니다", probeDone:"검사 완료", probeNone:"아직 검사한 회선 없음",
    probeSummary:"{good}개 사용 가능 · {bad}개 사용 불가{unknown}", probeUnknown:" · {n}개 시험 재생",
    probeResultTitle:"이 기기 사전 검사 결과 · 실제 재생 시 자동 전환", probeStopped:"검사 중지됨", probeKept:"기존 결과 유지",
    probing:"회선 검사 중", probePaused:"검사 일시 중지", probePausedDetail:"{completed} / {total}, 페이지로 돌아오면 계속",
    invalidTable:"채널 목록 형식이 잘못되었습니다", cloudOld:"클라우드가 이전 목록이라 최신 채널 목록을 유지합니다", localLatest:"로컬이 최신입니다",
    tableUpdatedReplay:"채널 목록이 업데이트되어 현재 회선이 변경되었습니다. 다시 재생하세요.", tableUpdated:"채널 목록이 업데이트되었습니다",
    updatedNotSaved:"업데이트했지만 브라우저가 로컬 저장을 허용하지 않았습니다", cloudSynced:"클라우드 채널 목록 동기화 완료 · {time}",
    syncFailedKeep:"동기화가 완료되지 않아 로컬 채널을 유지합니다. {detail}", refreshUpdating:"업데이트 중…", downloadingKr:"한국 채널을 다운로드하는 중…",
    noSourcesConfigured:"공개 버전에는 내장 업데이트 소스가 없습니다. 클라우드 페어링 또는 목록 가져오기를 사용하세요.",
    upstreamDown:"업스트림을 사용할 수 없습니다", cloudNotConfirmed:"클라우드 저장이 확인되지 않았습니다", syncedChannels:"{n}개 채널 동기화 완료 · {time}",
    syncedClick:"{n}개 채널 동기화 완료 · 채널을 선택해 재생", updateFailed:"업데이트 실패, 로컬 목록을 유지합니다. {detail}",
    invalidFile:"파일이 유효하지 않아 기존 목록을 유지합니다", exported:"현재 채널 목록을 내보냈습니다", autoUpdating:"채널 자동 업데이트 중 · 바로 선택 가능",
    fullscreenDenied:"현재 브라우저가 웹 전체 화면을 허용하지 않습니다. 동영상 오른쪽 아래의 전체 화면 버튼을 사용하세요.", fullscreenUnsupported:"현재 브라우저가 웹 전체 화면을 지원하지 않습니다.",
    pipDenied:"현재 브라우저가 PIP를 허용하지 않습니다.", hintBuiltIn:"내장 목록", hintChannels:"채널 {n}개",
    countAll:"채널 {n}개", countFiltered:"{n} / {total}", infoStatus:"{name} · {health}",
  },
};

let language = readSetting("lang", "ko") === "zh" ? "zh" : "ko";
function t(key, vars = {}) {
  const template = I18N[language]?.[key] ?? I18N.zh[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (_, name) =>
    vars[name] === undefined || vars[name] === null ? "" : String(vars[name]));
}
const locale = () => language === "ko" ? "ko-KR" : "zh-CN";

const REASON_KO = {
  "连接超时":"연결 시간 초과", "连接超时或播放中断":"연결 시간 초과 또는 재생 중단", "播放中断":"재생 중단",
  "播放失败":"재생 실패", "格式不支持":"형식 미지원", "网络错误":"네트워크 오류",
  "无法开始播放":"재생을 시작할 수 없습니다", "视频解码失败":"영상 디코딩 실패",
  "内置播放器无法解码或请求受限":"내장 플레이어가 디코딩할 수 없거나 요청이 제한되었습니다", "播放被中止":"재생 중단됨",
  "网络请求失败":"네트워크 요청 실패", "网络请求失败（跨域或连接受限）":"네트워크 요청 실패(CORS 또는 연결 제한)",
  "清单格式无效":"목록 형식이 잘못되었습니다", "空响应":"빈 응답", "内容为空":"내용이 없습니다",
  "清单没有可播放地址":"목록에 재생 가능한 주소가 없습니다", "清单地址无效":"목록 주소가 잘못되었습니다",
  "清单协议不支持":"목록 프로토콜을 지원하지 않습니다", "跳转层级过多":"리디렉션 단계가 너무 많습니다",
  "检测超时":"검사 시간 초과", "浏览器未能预检（跨域或网络限制）":"브라우저 사전 검사 불가(CORS 또는 네트워크 제한)",
  "未返回内容":"응답 내용이 없습니다", "返回网页而非直播流":"생방송 대신 웹페이지가 반환되었습니다",
  "内容不是直播流":"생방송 스트림이 아닙니다", "清单嵌套层级过多":"HLS 목록 중첩 단계가 너무 많습니다",
  "返回内容不是 HLS 清单":"반환된 내용이 HLS 목록이 아닙니다", "直播流播放失败":"생방송 재생 실패",
  "视频解码或播放失败":"영상 디코딩 또는 재생 실패", "无法解析直播清单":"생방송 목록을 분석할 수 없습니다",
  "频道表格式无效":"채널 목록 형식이 잘못되었습니다", "检查中转地址和配对码":"중계 주소와 페어링 코드를 확인하세요",
  "频道数量异常，保留旧表":"채널 수가 비정상이라 이전 목록을 유지합니다", "当前页面无法使用加密同步":"현재 페이지에서는 암호화 동기화를 사용할 수 없습니다",
  "未获取到云端频道表":"클라우드 채널 목록을 가져오지 못했습니다", "频道表过大":"채널 목록이 너무 큽니다",
  "云端未确认写入":"클라우드 저장이 확인되지 않았습니다", "频道数量异常":"채널 수가 비정상입니다",
  "上游不可用":"업스트림을 사용할 수 없습니다", "直播流已结束":"생방송 스트림이 종료되었습니다",
  "浏览器不支持此直播格式":"브라우저가 이 생방송 형식을 지원하지 않습니다", "HLS 媒体加载失败":"HLS 미디어 로드 실패",
  "本机网络检测失败":"이 기기 네트워크 검사 실패", "线路地址无效":"회선 주소가 올바르지 않습니다",
  "加密直播流":"암호화된 생방송", "检测服务不可用":"검사 서비스를 사용할 수 없습니다",
  "跳转层级循环":"리디렉션 루프가 감지되었습니다",
};
function localizeReason(reason) {
  const text = String(reason || "");
  if (language === "zh") return text;
  return REASON_KO[text] || text;
}
const REGION_KO = {"清州":"청주","江原":"강원","济州":"제주","全州":"전주","光州":"광주","釜山":"부산","大邱":"대구","蔚山":"울산"};
const regionName = name => language === "ko" && REGION_KO[name] ? REGION_KO[name] : (name || "");
const formatMs = ms => ms < 1000 ? Math.max(1,Math.round(ms)) + " ms" : (ms/1000).toFixed(ms<10000?1:0) + " s";

let statusState = {key:"defaultStatus",vars:{},error:false};
let noteState = {key:null,vars:{}};
let startState = {key:"chooseChannel",vars:{}};

function renderStatus() {
  const node = el("status");
  node.textContent = t(statusState.key, statusState.vars);
  node.classList.toggle("error", statusState.error);
}
function setStatus(key, vars = {}, error = false) {
  statusState = {key,vars:{...vars},error};
  renderStatus();
}
function renderNote() {
  el("note").textContent = noteState.key ? t(noteState.key, noteState.vars) : t("footerNote");
}
function setNote(key, vars = {}) {
  noteState = {key,vars:{...vars}};
  renderNote();
}
function setStartLabel(key, vars = {}) {
  startState = {key,vars:{...vars}};
  el("start").textContent = t(key, vars);
}
