# 架构设计

## 0.5.7 资产隔离、R8 瘦身与可中断代理状态机

- Android 构建变体资产正式分流：`android/app/src/main/assets/` 仅保留共用 `vpn/` Geo 规则与许可，`debug`/`release` 经独立 `src/public/assets` 仅打包脱敏 `app-public.html`，`local` 仅打包 `src/local/assets/app-local.html`，消除双份 HTML 冗余；`local` 与 `release` 开启 R8 代码/资源裁剪。
- `ProxyCore` 使用 `AtomicLong opSeq` 与活跃连接句柄隔离异步订阅更新与停用/退出指令，并通过 `ProxyConfig.Builder.addBypassRule` 为局域网段和本地资源放行直连。
- CI 同步运行 Node 与 Android JUnit 4 双端测试，`scripts/release.mjs` 固化版本校验、公开产物审计、APK 验签对齐与 ZIP 资产边界检查。

## 0.5.6 公开产物隔离、前端模块化与 ABI 分包

- 公开构建与私用构建彻底解耦：`scripts/build-sync.mjs` 输出的 `TV.html`、`TV-Sync.html`、`app-public.html` 和 `work/site/index.html` 固定保持 `const sources = /*SOURCES*/[]; const sourcePolicy = /*POLICY*/{};`，仅包含脱敏频道底表；`scripts/public-audit.mjs --artifacts` 在 CI 和公开同步前强制校验全部公开 HTML 构建产物，防止本机播放列表 URL 或私有策略进入公开分发面。
- 播放端脚本由单文件拆分为 `sync/watch/01-i18n.js` 至 `07-controls.js` 七个按职责划分的源码片段，由 `scripts/watch-bundle.mjs` 统一拼接注入构建模板，测试可直接按模块拼装并验证真实浏览器状态机行为。
- Android 侧在保持单 Media3 实例复用的基础上，打通 `ProxyCore.StateListener -> LocalActivity -> window.onProxyState` 事件推送并联动清理 OkHttp 连接池；`android/app/build.gradle` 启用 `arm64-v8a` / `armeabi-v7a` / `universalApk` 分包并排除 `x86`/`x86_64` 原生库，同时纳入 `android/app/src/test` JUnit 4 单元测试覆盖核心逻辑。

## 0.5.5 公开与私有仓库分离

- 公开仓库 `hantv` 保存通用源码、CI、`public-data/channels.json` 与 `public-data/public-site.json`。频道表由公开脱敏构建生成，经专门审计确认无查询参数、凭据、内网主机与 `urlRules`；公开站登记只包含 URL、可见范围和用途字段，不包含 KV ID。
- 私有仓库 `hantv-private` 以公开提交为基线，再增加 `private/` 叠加层：源预设、域名与归属规则、原始快照、完整频道路线表以及个人 `wrangler.jsonc`。它不是秘密保险箱，写入密钥、配对码、中继密钥、订阅和含凭据页面仍然留在本机。
- `publish-github.mjs` 生成并验证公开仓库；`publish-private-github.mjs` 只从公开导出仓库的已跟踪文件复制通用代码，再叠加私有数据，从而避免两套源码漂移。私有导出执行文件路径检查、完整测试与演示构建，但不允许同步令牌或私钥路径。
- `npm run github:sync`、`github:sync:private`、`github:sync:all` 分别更新公开库、私有库或依次更新两库。公开 CI 继续在干净检出中运行公开审计和演示构建。

## 0.5.4 源码发布边界与本地源策略

- `src/config.mjs`、前端默认值和构建脚本不再包含真实播放列表 URL。本地列表来自被忽略的 `data/source-presets.json` 或 `data/config.json`，源快照位于 `data/sources/`；没有启用源时刷新直接报错，避免生成空目录。
- 仅本机需要的域名、路径后缀和同名 URL 归属规则移入被忽略的 `data/source-policy.json`。`snapshot()` 仍保持通用匹配机制；公开脱敏快照不接收这些规则，也不输出 `urlRules`，私人本地快照才内嵌必需规则供 Android 私有表验证。
- `scripts/public-audit.mjs` 对 Git 跟踪文件执行路径和内容双重检查。路径规则排除 `data/`、`work/`、`outputs/`、私人 Android 资产、生成频道表、Wrangler 实配和密钥；内容规则拒绝真实媒体 URL、Worker 主机、硬编码秘密、个人 Windows 路径、配对运行时和原始 M3U。
- `scripts/publish-github.mjs` 只向项目内专用的 `work/github-export` 复制白名单文件。它先与远端同步再清空工作树，映射公开 README，选择性复制 Android 通用源码，随后在导出目录执行依赖安装、测试、演示构建和二次审计。主项目工作树、`outputs/`、`data/` 与私人生成物不会执行整体 `git add`。
- GitHub Actions 在干净检出中重复执行测试、公开审计、演示构建、二次审计和跟踪文件无变化检查。公开仓库只保存通用源码；个人仓库先维持私有，待人工确认后再决定是否公开。

## 0.5.3 APK 原生线路预检

