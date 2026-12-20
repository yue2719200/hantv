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
};
function localizeReason(reason) {
  const text = String(reason || "");
  if (language === "zh") return text;
  return REASON_KO[text] || text;
}
const REGION_KO = {"清州":"청주","江原":"강원","济州":"제주","全州":"전주","光州":"광주","釜山":"부산","大邱":"대구","蔚山":"울산"};
const regionName = name => language === "ko" && REGION_KO[name] ? REGION_KO[name] : (name || "");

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

const cached = readSetting("catalog",null);
let catalog = cached?.revision===4 && Array.isArray(cached.channels) && cached.channels.length ? cached :
  (seed || {schema:1,revision:4,created:0,channels:[]});
if (catalog===cached) {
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
let probeRunning = false, activeUrl = null;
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
function visible(channel) {
  const region = regions[channel.displayName] || "";
  const query = el("query").value.toLowerCase().replace(/\s/g,"");
  if (!(channel.displayName+region+regionName(region)).toLowerCase().replace(/\s/g,"").includes(query)) return false;
  switch (el("filter").value) {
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
  for (const [channel,row] of buttons) {
    const show = visible(channel);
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

const apkPlayer = typeof window.AndroidTV?.liveStart === "function";
const deck = el("deck");
let hideTimer, hintTimer, tapTimer, fillVideo = false;
const isPaused = () => player?.native ? player.paused : video.paused;
const frameHeight = () => player?.native ? player.height : video.videoHeight;
const liveCommand = (action,value=0)=>window.AndroidTV.liveCommand(action,value);

function positionSurface() {
  if (!player?.native) return;
  const bounds = el("screen").getBoundingClientRect();
  const pixels = [bounds.left,bounds.top,bounds.width,bounds.height].map(value=>Math.round(value*devicePixelRatio));
  window.AndroidTV.livePosition(...pixels,fillVideo);
}

function startNative(token,url,fail,wait,compatibility) {
  const directFile = /\.(ts|m2ts|flv|mp4|m4v|mkv|webm)$/i.test(new URL(url).pathname);
  const kind = directFile ? "file" : /\.mpd$/i.test(new URL(url).pathname) ? "dash" : "hls";
  const session = {
    native:true, paused:false, height:0, audios:[],
    set currentLevel(index) {liveCommand("quality",currentLevels[index]?.id || 0)},
    destroy(){
      window.liveEvent = null;
      liveCommand("stop");
      document.documentElement.classList.remove("native-live");
    }
  };
  player = session;
  document.documentElement.classList.add("native-live");
  positionSurface();
  window.liveEvent = (id,event,value)=>{
    if (id!==run || token!==run || player!==session) return;
    if (event==="error") {
      el("liveHint").textContent = "";
      if (value.startsWith("HTTP ")) return fail(value);
      if (value==="ended") return fail("直播流已结束");
      const reason = /DECOD|decoder|FORMAT_UNSUPPORTED/.test(value) ? "视频解码失败" :
        /PARSING|MANIFEST/.test(value) ? "清单格式无效" :
        /TIMEOUT/.test(value) ? "连接超时" : "网络请求失败";
      if (kind==="hls" && !session.height && reason!=="连接超时") return compatibility(reason);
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
      el("liveHint").textContent = "";
      clearTimeout(timeout);
      showDeck();
    }
    if (event==="pending") {
      session.paused = false;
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
  el("switchQuality").textContent = selected ? selected.height+"p" : t("auto");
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
  new ResizeObserver(positionSurface).observe(el("screen"));
  addEventListener("resize",positionSurface);
  addEventListener("scroll",positionSurface,true);
  new MutationObserver(positionSurface).observe(document.querySelector(".player-shell"),{subtree:true,childList:true});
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
    positionSurface();
  };
  deck.onclick = event=>{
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
  let drag;
  deck.onpointerdown = event=>{
    if (tvMode || event.target.closest("button")) return;
    const bounds = deck.getBoundingClientRect();
    drag = {top:event.clientY,side:event.clientX-bounds.left<bounds.width/2?"brightness":"volume",height:bounds.height};
  };
  deck.onpointermove = event=>{
    if (!drag || Math.abs(event.clientY-drag.top)<10) return;
    const amount = Math.round((drag.top-event.clientY)*100/drag.height);
    drag.top = event.clientY;
    const level = window.AndroidTV.liveAdjust(drag.side,amount);
    el("liveHint").textContent = (drag.side==="brightness"?"☀  ":"♫  ")+level+"%";
    clearTimeout(hintTimer);
    hintTimer = setTimeout(()=>el("liveHint").textContent="",900);
  };
  deck.onpointerup = deck.onpointercancel = ()=>drag=null;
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
  video.onwaiting = () => {if (ready) waitingRecovery = true;wait()};
  video.onstalled = () => {if (ready) waitingRecovery = true;wait()};
  video.onpause = () => {if (ready) clearTimeout(timeout)};
  video.onerror = () => fail(errorText());
  video.onended = () => {
    if (token!==run) return;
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

function nextUri(text) {
  const lines = text.split(/\r?\n/).map(line=>line.trim());
  for (let index=0;index<lines.length;index++) {
    if (!lines[index].startsWith("#EXT-X-STREAM-INF")) continue;
    for (let next=index+1;next<lines.length;next++) {
      if (lines[next] && !lines[next].startsWith("#")) return lines[next];
    }
  }
  return lines.find(line=>line && !line.startsWith("#")) || "";
}

function looksLikeMedia(sample,length,text) {
  if (length>=3 && sample[0]===70 && sample[1]===76 && sample[2]===86) return true;
  if (length>=377 && sample[0]===0x47 && (sample[188]===0x47 || sample[376]===0x47)) return true;
  if (length>=4 && sample[0]===0x1a && sample[1]===0x45 && sample[2]===0xdf && sample[3]===0xa3) return true;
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

async function probeBrowser(target, epoch) {
  const controller = new AbortController();
  activeControllers.add(controller);
  const started = performance.now();
  let timedOut = false;
  const timer = setTimeout(()=>{timedOut=true;controller.abort()},PROBE_TIMEOUT_MS);
  try {
    for (let step=0;step<5;step++) {
      const response = await fetch(target,{signal:controller.signal,credentials:"omit",cache:"no-store",redirect:"follow"});
      if (!response.ok) return {state:"bad",reason:"HTTP "+response.status};
      const reader = response.body?.getReader();
      if (!reader) return {state:"bad",reason:"未返回内容"};
      const sample = new Uint8Array(8192);
      let length = 0;
      while (length<sample.length) {
        const {done,value} = await reader.read();
        if (done) break;
        const chunk = value.subarray(0,sample.length-length);
        sample.set(chunk,length);
        length += chunk.length;
        if (length>=512 && sample[0]!==35 && !(sample[0]===0x47 || sample[0]===0x1a)) break;
      }
      reader.cancel().catch(()=>{});
      if (!length) return {state:"bad",reason:"内容为空"};
      const text = new TextDecoder().decode(sample.subarray(0,length)).trim();
      if (text.startsWith("#EXTM3U")) {
        const item = nextUri(text);
        if (!item) return {state:"bad",reason:"清单没有可播放地址"};
        let next;
        try {next = new URL(item,response.url).href} catch {return {state:"bad",reason:"清单地址无效"}}
        if (!/^https?:/i.test(next)) return {state:"bad",reason:"清单协议不支持"};
        target = next;
        continue;
      }
      if (/<MPD[\s>]/i.test(text)) return {state:"unknown",reason:"DASH"};
      if (looksLikeMedia(sample,length,text)) {
        return {state:"ok",ms:Math.round(performance.now()-started)};
      }
      return {state:"bad",reason:/^<(!doctype|html)/i.test(text)?"返回网页而非直播流":"内容不是直播流"};
    }
    return {state:"bad",reason:"跳转层级过多"};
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
  probeRunning = true;
  el("retest").textContent = t("stopProbe");
  setProgress(0,total);
  for (const task of tasks) {
    task.group = task.channel===current && !task.index ? 0 : task.priority<=10 ? 1 : visible(task.channel) ? 2 : 3;
  }
  tasks.sort((left,right)=>left.group-right.group || left.index-right.index || left.priority-right.priority);
  let cursor = 0;
  const takeTask = () => tasks[cursor++];
  const earlySort = setTimeout(()=>{if (generation===epoch) refreshOrder()},1800);
  const worker = async () => {
    while (cursor<tasks.length && generation===epoch) {
      if (document.hidden) return;
      const task = takeTask();
      if (!task) return;
      const {channel,url} = task;
      const previous = health.get(url);
      const result = await probe(url,epoch);
      if (result.cancelled || generation!==epoch) return;
      if (previous===health.get(url) && url!==activeUrl) recordHealth(url,result,false);
      for (const owner of owners.get(url) || [channel]) paint(owner);
      if (el("filter").value==="good") {
        for (const owner of owners.get(url)) buttons.get(owner).hidden = !visible(owner);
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

function apply(data, cloud = false, deferWhilePlaying = false) {
  if (data.schema!==1 || !Number.isSafeInteger(data.created) || !Array.isArray(data.channels) ||
    data.channels.length<30 || data.channels.length>2000 || data.channels.some(channel=>
      typeof channel.displayName!=="string" || typeof channel.replay!=="boolean" || !Array.isArray(channel.urls) ||
      channel.urls.length>32 || (!channel.urls.length && channel.pending!==true) ||
      channel.urls.some(url=>!supportedUrl(url))))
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

const proxyBridge = window.AndroidTV && typeof window.AndroidTV.proxyState === "function"
  ? window.AndroidTV : null;
let proxyState = null;
let proxyAutoRetried = false;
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
  if (state.phase === "connected") return t("proxyConnected");
  if (state.phase === "error") {
    const reason = t(proxyReasonKeys[state.error] || "proxyCore");
    return t("proxyError",{reason});
  }
  return t("proxyUnconfigured");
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
}
function pollProxyState(force = false) {
  if (!proxyBridge) return;
  try {
    renderProxyState(JSON.parse(proxyBridge.proxyState()), force);
  } catch {
    el("proxyStateText").textContent = t("proxyCore");
  }
}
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
  setInterval(pollProxyState,1200);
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
        if (index===2) return "";
        throw error;
      }
    }));
    const latest = snapshot(lists);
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
el("query").oninput = filterRows;
el("filter").onchange = ()=>{
  if (rankCatalog()) draw();
  else filterRows();
  el("rows").scrollTop = 0;
  if (!playbackActive()) {
    const first = catalog.channels.find(visible);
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
    requestAnimationFrame(positionSurface);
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
  return catalog.channels.filter(visible);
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
  document.addEventListener("keydown",guideKeys,true);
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
function guideKeys(event) {
  if (el("panel").open || event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key;
  const active = document.activeElement;
  const confirm = key==="Enter" || key===" ";
  const vertical = key==="ArrowUp" || key==="ArrowDown";
  const step = key==="ArrowUp" || key==="ArrowLeft" ? -1 : 1;
  const capture = ()=>{event.preventDefault();event.stopImmediatePropagation()};
  if (key==="Escape") {
    capture();
    tvHandleBack();
    return;
  }
  if (cinemaActive()) {
    if (apkPlayer && !event.repeat && deckKeys(key,confirm)) return capture();
    if (!vertical && !confirm && !["ArrowLeft","ArrowRight"].includes(key)) return;
    capture();
    if (event.repeat) return;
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
    return;
  }
  if (active===el("query") && !vertical && key!=="Enter") return;
  if (confirm && active===el("query")) {
    capture();
    focusGuideList();
    return;
  }
  if (confirm && event.repeat && active.tagName==="BUTTON") return capture();
  if (!vertical && !["ArrowLeft","ArrowRight"].includes(key)) return;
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
    else actions[0].focus();
  } else if (actions.includes(active)) {
    if (key==="ArrowLeft") focusGuideList();
    else move(actions).focus();
  } else focusGuideList();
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
  if (guideMode && document.activeElement.closest("#groups,.controls,.player-head,.search,#start")) {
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

let lastToolbarFocus = null;
document.addEventListener("focusin",event=>{
  if (headerControls().includes(event.target)) lastToolbarFocus = event.target;
});
el("panel").addEventListener("close",()=>{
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
  const target = event.target;
  const tag = target?.tagName || "";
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
  if (event.ctrlKey || event.metaKey || event.altKey) return;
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
    } else if (tvMode && inControls) {
      focusCurrentRow();
    } else if (rows.length) {
      focusRow(rows[0]);
    }
    return;
  }
  if (event.key==="ArrowUp") {
    event.preventDefault();
    if (rowIndex>0) {
      focusRow(rows[rowIndex-1]);
    } else if (rowIndex===0) {
      if (tvMode) {
        const target = header.includes(lastToolbarFocus) ? lastToolbarFocus : (el("settings").offsetParent!==null ? el("settings") : header[0]);
        target?.focus({preventScroll:true});
      }
    } else if (inControls) {
      focusCurrentRow();
    } else if (inHeader) {
      if (!tvMode && rows.length) focusRow(rows[rows.length-1]);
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
});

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
if (!pairing && !invite && catalog===seed && catalog.channels.some(channel=>channel.pending)) el("refresh").click();
setInterval(()=>{if(!document.hidden) sync(pairing)},120000);
window.addEventListener("pagehide",()=>{
  cancelNativeProbes();
  if (healthDirty) persistHealth();
});
document.addEventListener("visibilitychange",()=>{
  if (document.hidden && healthDirty) persistHealth();
  if (!document.hidden) {
    sync(pairing);
    if (!probeRunning) measure();
  }
});