- `LocalActivity` 持有独立 `StreamProbe`。网页仍用 `window.AndroidTV.liveProbe(id, url)` 下发任务、`liveProbeCancel(id)` 取消任务，Java 通过 `window.liveProbeResult(id, json)` 回传，页面只接收 `state / ms / reason`，频道地址和响应正文不进入回传桥。
- `StreamProbe` 使用独立 OkHttpClient、8 线程固定池和每次任务 6.5 秒总预算，不占用 `LivePlayer` 的播放连接池。它最多跟随 5 次重定向、访问 10 个资源、嵌套 4 层清单；主清单按分辨率与码率取前 3 个候选，媒体清单从末尾取 2 个分片，避免直播首片过期造成误判。
- 采样识别 HLS 主/媒体清单、TS、FLV、ID3/ADTS 与 MP4 的 `ftyp/moof/styp`；上游 HTTP 状态、HTML 假流、DASH、AES-128、循环跳转和超时分别归类。加密或无法嗅探结构的类型返回 `unknown`，不把不确定结果伪装成不可用。
- 请求代理由 `ProxyCore.playbackProxy()` 提供，与原生 Media3 播放走同一应用内 iKuuu/Mihomo 分流。HTTP 断开或本机解析失败只影响本机预检，不引入系统 VPN、不改变其他应用。iOS、桌面和公开网页没有这个桥接，继续使用浏览器 `fetch` 与 SWF/HLS 兼容路径。
- 页面把原生结果写入与浏览器相同的新鲜健康记录，增加 `source` 字段以区分探测来源。旧版因跨域留下的 `unknown + browser` 会在 APK 升级后重测；原生 `unknown` 则保留到 TTL 过期或手动复测，避免每次启动反复打无效源。
- 取消会令任务 `Call.cancel()` 并从活动表移除，监听端还会丢弃旧 `generation` 的结果。JS 侧保留 7.5 秒看门狗，防止原生线程或 WebView 桥异常时永久挂住检测队列。
- 预检只证明本机能取得清单与媒体样本，不证明特定硬件能解码，也不保证长期连续播放；最终播放仍由 Media3 / hls.js 尝试并从可用线路中换线。

## 0.5.2 原生播放器复用、轨道选择与续看状态

- `LivePlayer` 在 Activity 生命周期内复用一个 Media3 `ExoPlayer`。切台与重试只停止、清空上一媒体项并准备新媒体项，Activity 真正销毁时才释放引擎。`generation` 令牌继续隔离旧会话回调。
- 直播缓冲使用 8–24 秒上限、1 秒准备门槛与 2 秒重缓冲门槛，优先保证时间连续性；启用音频焦点和耳机拔出处理。缓冲参数属于经验配置，需要实体电视和慢源的长时验证，不能把模拟通过当作稳定性证明。
- `onTracksChanged` 输出实际支持且解码器接受的视频/音轨列表。视频档位带媒体高度与码率，网页选择后传轨道 ID，Media3 用 `TrackSelectionOverride` 精确锁定；自动模式清除视频覆盖。音轨只在 APK 原生播放存在两条以上真实轨道时显示，循环切换后用 `TrackSelectionOverride` 锁定，网页端不显示伪入口。
- 原生层返回画面尺寸、音轨列表、缓冲、暂停、恢复、首帧和错误；网页继续管理选台、状态、线路队列、代理与播放模式。由于音轨是 APK 专属能力，它只挂在透明控制层，不影响 iOS、桌面或其他浏览器。
- `LocalActivity.onPause` 记录原生引擎或 WebView 回退播放是否在运行，暂停后仅在原状态为播放时自动恢复；用户暂停保持暂停。遥控器 `MEDIA_PLAY`、`MEDIA_PAUSE`、`MEDIA_PLAY_PAUSE` 分别映射为明确播放、明确暂停和切换。
- 只有首帧或网页播放器真正 `playing` 后才写入设备级 `lastChannel`。重开时先尝试选回该频道，再回退首台，不自动起播；收藏、上次稳定线路和当前频道仍各自保存在设备本地。
- 本轮只吸收公开项目的交互和 Media3 正式 API 做法，没有复制 IPTVnator、Dispatcharr 或 TiviMate 的源码，也没有加入转码、服务端会话或 EPG 等重依赖。

## 0.5.1 APK 原生播放器与全屏控制

- `LocalActivity` 在 WebView 下方增加由 `LivePlayer` 管理的 TextureView。网页仍负责选台、线路检测、频道表同步和启动逻辑，原生层只负责媒体解码、渲染与设备音量/亮度控制。
- `LivePlayer` 使用 AndroidX Media3 ExoPlayer 1.5.1，并按扩展名或清单类型选择 HLS、DASH 或渐进媒体。MPD 和 M3U8 显式指定 MIME，播放失败时启用解码器回退；OkHttp 数据源复用 `ProxyCore.playbackProxy()`，播放请求继续遵循应用内 iKuuu 分流。
- 原生层通过页面提供的屏幕坐标、DPR 和窗口尺寸定位画面，支持适应与铺满。播放器首次渲染、缓冲、暂停、最终帧高度与错误回传网页，旧播放会话的迟到回调会被忽略。
- 原生 HLS 在首个画面之前遇到清单解析或初始解码失败时，回退现有 WebView `hls.js`。HTTP 状态错误直接换线路；画面出现后的中断按普通断流换线处理，避免每条失效线路重复启动两套解码器。
- APK 全屏与预览层新增自动隐藏控制栏，提供上一台、暂停/继续、下一台、回到直播边缘、换线、清晰度和画面比例。遥控器左右选择操作、确认执行、上下换台、返回退出；触控支持单击显示、双击暂停、左右区域上下滑动调节亮度或音量。电脑与 iOS 不显示这一 APK 控制层。
- 频道表增加识别 DASH 与常见容器地址。实际可播放性仍取决于上游编码、加密/DRM、服务器限制和机顶盒硬件解码能力；扩展名只决定尝试入口，不代表该设备支持全部编码。

## 0.5.0 HanTV 品牌、韩语默认与 APK 应用级 iKuuu 代理

- 品牌与图标：`strings.xml`、`sync/watch.html`、PWA manifest 和图标生成脚本统一为 HanTV 韩视；首启默认韩语，用户已保存的语言优先。
- APK 原生层新增 `ProxyCore`、`ProxyProfile`、`IkuuuActivity`。不声明 `VpnService` 或 `BIND_VPN_SERVICE`，避免 Android TV / 小米盒子的系统 VPN 限制。
- `ProxyCore` 把 iKuuu 的 Clash / Mihomo 订阅下载到应用私有目录，清理外部控制器、TUN、监听端口等字段，追加固定 `127.0.0.1` 的随机端口和 `allow-lan: false`，启动 `libmihomo-android` v0.3.22。
- 仅通过 AndroidX `ProxyController.setProxyOverride` 让本应用 WebView 走本地 HTTP 代理；视频仍由 WebView 内的 hls.js / mpegts.js 拉取。其他应用和系统流量不变，退出时清除覆盖并停止监听。
- 本地端口存在分流规则：国内/私网等按订阅规则 DIRECT，需要的线路按代理组出站。节点或订阅异常不改变频道表；规则判为 DIRECT 的请求不依赖节点，规则指向代理的请求仍会失败。`暂停加速` 立即清代理并让本应用 WebView 恢复全部直连；应用前台时每 10 秒检查本地监听，内核意外退出会清除 WebView 代理并提示重试。启动或更新失败时保留可工作的旧配置，否则清除代理。
- 只有 APK 有上述原生能力；iOS Safari、桌面 HTML 和 Cloudflare 页面不加载代理内核。订阅地址和节点不写入 `localStorage`、频道快照或 Worker。
- 第三方内核为 GPL-3.0：AAR、离线 Geo 规则与许可证随 APK；范围和再分发条件见 `THIRD_PARTY_NOTICES.md`。

## 0.4.3 WebView 统一播放器、后台检测与电视交互

- Android `LocalActivity` 从原生 `VideoView` 改为 System WebView 壳，加载与电脑相同的单文件网页播放器，通过 `hls.js / MSE` 处理 SBS 等嵌套 HLS，并允许内层 HTTP 清单。本地包内置 `app-local.html`，公开包内置 `app-public.html`。
- 打开页面后自动检测全部线路。点击频道、起播或自动换线不改动检测 epoch，也不再调用 `cancelProbe()`；只有用户点“停止检测”才取消。页面从后台返回时恢复未完成任务。
- 自动更新、手动更新和云端同步在播放期间只写入 `deferredCatalog`，`stopPlayback()` 后再应用，避免后台刷新中断当前播放。
- 检测并发按设备改为桌面 10、电视 8、手机 6，单 URL 超时 6.5 秒；当前频道与可见频道优先，按 URL 去重，坏记录 1 小时 TTL，可用记录 30 分钟 TTL；手动复测仍全量重跑。
- 界面提供 `中文 / 한국어` 并持久化到本机。TV 模式放大焦点框和字号，暴露 `tvHandleBack()` 与 `tvRemoteKey()`，分别处理返回层级和频道加减、播放暂停、菜单、信息键。
- 本地 `assembleLocal` 关闭 `debuggable`，只减少系统对调试包的提示概率；仍使用 Android Debug 证书自签名，不能排除小米盒子或 HyperOS 的未知来源确认。实体设备尚未验收。

## 0.4.2 本地私人底表与公开底表分离

- `scripts/build-sync.mjs --seed` 继续生成脱敏的 `android/app/src/main/assets/channels.json`，供公开 `TV.html`、PWA 和 `assembleDebug` 使用；查询参数线路不会进入公开页面。
- `scripts/build-private.mjs` 生成完整 `TV-Home.html` 的同时，将完整本地快照写入 `android/app/src/local/assets/channels.json`。Android `local` 构建类型用同路径资源覆盖公开底表，输出个人使用的完整线路 APK。
- 本地底表带构建时间；`ChannelStore` 启动时比较内置表与旧缓存时间，较新的完整底表优先，避免升级后继续读取旧的脱敏缓存。之后 Cloudflare 下载到更新时间更晚的加密表时，仍正常覆盖。
- 完整底表、私人 APK、`TV-Home.html` 与 `android/app/src/local/` 都只留作本人使用，不能放进公开站点、公开压缩包或源码发布。

## 0.4.0 多端统一优化

- `sync/watch.html` 与 `sync/watch.js` 是浏览器、iOS Safari、桌面中继和云端站点的同一播放核心。HTML 只保留 `/*RUNTIME*/` 与 `/*SEED*/` 两个显式注入点，私人版注入 `owner`，桌面中继注入 `routes` 与 `desktop`；构建器找不到或重复找到标记会直接失败。
- 播放器点击前按线路保存最近健康状态（7 天上限、30 分钟新鲜期），区分可用、较慢、不可用、待试播与原因。0.4.0 的起播会取消检测；0.4.3 已改为仅手动停止才取消，见上方当前架构。
- 浏览器播放器提供收藏、筛选、品质选择、画中画、全屏、重试、导入导出与遥测状态；状态只保存在当前设备，频道表由 AES-GCM 加密后经 Cloudflare KV 跨设备同步。
- `work/site` 额外生成 Web App Manifest、192/512 图标与 App Shell Service Worker。Service Worker 只处理同源 GET 与页面导航，绕过 `/tv`；视频直播仍由设备直连上游。
- 频道同步页的私人模式通过 `/*PRIVATE_CONFIG*/` 注入，同一文件同时支持通用同步和内置凭据的私人同步；`scripts/build-private.mjs` 统一生成 `TV-Home.html` 与 `TV-Private-Sync.html`。
- 0.4.0 的 Android `LocalActivity` 使用内置频道表和直连 `VideoView`；0.4.3 已替换为 System WebView 统一播放器。

## 0.3.0 跨端播放器

scripts/build-sync.mjs 将解析、排序、内置快照和 hls.js 打入单个 HTML。公开静态部署只取 work/site，KV 只存加密频道表。电脑私人版由 scripts/build-private.mjs 单独生成，仅放在本机。各终端自行检测媒体并直接播放，检测结果不跨设备同步。Android 采用系统播放器，网页优先原生 HLS，回退 hls.js。

## 0.2.0 新增的独立路径

浏览器单文件页面复用 M3U 解析与排序，生成 schema 1 快照，AES-GCM 加密后经 Worker PUT /tv 写入 KV。Android LocalActivity 在前台通过 ChannelStore 下载、解密、校验时间与数量，再使用 AtomicFile 更新应用私有文件。无缓存时读 assets/channels.json。VideoView 直连 HLS。云端不转发直播，电脑与电视无需局域网互通。详见 [部署](SYNC.md)。

## 0.1.0 起沿用的 Hub 路径

## 1. 设计目标与边界

源选 TV 采用“**一个家庭 Hub + 同一套 PWA 屏体 + Android TV WebView 薄壳**”的结构，核心目标如下：

- 代理拉源、频道归并、并发探测、优选和媒体中继集中在常开 Hub；
- 电视盒子、手机和第三方 M3U 播放器只访问 Hub；
- 点击播放前展示每条线路的最近实测状态、延迟与时间戳；
- 同一频道只展示一次，候选 URL 作为平替线路；
- 中继只访问目录内候选及其 HLS 子资源，不接受任意远程 URL。

非目标（`0.1.0` 未实现）：转码/转封装、录制、时移、EPG、用户账户体系、历史成功率、手动置顶/排除、原生 iOS App、Android Media3 播放 Activity。

## 2. 总体拓扑与数据流

```text
 技术来源（HTTP/HTTPS M3U）         候选媒体源（HLS / TS / FLV / MP4）
             │                                    ▲
             │ fetch.proxyUrl（若配置）            │ 探测 / 中继出站
             ▼                                    │
 ┌──────────────────────── 源选 TV Hub（Node.js） ─┴────────────────────────┐
 │  1. 定时拉取 M3U，ETag / Last-Modified，失败回退本地快照                 │
 │  2. 解析条目 → URL 规范化精确去重 → 名称规范化/别名归并 → 身份冲突标记   │
 │  3. 持久化 catalog.json；SSE 广播刷新与目录变化                          │
 │  4. 并发探测候选 → 首轮失败项延迟复测 → 评分排序 → 回写目录              │
 │  5. 暴露静态 PWA、JSON API、SSE、/playlist.m3u、签名 /relay             │
 └─────────────────────────────────────────────────────────────────────────┘
              │ 局域网 HTTP（或反代 HTTPS）
              ├── 桌面 / 手机浏览器 PWA
              ├── iPhone / iPad 添加到主屏幕
              ├── Android TV WebView APK
              └── TiviMate 等 M3U 客户端
```

关键数据流：

1. **更新流**：`定时器 / 页面刷新` → `IptvService.refreshNow()` → 拉取每个启用源 → 保存快照 → `parseM3u()` → `dedupeEntries()` → `buildCatalog()` → 写 `catalog.json` → SSE 广播 → 进入全量探测。
2. **探测流**：`executeProbe()` → `probeMany()` → `probeCandidate()` → HTTP/HLS 解析 → 结果分批原子写盘并广播 → 首轮可重试错误延迟 800 ms 再测 → 最终重算评分与排序。
3. **播放流**：PWA 点击频道 → 选择候选 `playPath=/relay/<candidateId>` → Hub 请求上游 → 若为 HLS，重写清单中所有变体/分片/密钥/初始化 URI 为 `/relay/<id>/r?t=<ciphertext>` → 浏览器 `hls.js`/原生 HLS 或 `mpegts.js` 拉取 → 失败时切换自动队列中的下一条非冲突线路。
4. **TiviMate 流**：客户端轮询 `/playlist.m3u` → Hub 从当前目录筛选最近状态为 `verified` / `degraded` 且无身份冲突的候选 → 输出指向 Hub 中继地址的 M3U。

## 3. 模块边界

### 3.1 服务端 `src/`

| 模块 | 职责 | 主要边界 |
|---|---|---|
| `src/server.mjs` | HTTP 路由、静态文件、CSP、管理鉴权、mDNS 广播、进程入口 | 不包含探测/归并业务细节；应用装配与传输层 |
| `src/service.mjs` | 生命周期、配置更新、源拉取、调度、探测编排、SSE、原子持久化 | 维护单例 `catalog` / `refreshState`；串行化刷新与探测 |
| `src/config.mjs` | 默认配置、合并校验、代理 URL 校验与脱敏、设置补丁 | 代理密码只保存在配置文件；API 只返回掩码 |
| `src/m3u.mjs` | M3U 解析、频道名清洗、别名归一、URL 规范化、精确去重、分组、M3U 导出 | 不发起网络请求，纯数据转换 |
| `src/catalog.mjs` | 频道/候选构建、身份冲突降权、评分、排序、统计、探测结果应用 | 确定公开目录的数据形状 |
| `src/probe.mjs` | 单候选 / 批量探测、HLS/TS/FLV/MP4 识别、错误分类、并发控制 | 访问网络但无持久化状态 |
| `src/hls.mjs` | HLS 主/媒体清单解析、变体选择、URI 解析与重写、清晰度标签 | 纯解析/重写工具 |
| `src/http.mjs` | 安全 URL 校验、重定向策略、代理 Agent、超时与读取上限 | 所有主动出站的统一入口；SSRF 边界集中在此 |
| `src/relay.mjs` | 中继密钥、AES-256-GCM 令牌、HLS 清单改写、Range/响应头转发、Cookie 保持 | 仅中继目录候选和签名子资源 |
| `src/cli.mjs` | `status / refresh / probe / export / config` 命令行 | 复用 `IptvService` 与 `buildM3u` |
| `src/util.mjs` | 时间、哈希、原子写入、错误分类等基础函数 | 无业务状态 |

### 3.2 前端 `public/`

| 文件 | 职责 |
|---|---|
| `index.html` | 应用骨架、无障碍标签、播放器/详情/设置/安装对话框 |
| `styles.css` | 响应式大屏与移动布局、焦点态、状态颜色与动效 |
| `app.js` | 目录归一、SSE/轮询、筛选/搜索、详情、单线与整频道复测、设置保存、管理令牌 `sessionStorage` 与 401 处理、播放队列与故障切换 |
| `identity-utils.js` | 身份冲突名称标准化、冲突判断与自动切换安全判定 |
| `sw.js` | 仅缓存 App Shell 静态资源；显式绕过 `/api`、`/relay`、`/playlist.m3u` |
| `manifest.webmanifest`、`icons/` | PWA 安装元数据与图标 |
| `vendor/hls.min.js`、`vendor/mpegts.min.js` | 本地自托管播放器，不依赖外部 CDN；附 Apache-2.0 许可证 |

### 3.3 Android 壳 `android/`

`MainActivity.java` 是单一 Activity：

- 使用 `NsdManager` 发现 `_yuauxuantv._tcp`，并申请 Wi-Fi MulticastLock；发现失败可由用户手填地址。
- 连接前请求 `/api/health`，成功后写入 `SharedPreferences` 并加载 Hub 首页。
- 配置 WebView：JavaScript、DOM Storage、硬件加速、媒体自动播放、禁止混合内容、禁止文件访问。
- 接管自定义全屏 View、屏幕常亮、方向键焦点、返回键、菜单键与长按返回。
- 旧版 Hub 壳的 `MainActivity` 不使用 Capacitor，也不直接集成 Media3；0.5.1 本地播放壳由 `LocalActivity` 单独接入 Media3，见本文开头的当前架构。

### 3.4 自动化测试 `test/`

- `m3u.test.mjs`：频道命名、别名归并、URL 去重、身份冲突、评分、HLS URI 重写与 M3U 导出（含默认过滤身份冲突、显式 `all` 保留）。
- `frontend-actions.test.mjs`：`blocked` 状态样式与不可观看筛选、管理令牌仅使用 `sessionStorage`、写入 `X-Admin-Token`、401 处理及无 `localStorage` 的静态断言。
- `frontend-identity.test.mjs`：身份冲突名称归一、旧字段兼容、警示文案、自动切换排除与前端接线静态检查。
- `probe.test.mjs`：本地 fixture 的 HLS、MPEG-TS、403、HTML 假流、错误清单、未知协议。
- `service-relay.test.mjs`：端到端源拉取、去重探测、公开目录脱敏、M3U 导出、HLS 中继重写、篡改令牌、跨候选令牌、旧格式拒绝。

当前共 **6 个测试文件、24 项测试**，其中 `service-relay.test.mjs` 还覆盖瞬态连接重置后延迟复测恢复；另有真实 Hub、Chromium 与 APK 静态验收，详见 [TESTING.md](TESTING.md)。

## 4. 持久化数据与原子性

默认目录为 `data/`，可用 `YUANXUAN_DATA_DIR` 覆盖：

| 文件 | 内容 | 敏感性 |
|---|---|---|
| `config.json` | 服务器、代理、探测参数、源列表、安全配置 | 可能含明文代理密码 |
| `catalog.json` | 当前逻辑频道、候选 URL、请求头、最近探测结果、源状态 | 可能含签名/token URL 与自定义请求头 |
| `sources/<sourceId>.m3u` | 每个源最近一次成功拉取的原始快照 | 可能含临时签名参数 |
| `relay-secret.txt` | 首次生成的 32 字节随机十六进制密钥 | 中继密钥；POSIX 下尝试 `0600` |

`writeJsonAtomic()` / `writeTextAtomic()` 采用同目录临时文件后重命名，降低进程中断造成半写文件的风险。读取损坏的 JSON 目录时回退为空目录，不会主动删除源快照。

### 源更新与容错

- 请求带 `If-None-Match` / `If-Modified-Since`；`304` 时复用本地快照。
- 拉取结果最大 16 MiB，必须返回 `2xx` 且正文以 `#EXTM3U` 开头并至少解析出 1 条频道。
- 拉取失败但本地有快照时，状态标为 `stale` 并继续使用快照；没有快照则对应源为 `error`。
- 若本轮所有源均无条目但旧目录仍有频道，保留旧目录并只更新源状态。
- 重新构建目录时按候选 URL 复用上一次探测结果，避免每次拉源都清空健康信息；新 URL 初始为 `unknown`。
- 调度器每 30 秒检查一次：目录年龄达到 `fetch.refreshMinutes`（默认 30）则“拉源 + 探测”，否则探测年龄达到 `probe.intervalMinutes`（默认 15）则仅全量探测。

## 5. 去重、频道归并与评分

### 5.1 URL 层去重

`normalizeEntryUrl()` 会：

- 去掉 fragment；
- 去掉 `utm_*`、`fbclid`、`gclid`、`igshid`；
- 保留鉴权 token、签名、`sid`、`secret` 等业务参数。

同一规范化 URL 只保留一个候选，并合并 `sourceIds` / `sourceNames`。如果相同 URL 在条目中被赋予不同频道名键或不同 `tvg-id`，候选标记 `identityConflict=true` 并保留 `conflictingNames` / `conflictingEpgKeys`。公开 API 不返回 URL 与自定义请求头。

### 5.2 频道层归并

- 统一 NFKC、大小写、标点与空白；
- 去除 `[KR]`、`HD/FHD/SD/1080p/720p`、`H264/HEVC`、`Live/Backup/Alt/Mirror`、`高清/超清/直播/备用/线路 N` 等装饰；
- 使用内置别名表将 `MBC TV`、`MBC1`、`MBC KR` 归入 `mbc`，`SBS TV`、`SBS1` 等归入 `sbs`；
- `MBC Chungbuk`、`MBC Drama`、`MBC Sports+`、SBS 地方台/子频道保持独立，不做前缀模糊合并；
- 分组取出现频率最高的名称键，并用偏好名称或原名称展示。

### 5.3 评分

候选分数由 `scoreProbe()` 计算，供目录排序与首选线路选择：

| 项目 | 分值 |
|---|---:|
| 状态基础分 | `verified=1000`、`degraded=600`、`unknown=120`、`unsupported=10`、`offline=0`；`blocked` 未单列，按 `0` |
| TTFB | 可播状态下最多 `+100`，延迟越低加分越高 |
| 清晰度 | `2160p +80`、`1080p +55`、`720p +35`、`480p +15` |
| 首分片吞吐 | 最高 `+50` |
| 协议偏好 | HLS `+35`、MP4 `+20`、MPEG-TS `+8` |
| HTTP 206 | `+3` |
| 身份冲突 | `-700` |

频道按主台、其他直播、节目轮播排列。每个频道内按线路评分排序，网络变化仅更新状态与推荐线路。

导出 `/playlist.m3u` 时，默认只接受同时满足“`probe.status` 为 `verified`/`degraded`”且“非 `identityConflict`”的候选，并优先选择其中 `bestCandidateId`；若首选不符合条件，则回退到该频道下一条符合条件的候选。`?all=1` 会同时关闭状态与冲突过滤，供排障使用。

## 6. 探测状态机与瞬态复测

### 6.1 状态定义

| 状态 | 触发条件 |
|---|---|
| `verified` | HLS 主/媒体清单合法，首个媒体分片达到 `minSegmentBytes` 且不是 HTML；或 MPEG-TS / FLV / MP4 字节特征或 MIME 匹配且达到最小字节数；TTFB 不超过阈值 |
| `degraded` | 上述媒体读取成功，但首包延迟超过 `degradedTtfbMs` |
| `offline` | 非 2xx 且非 401/403、超时、DNS/TLS/连接错误、HTML 假流、空清单/空分片、无效密钥或初始化段、重定向超限等 |
| `blocked` | 上游清单或媒体返回 HTTP 401 / 403，或 HLS 变体失败原因包含 401/403 |
| `unsupported` | 非 HTTP(S) 协议、未知容器、明确 DRM/受保护加密标记 |
| `unknown` | 尚未探测，或上游返回前端尚未识别的状态 |

### 6.2 探测流程

1. 初始请求使用带 `Range: bytes=0-524287` 的 GET（避免强制 HEAD），上限 512 KiB。
2. HLS 识别条件：最终 URL 含 `.m3u8`、MIME 含 `mpegurl/m3u8`、正文以 `#EXTM3U` 开头。
3. HLS 主清单最多选择清晰度/码率最高的 4 个变体并尝试至多 3 层嵌套；变体清单正文上限 2 MiB。
4. `EXT-X-KEY`：
   - `SAMPLE-AES*` 或 Widevine/PlayReady/FairPlay 标识判为 `unsupported / drm_protected`，不尝试绕过；
   - AES-128 会读取密钥 URI（最多 4 KiB，至少 8 字节且非 HTML）；
   - 其他加密状态不做完整解码证明。
5. `EXT-X-MAP` 初始化段最多读取 96 KiB；首个媒体分片最多读取 128 KiB；两者均要求至少 `minSegmentBytes` 且非 HTML。
6. 原始 MPEG-TS 检查 188 字节同步字节 `0x47`，FLV 检查 `FLV` 头，MP4 检查 `ftyp`；只看容器线索和首部字节，不执行解码。
7. 探测与中继都会从 `Set-Cookie` 吸收 Cookie 并按候选复用；请求头可继承 M3U 中 `#EXTVLCOPT:http-referrer` / `http-user-agent`。

### 6.3 复测与波动

- 首轮只对 `timeout`、`connection_reset`、`network_error`、`dns_error` 四类瞬态原因复测。
- 首轮全部结束后等待 `800 ms`，复测并发上限 `min(4, probe.concurrency)`，每个候选本轮最多再测一次。
- `blocked`、`unsupported`、清单/分片结构失败不做本轮二次复测，等待下一轮定时探测或人工复测。
- 每次探测都覆盖上一轮状态并写入新的 `checkedAt`；当前版本不累计历史成功率，也不以连续失败阈值自动熔断。
- `probedAt` 是本轮探测完成时间；频道列表的 `generatedAt` 是最近一次目录构建时间，两者含义不同。

### 6.4 为什么不是“永久可播”

`verified` 只证明探测时刻、探测路径和有限字节范围可读。它不覆盖：

- 设备实际解码器、音轨（如 AC-3/HEVC）和分辨率；
- 防盗链、User-Agent、CORS 或客户端真实网络路径差异；
- 媒体后续分片、长时间缓冲、服务器并发限流和播出时间表；
- 签名 URL 是否在当前时刻仍有效（尤其调研脚本跳过、但 Hub 仍会尝试的临时参数条目）。

## 7. 中继与 AES-256-GCM 令牌

### 7.1 入口

- `GET/HEAD /relay/<candidateId>`：查找目录候选后直接请求上游；HLS 清单会重写，原始流则流式转发。
- `GET/HEAD /relay/<candidateId>/r?t=<token>`：校验签名后请求令牌内的 HLS 子资源 URL。

中继只转发客户端请求头 `Range`、`If-Range`，响应头白名单为 `Content-Type`、`Content-Length`、`Content-Range`、`Accept-Ranges`、`Last-Modified`、`ETag`；其余上游凭据、Cookie 与代理信息不会返回给客户端。

### 7.2 令牌格式与密码学参数

| 项目 | 实现 |
|---|---|
| 主密钥 | `data/relay-secret.txt`，首次生成 32 字节随机值的十六进制文本；POSIX 下尝试 `0600` |
| 派生密钥 | `SHA-256(secret + NUL + TOKEN_AAD_PREFIX)`，得到 256 位密钥 |
| 算法 | AES-256-GCM |
| IV / Tag | 每令牌随机 12 字节 IV；16 字节认证标签 |
| 明文载荷 | JSON：`{ version, url, referer, expires }` |
| AAD | `TOKEN_AAD_PREFIX + NUL + candidateId`，把令牌绑定到具体候选 |
| 编码 | `base64url(iv || tag || ciphertext)`；总长度上限 16 KiB |
| 默认 TTL | 12 小时；校验时拒绝已过期或超过当前时间 48 小时的 `expires` |

其中 `TOKEN_AAD_PREFIX` 由 `"yuauxuan"`、`"relay"`、`"token"`、`"v1"` 用连字符拼接。校验还要求查询参数只能有唯一的 `t`，拒绝篡改、跨候选重放、非规范 base64url、旧明文 `?u=&e=&s=` 格式与非 HTTP(S) URL。随机 IV 意味着同一 URL 每次重写得到不同令牌。轮换 `relay-secret.txt` 后所有已签发令牌立即失效，需刷新列表/重新播放。

### 7.3 HLS 清单改写范围

`rewriteHlsManifest()` 会解析相对/绝对 URI，并重写：

- 主清单 `#EXT-X-STREAM-INF` 后的变体 URI；
- `#EXT-X-MEDIA` 的 `URI="..."`；
- `#EXT-X-KEY` 的 `URI="..."`；
- `#EXT-X-MAP` 的 `URI="..."`；
- 媒体清单中的分片 URI。

`data:` 与 `skd:` 保留原样，不伪装成可代理资源。中继支持 Range，并对 HLS 子资源返回 `Access-Control-Allow-Origin: *`，以便同源 PWA 或经授权前端消费；这不是访问控制。

## 8. 安全边界

### 8.1 SSRF 防护

`assertSafeUrl()` 在初始 URL 和每次重定向上执行：

- 仅允许 `http:` / `https:`；
- 拒绝 `localhost`、`*.localhost`、`*.local`；
- 对 IP 字面量拒绝回环、私网、CGNAT、链路本地、`192.0.0.0/24`、`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`、组播与保留段，以及 IPv6 回环、ULA、链路本地、组播与 IPv4 映射私网地址；
- 对域名做 DNS `lookup(all:true)`，任一解析到私网/保留地址即拒绝；
- 重定向最多 5 次，每次重新校验目标；
- 请求连接、响应头和响应体均有超时；清单/媒体探测与大目录拉取设置字节上限，流式中继采用边读边转发。

边界说明：

- `allowPrivateUrls=true` 明确绕过私网限制，只适用于受信本地测试；
- 校验时的 DNS 解析与 Node 建立连接时的解析是两个步骤，仍存在 DNS rebinding 的理论窗口；
- 配置代理后，连接由代理完成；代理本身的网络边界与访问控制不在 Hub 内；
- 因此这是工程级 SSRF 缓解，不应表述为“绝对不存在 SSRF”。

### 8.2 管理面与 Web 安全

- `PUT /api/settings`、`POST /api/actions/refresh`、`POST /api/probe` 在配置了 `security.adminToken` 时校验 `X-Admin-Token` 或 Bearer；常量时间比较未用于此检查（使用普通字符串比较），因此只作为 LAN 管理辅助，不是强认证。
- PWA 设置页提供 `adminTokenInput`，将令牌保存在 `sessionStorage`（`yuauxuan.adminToken`），不写入 `localStorage` 或磁盘，关闭标签页后清除。`apiFetch()` 自动附带 `X-Admin-Token`；写操作返回 401 时展示中文错误并聚焦/选中令牌输入框。
- `sessionStorage` 属于会话级便利保护，对同源脚本可见，也不防已控制的浏览器环境；它不是强身份体系。需要更强认证时应由受信反向代理完成。
- 读接口、M3U 和中继默认无用户鉴权；`GET /api/settings` 会返回源 URL、访问地址与掩码后的代理设置，但不会返回代理密码、中继密钥或 `adminToken`。
- 公开目录移除上游 URL 与自定义请求头，只保留候选 ID、`playPath`、来源、状态、延迟、协议和分数。
- HTML 通过严格 CSP 限制脚本为 `'self'`、禁止 `unsafe-eval`、禁止被嵌入，媒体来源限 `'self' blob:`；前端用 `textContent` 构造动态频道文本，避免将上游名称当 HTML 注入。
- 导出 M3U 时会移除换行并替换双引号，降低 M3U 属性注入风险。
- `requestBaseUrl()` 信任 `Host` 与 `X-Forwarded-Proto/Host`；仅在受信反向代理后使用，否则可能影响 `/playlist.m3u` 生成的地址。

### 8.3 合规

工具不包含绕过 DRM、付费墙、账号登录或地域授权的功能。明确识别到受保护加密/DRM 的 HLS 会标记 `unsupported`；401/403 标为 `blocked`。公开源不等于可自由传播，使用者需自行确认来源与本地法律/服务条款。

## 9. 前端同步与播放编排

### 9.1 目录同步

- `/api/events` SSE 立即推送 `refresh` 与 `catalog`，服务端每 20 秒发送 ping；浏览器 `EventSource` 自动重连。
- 前端另有 30 秒轮询兜底；页面重新可见或联网时主动拉取目录。
- 若 `generatedAt` 超过“探测周期 × 2.5（至少 30 分钟）”或最近刷新报错，界面显示陈旧提示并继续保留旧结果。
- Service Worker 只缓存 App Shell（清单、样式、脚本、图标），并在安装时忽略单资源失败；`/api`、`/relay`、`/playlist.m3u` 全部绕过缓存。

### 9.2 播放器选择与自动切换

- 格式识别：`hls` → Apple 设备优先原生 HLS，否则 `hls.js`；`mpegts`/`flv` → `mpegts.js`，Apple 不支持时回退原生 `<video>`；其余交给原生 `<video>`。
- 自动队列：首选候选始终作为第一项；备选只包含播放等级在前三档（`verified`、`degraded`、`unknown`）且不存在身份冲突的候选。
- 未起播或播放中 `waiting / stalled` 超过 14 秒触发切源，桌面兼容中继为 22 秒；HLS 仅对媒体错误额外恢复一次。线路预检测超时独立为 6.5 秒。
- 手动选择身份冲突候选时会显示“身份待确认 /同名 URL 多身份”，且该候选不会作为其他线路的自动兜底。
- `requestWakeLock()` 尽力保持屏幕常亮，不支持的环境会静默忽略；Media Session 只写入基础元数据，不承诺 iOS 后台控制。

## 10. Android WebView 壳

1. `onCreate()` 建立 WebView、全屏容器与加载页，通过 `https://appassets.androidplatform.net/index.html` 加载应用私有资源；本地构建由 `BuildConfig.ENTRY_ASSET` 选择 `app-local.html`，公开构建选择 `app-public.html`。
2. `shouldInterceptRequest()` 从 assets 读取入口页；私有 HTTPS 来源使 localStorage、WebCrypto 与页面内相对资源正常可用，不依赖电脑常开或局域网 Hub。
3. `WebChromeClient` 接管全屏自定义 View。返回键先调用 `window.tvHandleBack()`，按其返回值决定是否再交给系统退出；频道加减、播放暂停、菜单和信息键转发到 `window.tvRemoteKey()`。
4. 页面通过 `window.AndroidTV` 控制退出应用、打开局域网 Hub、提示与屏幕常亮。旧 Hub 发现与连接入口仍保留，但不再决定本地播放路径。
5. WebView 允许硬件加速、自动播放和混合内容，以兼容 SBS 内层 HTTP HLS 子清单；`android:usesCleartextTraffic="true"` 仍保留。内层资源是否可访问还取决于上游 CORS 与网络。
6. 本地 `assembleLocal` 关闭 `debuggable`；公开 `assembleDebug` 保留调试能力。两者仍用 Android Debug 证书签名，不能绕过未知来源或厂商安全确认。

0.5.1 已在本地 APK 接入原生 Media3，并保留 WebView 作为控制层与 HLS 兼容回退。旧版 Hub 页面仍主要依赖 System WebView，对 MSE、HEVC/4K 解码与长时间播放更敏感。

## 11. 当前验收与构建状态

截至 2026-12-18，已有以下真实环境验收结果，仍不代表实体电视或手机通过：

- **真实 Hub**：`probedAt=2026-12-18T06:21:10.829Z`，228 个逻辑频道、301 条候选；113 个可观看频道（109 `verified` + 4 `degraded`），134 条可播线路（129 `verified` + 5 `degraded`）；`/playlist.m3u` 输出 101 条 `#EXTINF`。
- **真实 Chromium**：在 1920×1080 与 390×844 视口完成页面、SSE、搜索、设置页、移动端详情抽屉验收，均无横向溢出；Arirang TV HLS 线路实际起播并达到 720p，无运行时错误。截图存放于 `outputs/`。
- **Android Debug APK**：`outputs/yuanxuan-tv-androidtv-debug-v0.1.0.apk` 已由 Gradle 8.9 + Wrapper 构建；`aapt` 与 `apksigner` 静态校验通过（v1/v2、Android Debug 证书）。尚未在模拟器或实体 Android TV 上安装运行。
- **待验证项**：实体 Android TV、实体 iPhone / iPad、真实 TiviMate 客户端以及长时间连续播放均未完成端到端验收。

## 12. 已知限制与演进方向

### 当前代码边界

1. **单代理路径**：`fetch.proxyUrl` 同时用于拉源、探测与中继；无法分别验证“代理更新、家庭直连播放”，探测结果反映的是 Hub 实际出站路径。
2. **管理令牌不是强身份体系**：PWA 已支持会话级 `sessionStorage` 输入与请求头注入，但读接口、`/playlist.m3u` 与初始 `/relay/<candidateId>` 默认开放，服务无内建 TLS；如需跨公网必须加 VPN、受信反向代理和认证。
3. **探测不等于解码**：未用 FFmpeg/ffprobe 做解码、音轨、实际帧率、长时间缓冲与稳定性采样，也没有历史成功率或熔断。
4. **探测策略差异**：调研脚本跳过 141 条签名参数记录，Hub 运行态未过滤，所有 HTTP(S) 候选都会进入探测。
5. **源更新仅顺序执行**：启用的源在每轮按顺序拉取；没有每源独立代理、独立请求头配置或并发更新。
6. **无 FFmpeg**：原始 MPEG-TS/FLV 依赖 `mpegts.js` 或客户端原生能力；iOS 与老 WebView 兼容不稳定。
7. **未完成实体真机验证**：Android TV、iPhone/iPad 与真实 TiviMate 的实际解码、遥控、Wi-Fi/有线切换、待机恢复与长时播放仍需验收。

### 建议后续优先级

1. 拆分 `update / probe / relay` 网络配置，支持“更新走代理、家庭网络直连探测”；记录代理与直连双路径结果。
2. 增加历史成功率、连续失败降级、手动固定/排除线路和按设备能力标注。
3. 在真实盒子上验证 Media3 原生解码、WebView 回退和遥控操作；若不达标，再评估 Hub `ffmpeg -c copy` 转封装为 HLS。
4. 为 iPhone 真机建立 HTTPS + 主屏幕安装验收流程，再决定是否需要 Capacitor/原生 iOS 壳。
5. 若家庭部署需要更强管理安全，为 PWA 引入独立登录会话或受信反向代理认证，而非仅依赖 `sessionStorage`。
