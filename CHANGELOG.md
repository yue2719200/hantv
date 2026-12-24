# 更新日志

本项目从 `0.1.0` 开始记录重要功能、架构与已知边界变更。

## [0.5.7] - 2026-12-24

### Android 原生可靠性与 R8 瘦身

- `ProxyCore` 新增操作代际令牌（`opSeq`）与在途 `HttpURLConnection` 即时中止机制，解决订阅下载超时阻塞 `disable()` / `removeProfile()` / `onExit()` 以及过期回调重启代理的并发竞态；WebView 代理补充 `<local>`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`*.local` 与 `appassets.androidplatform.net` 绕过规则，保障局域网 Hub 访问不受代理影响；离线 Geo 数据库按 `VERSION_CODE:VERSION_NAME` 标记随新版 APK 自动刷新。
- `LivePlayer` 切台停止时自动清空旧频道的 `C.TRACK_TYPE_VIDEO` / `C.TRACK_TYPE_AUDIO` 轨道选择覆写并重置画面透明态，退出释放时同步清理内置 OkHttp 线程池与连接池。
- `StreamProbe` 非清单样本早停阈值由 512 字节提升至 2048 字节，彻底消除 0–187 移位 MPEG-TS 三同步字节嗅探盲区；`MainActivity` 改用 `BuildConfig.VERSION_NAME` 并补齐返回键 800 ms 防锁死看门狗。
- 公开 Android 资产迁移至独立 `android/app/src/public/assets/app-public.html`（仅 `debug`/`release` 纳入），`local` 自用 APK 不再重复打包公开网页；`local` 与 `release` 构建启用 R8 代码裁剪与资源压缩（`minifyEnabled true` / `shrinkResources true`），并加固 `proguard-rules.pro` 保护 `@JavascriptInterface`、Mihomo JNI 与 AndroidX WebKit 代理边界。

### 前端预检一致性、手势体验与桌面中继

- 浏览器预检（`sync/watch/04-probe.js`）对齐原生策略：主清单按分辨率与码率优选前 3 变体、识别 `#EXT-X-KEY` 加密流并返回 `unknown`（「加密直播流」），并将非清单早停阈值统一为 2048 字节。
- APK 全屏亮度/音量手势松手后抑制误触发控制栏点击；新增遥控器/键盘 `0–9` 数字键直输台号换台；前台恢复（`visibilitychange`）增加 60 秒云端同步冷却，减少无意义 KV 读取。
- 修复桌面兼容中继（`scripts/desktop.mjs`）拉源未读取本地配置 `proxyUrl`、离线回退误读脱敏表而非 `work/local-channels.json`、以及非 HLS 直连流被硬编码当成 HLS 解析报错的问题。

### CI 与发布自动化

- `.github/workflows/ci.yml` 新增 `android-test` 任务，自动执行 `./gradlew testLocalUnitTest`。
- 新增统一发布流水线脚本 `scripts/release.mjs`（`npm run release:verify` / `npm run release:build`），一键核验跨文件版本号一致、运行全套测试、构建与公开审计、APK 签名/16 KB 对齐及资产边界校验，并生成 `SHA256SUMS`。

## [0.5.6] - 2026-12-22

### 安全隔离与公开构建审计

- 公开构建脚本 `scripts/build-sync.mjs` 不再把本机播放列表 `sources` URL 或私有策略写入 `TV.html`、`TV-Sync.html`、`app-public.html` 和公开站 `index.html`，统一保留 `/*SOURCES*/[]` 与 `/*POLICY*/{}` 空占位，只由 `scripts/build-private.mjs` 注入本机私用构建。
- `scripts/public-audit.mjs` 新增公开 HTML 构建产物扫描（`npm run audit:artifacts`），已接入 CI 与 `scripts/publish-github.mjs` 发布门禁，拦截内嵌源 URL、私有策略、凭据与不安全频道表。
- Cloudflare Worker（`sync/worker.mjs`）与本地 Hub（`src/server.mjs`）鉴权改用恒定时间比较；本地 Hub 改为动态读取 `package.json` 版本号，并补充 HTTP 代理池上限、代理变更清池及 Relay Cookie 过期裁剪与数量上限。
- 公开脱敏频道底表改输出至忽略目录 `work/public-channels.json`，私用完整底表改输出至 `work/local-channels.json`，不再把底表副本留在 Android `assets/channels.json`。

### Android 原生稳定性与 ABI 分包

- `LivePlayer` 修复 `stop` 误触发释放播放器导致的 Media3 复用失效；`auto` 播放模式不再强制按 HLS 解析，允许原生嗅探非标准路径；定位坐标相同跳过冗余布局；支持网络切换主动清理连接池。
- `ProxyProfile` 接管 `mode` 与 `listeners`，并将 `listen:` 清理限制在 `dns:` 段内，避免误伤节点配置；`ProxyCore` 修复代理运行态刷新订阅时的自锁问题，改用下载成功后再持久化订阅，并修复端口不可用时回滚异常与状态推送监听；`IkuuuActivity` 支持解析 `clash://`/`clashmeta://`/`mihomo://` 订阅深链，并改为仅清理访问过的站点 Cookie。
- `StreamProbe` 采样上限提升至 128 KB、消除分块重复拷贝，截断清单自动丢弃不完整尾行，并补充 ID3/ADTS 与 188 字节滑窗 TS 嗅探。
- `LocalActivity` 适配非 255 最大亮度机型、增加返回键 800 ms 看门狗、改为同步桥接 `liveHtmlState` 消除退后台异步竞态，并接入代理状态推送事件与连接池清理。
- `android/app/build.gradle` 启用 ABI 分包（`arm64-v8a`、`armeabi-v7a` 与 `universalApk`），并排除模拟器 `x86`/`x86_64` 原生库，单架构 ARM64 本地包体积由 37.9 MB 降至 23.3 MB。

### 前端模块化与交互性能

- 拆解单文件 `sync/watch.js` 为 `sync/watch/01-i18n.js` 至 `07-controls.js` 七个职责模块，经 `scripts/watch-bundle.mjs` 拼装并加入行为级单测。
- 修复 `sync/playback.mjs` 码率正则误匹配 `AVERAGE-BANDWIDTH`；修复私人构建新版内置底表无法覆盖旧本地缓存（`seed.created > cached.created`）与 `apply()` 丢弃 `urlRules` 问题。
- 全屏视频贴合改用 `requestAnimationFrame` + 脏检查并移除全局捕获 `scroll` 与 DOM 监听；APK 代理状态改用原生事件推送移除 1.2 秒轮询；播放期间后台探活降并发至 2 并为起播让路；搜索增加 120 ms 防抖并合并键盘事件监听；同分辨率多码率轨道补充码率区分文案。

### 验证

- `npm test` 64 项通过（含新增前端行为单测与公开构建产物审计正反向用例）；Android JUnit 4 核心单测 5 项通过。
- 公开构建产物审计、独立导出审计、演示构建以及 `arm64-v8a` / 通用双包 APK 构建与 `apksigner` 校验通过；实体盒子、手机与真实节点仍待真机验收。

## [0.5.5] - 2026-12-20

### 公开与私有双库管理

- 建立两个独立 GitHub 仓库：公开库维护通用源码、脱敏频道表 `public-data/channels.json` 和公开 Cloudflare 站点登记；私有库维护个人源配置、特殊域名规则、原始源快照、完整底表与实际 `wrangler.jsonc`。
- 新增 `npm run github:sync:private` 与 `npm run github:sync:all`。私有导出从已验证的公开提交复制通用代码，再叠加 `private/` 数据；两库使用独立导出目录和 Git 历史。
- 私有导出强制排除同步写入令牌、配对码、Hub 中继密钥、含凭据的 `TV-Home.html`、`TV-Private-Sync.html` 与本地 Android 页面。完整自用包仍只保存于本机 `outputs/` 或手动保留。
- 新增 `public-data/` 生成器与白名单审计：公开频道表不得含查询参数、凭据、`urlRules` 或内网地址；公开站登记单独校验，不写 KV ID。

### 验证

- `npm test` 57 项通过；公开审计新增正反向测试，覆盖公开数据、查询参数、内网地址、本地规则和 Worker 主机边界。
- Android 仍为双 ARM、v1/v2 签名、16 KB 对齐和最小权限；实体小米盒子 5、Android TV/手机、iPhone / iPad 与真实 iKuuu 节点仍未验收。

## [0.5.4] - 2026-12-20

### 公开源码与自动同步

- 源码不再内置默认电视源、真实频道表、Cloudflare 主机、KV namespace 或私人配对配置。首次运行必须由使用者在本机配置播放列表；未配置时刷新会明确失败，不再静默写入空表。
- 新增 `scripts/public-audit.mjs` 与公开审计测试，拒绝真实媒体链接、`#EXTM3U` 内容、Worker 主机、私人令牌、个人路径、配对运行时、生成底表和本地 Android 资产。
- 新增独立导出目录和白名单同步脚本 `npm run github:sync`：只复制公开源码与 Android 通用文件，在干净目录重新安装依赖、运行 56 项测试、演示构建和二次审计，确认没有未忽略文件后再提交推送。
- 新增 GitHub Actions CI、公开版 README、安全说明和占位 `wrangler.example.jsonc`。仓库默认保持私有；公开前仍需检查分支与提交历史。
- 特定于本地源的解析规则改由被忽略的 `data/source-policy.json` 描述；公开快照不携带这些规则，私人本地表继续保留完整 192 频道 / 261 线路 / 108 条带参数线路。
- `build-sync.mjs --demo` 现在同时生成演示用 Android 资产，使公开 CI 与调试构建不需要真实播放列表。

### 验证

- `npm test` 56 项通过；独立导出目录审计 99 个文本与 11 个二进制文件，0 个问题；演示构建与二次审计通过。
- 本地与公开 APK 均重新构建为 versionCode 16、minSdk 23、双 ARM，v1/v2 签名、16 KB zipalign 和 manifest 权限检查通过。
- 本地 APK 内嵌页面与 `TV-Home.html` 字节一致；本地表保持完整线路，公开表为 177 频道 / 129 条脱敏线路 / 0 条查询参数 / 87 个待同步，且不含本地 URL 规则。
- 仍待实体小米盒子 5、Android TV/手机、iPhone / iPad 与真实 iKuuu 节点验收，原有 TV-022 至 TV-027 保持开放。

## [0.5.3] - 2026-12-20

### APK 原生线路预检

- Android APK 新增 `StreamProbe`，使用独立 OkHttp 连接池直接检查 HLS 清单、嵌套变体、媒体分片和常见直播容器，不再依赖 WebView 的 `fetch`，从而绕开浏览器跨域、混合内容与响应读取限制。
- 探测沿用 `ProxyCore.playbackProxy()`，与原生播放共用应用内 iKuuu/Mihomo 分流；不申请系统 VPN 权限，也不会把频道 URL、响应正文或订阅信息回传给页面。iOS、桌面和公开网页继续使用原浏览器探测路径。
- 每次探测总时限 6.5 秒、最多 5 次重定向、10 个资源与 4 层清单；主清单按分辨率和带宽尝试前 3 个变体，媒体清单优先尝试末尾 2 个分片，支持 UTF-8 BOM、CRLF、相对 URI 和嵌套主清单。
- 识别 TS、FLV、ID3/ADTS 与 MP4 样本，并区分 HTTP 403/404、HTML 假流、DASH、加密直播流、超时、循环跳转、无效地址和本机网络错误。无法确认的加密或特殊流仍保留为“待试播”，探测成功也不等于盒子硬件能解码。
- 页面桥接只接受合法结果；手动“停止检测”会取消当前原生请求，迟到回调不能改写健康状态或计数。升级后旧的浏览器 `unknown` 缓存会自动用原生探测重测一次。

### 验证

- `npm test` 52 项通过；Chromium 模拟 Android 桥接确认 32 条线路全部走原生入口、浏览器 `fetch` 为 0、成功频道自动前置、旧缓存迁移、路由改写、取消与迟到回调隔离，运行时零异常。
- Java 独立烟雾测试用真实 OkHttp 请求本地 HTTP 服务，覆盖普通/重定向/嵌套/BOM 清单、403、HTML 假流、DASH、AES-128 加密、重定向循环、永久响应超时与主动取消。
- 本地与公开 APK 均重新构建为 versionCode 15、minSdk 23、双 ARM；v1/v2 签名和 16 KB zipalign 通过。本地 APK 内嵌页面与 `TV-Home.html` 字节一致并含 192 频道 / 261 线路，公开包保持脱敏底表。
- 尚未在实体小米盒子 5、安卓电视/手机和真实 iKuuu 节点下端到端验收原生预检，见 `KNOWN_ISSUES.md` TV-027。

## [0.5.2] - 2026-12-20

### APK 播放与遥控

- Android 原生播放器改为切台复用同一 Media3 引擎，只替换媒体项，减少反复创建、释放解码器带来的延迟和模糊内存峰值。
- 直播缓冲调整为 8–24 秒，准备与重缓冲门槛分别为 1 秒和 2 秒；启用音频焦点与耳机拔出监听。该配置仍需在真实小米盒子和慢源上验证长时表现。
- 读取播放器实际支持的多条音轨和视频轨道。只有存在多条音轨时才显示 APK 全屏控制栏的「音轨」按钮，并在频道信息中显示当前音轨名称；清晰度按轨道 ID 精确选择，可区分相同分辨率但不同码率的档位。
- 应用进入后台时只记录当时是否正在播放，返回后恢复原状态；用户主动暂停或播放被停止时不会自动恢复。APK 的 WebView HLS 回退播放也保留相同的前台恢复意图。
- 遥控器媒体播放键与媒体暂停键改为各自明确执行播放或暂停；播放/暂停复合键继续切换。遥控器、触控与键盘逻辑共用同一套状态。
- 只有频道真正出现首帧或开始播放后，才记住上次频道。下次启动选中该频道但不自动播放；它被同步表移除时回退到首台。

### 参考与验证

- 交互与实现方向参考了 Apache-2.0 的 AndroidX Media3 官方轨道选择 API，以及 MIT 的 IPTVnator 最近观看、遥控切台与多音轨交互；没有复制 GPL 项目代码，也没有新增运行时依赖。
- `npm test` 50 项通过；Chromium 模拟 APK 桥接确认双画质选项、音轨切换、上次频道恢复且零自动起播、运行时零异常。本地与公开 APK 完成构建、v1/v2 签名、16 KB 对齐和本地内嵌页面一致性检查。
- 未在实体 Android TV、小米盒子 5 或安卓手机验证引擎复用、真实多音轨解码、后台返回与媒体键，不能把模拟和编译通过当作真机验收。

## [0.5.1] - 2026-12-20

### APK 播放

- Android APK 优先使用 Media3 ExoPlayer 播放 HLS、DASH、TS、M2TS、FLV、MP4、M4V、MKV、WebM；启用解码器回退，并通过 OkHttp 数据源复用应用内代理规则。
- 原生 HLS 在首个画面前遇到清单解析或初始解码失败时，回退 WebView `hls.js`；HTTP 状态错误直接切换线路，避免用同一失效地址重复尝试两套解码器。
- 新增覆盖预览与全屏画面的控制栏，包含上一台、暂停/继续、下一台、回到直播边缘、换线、清晰度、画面铺满和全屏；无操作自动隐藏。
- 电视遥控器在播放层可用左右选择操作、确认执行、上下换台、返回退出；触控支持单击显示、双击暂停，以及左右区域上下滑动调整系统亮度和媒体音量。
- 全屏时原生 Video 层显示在透明 WebView 下方，控制栏与频道信息保留在网页层，播放画面可随屏幕尺寸和比例重新定位。

### 验证与边界

- 频道表支持地址识别扩展到 DASH 与常见容器。源可用性重新抽查显示主台仍受上游访问限制、超时和分片失效影响，扩展格式入口不会修复上游失效或 DRM 限制。
- 浏览器 Chromium 模拟验证电视、手机竖屏与横屏的控制栏边界、D-pad 操作、画质切换、HTTP 失败换线和迟到回调隔离；APK 编译、签名及嵌入页面检查通过。
- 尚未在实体小米盒子 5、其他 Android TV 或手机上运行原生解码与遥控器，真实硬件编解码器和亮度/音量行为仍待验收。

## [0.5.0] - 2026-12-20

### 品牌与默认语言

- 应用和 PWA 更名为 **HanTV 韩视**，重做 H + 播放符号图标和 Android TV 横幅。
- 新设备默认韩语；已明确保存的中文选择不覆盖，韩语选项排在最前。
- Android 设置入口统一显示“设置”，不再在 APK 中显示成“同步”。

### APK 内置 iKuuu 加速

- 新增 `libmihomo-android` v0.3.22 与离线 `geoip.metadb` / `geosite.dat`，不经系统 VPN、不申请 `BIND_VPN_SERVICE`。
- 内核只监听随机 `127.0.0.1` 端口，通过 AndroidX `ProxyController` 只接管本应用 WebView 发出的请求；是否经节点由订阅分流规则决定，其他电视应用不受影响。
- 设置页可打开 ikuuu.org 官方登录页并点选 Clash / Mihomo 订阅，或粘贴订阅链接。应用不读取或保存账号密码，登录窗口关闭时清 Cookie。
- 订阅地址与节点只存 APK 私有目录，不进入频道表、Cloudflare、导出文件或日志。
- 支持应用内启动、恢复、暂停、删除、更新节点；应用前台每 10 秒检查本地监听，内核意外退出会清除 WebView 代理。更新失败保留上一份配置，代理设置失败时清除代理。暂停加速后本应用恢复全部直连；规则判为 DIRECT 的频道不依赖节点。
- 订阅下载限制 HTTPS、4 MB 和 5 次跳转；保存前校验 Mihomo/Clash 配置，拒绝普通网页与 Base64 节点表。

### Android 与许可

- 本地 `0.5.0-local` 与公开 `0.5.0-debug` 均 versionCode 12，包含 ARM64 / ARMv7 内核，v1/v2 签名通过。
- 内置 GPL-3.0 的 libmihomo/Mihomo/Geo 数据，README、使用说明与 `THIRD_PARTY_NOTICES.md` 已披露；许可证随 APK 和源码包提供。
- 45 项自动测试通过；用同版本 Mihomo 在 Windows 验证了清理后的配置、Geo 数据加载、`127.0.0.1` 监听与直连分流。Chromium 模拟 APK 验证设置页从韩语未配置到已连接状态切换、订阅不回写本地存储。

## [0.4.6] - 2026-12-19

- 修复安卓手机被识别成电视的问题，手机横竖屏自动调整，电视保留遥控器界面。
- 手机台名和检测状态分行，控制栏留出独立空间。安卓播放器改用透明占位图。

## [0.4.5] - 2026-12-19

- HTML 和 APK 打开时优先展示本机最近 30 分钟探测或实播成功的频道。同一档里主台、SBS 地方台优先。开始操作后锁定顺序，重新选分组时刷新。
- 新增大台分组。移除轮播入口，内置表、旧缓存、手动导入和同步统一过滤轮播，保留跨频道地址冲突检查。
- 优先探测每个大台的首条线路。队列只排序一次，分批保存检测结果。内容相同的同步表跳过重绘和检测重启。
- 安卓启动从云端读表，电脑私人版负责自动拉取和发布。修复筛选文字截断和自动更新失败后的状态提示。

## [0.4.4] - 2026-12-19

- APK 横屏使用左侧分组、中间频道、右侧预览。一屏显示十行，浅蓝色标识遥控器焦点。
- 确认预览，再次确认全屏。播放时上下浏览保留原画面，左右访问分组与播放器操作。
- 全屏上下换台，确认暂停或继续，左键或返回键恢复列表，右键进入线路选择。
- 切换分组定位到第一行，空收藏按返回回到全部。中韩界面随电视分辨率缩放。

## [0.4.3] - 2026-12-19

### 播放器与 Android

- Android 本地 APK 的 `LocalActivity` 从原生 `VideoView` 改为 System WebView 壳，通过 `https://appassets.androidplatform.net/index.html` 加载与电脑相同的单文件播放器，使用 hls.js / MSE 播放 SBS 等多层 HLS，并允许内层 HTTP 清单。
- 本地 APK 与 `TV-Home.html` 继续共用 224 频道 / 293 条完整线路；公开 `TV.html`、Cloudflare 站点与通用 APK 使用 177 条脱敏底表。本地包内置 `app-local.html`，公开包内置 `app-public.html`。
- 本地 `local` 构建关闭 `debuggable`，减少小米盒子等系统的安全提示概率；仍使用 Android Debug 证书自签名，不冒充官方应用。
- WebView 返回键先交给页面 `tvHandleBack()`；频道加减、播放暂停、菜单、信息键转发到 `tvRemoteKey()`。

### 播放与检测

- 点其他频道或开始播放不再调用 `cancelProbe()`，后台检测继续；页面从后台返回时也会继续未完成检测。
- 自动更新、手动更新或云端同步在播放期间先暂存新表，退出播放后再应用，避免自动刷新中断正在播放的线路。
- 检测并发提高到桌面 10、电视 8、手机 6，单 URL 超时降到 6.5 秒；优先当前频道与可见频道，按 URL 去重，坏记录 1 小时后自动重测，手动复测仍全量。
- 修复 SBS 起播兼容后，Chromium 实测线路 1 达到 720p；播放期间检测继续且频道表自动刷新未打断播放。

### 界面

- 新增 `中文 / 한국어` 界面切换并持久化，覆盖静态按钮、筛选、设置、动态状态、健康摘要、错误原因与 aria 标签。
- TV 模式加大字号与焦点框；方向键在频道行、工具区和播放器控件间移动，确认键播放/当前台再次确认切换影院模式，返回键退出设置、影院或播放；设置对话框支持上下键遍历控件。

### 验证

- `npm test`：41 项全部通过，新增中韩界面、TV 遥控桥接、不中断复测、更新暂存与 WebView 壳资源断言。
- 本地 APK `0.4.3-local` 与通用 APK `0.4.3-debug` 均为 versionCode 8，v1/v2 签名通过；解包核对本地 APK 的 `app-local.html` 与 `TV-Home.html` 哈希一致、含 293 条线路与私人配置，公开 APK 仅含 177 条脱敏线路。
- Chromium 1920×1080 TV 模式：224 个频道、无横向溢出、韩语切换与重载保持、`tvHandleBack()` 与 `tvRemoteKey()` 正常；SBS 线路 1 起播 720p。
- 实体小米盒子 5、Android TV、iPhone / iPad 仍未真机验收。

## [0.4.2] - 2026-12-18

### 本地私人发布

- `TV-Home.html` 与新的 `assembleLocal` APK 使用同一份完整本地快照：224 个频道、293 条线路，其中 116 条带查询参数，`pending` 频道为 0；安装后无需先点同步。
- 新增 Android `local` 构建类型与 `android/app/src/local/assets/channels.json`，完整底表不进入公开 `TV.html`、Cloudflare 站点或通用 APK。
- 本地底表带构建时间；`ChannelStore` 会与设备旧缓存比较并优先使用较新的底表，随后仍可由更新时间更晚的 Cloudflare 加密表覆盖。

### 验证

- `npm test`：40 项全部通过，新增公开底表、本地完整底表、Gradle `local` 构建类型、构建时间及 APK 启动比较测试。
- 真 APK 解包核对：本地 APK 为 224 频道 / 293 线路 / 116 条查询参数 / 0 个待同步，线路集合与 `TV-Home.html` 完全一致；公开 APK 仍为 224 频道 / 177 脱敏线路 / 95 个待同步。
- 本地 APK 与公开 APK 均为 `0.4.2`、versionCode 7，v1/v2 签名校验通过；实体 Android TV 仍未验收。

## [0.4.1] - 2026-12-18

### 修复

- 电脑 Chrome / Edge 优先使用 Hls.js，Safari 等不支持 Hls.js 的环境才回退原生 HLS，避免 Chrome 原生播放器把可播流误判为“格式不支持”。
- Hls.js 改用 Fetch 加载模式，兼容会拒绝默认 XHR 请求的 Wowza 源；SBS 线路 1 在本地私人版和桌面中继均可达到 720p。
- 自动展开多层 HLS 主清单，同时保留正常多清晰度主清单的 ABR 选择；清单请求改为有最大深度的受控读取。
- 播放失败按真实原因显示 `HTTP 404` / `HTTP 403`、跨域或网络受限、清单格式无效、解码失败等；旧版误写入本地缓存的泛化“格式不支持”会被丢弃后重新检测。

### 验证

- `npm test`：39 项全部通过；新增多层清单、普通多码率清单、错误归类、旧健康缓存迁移与引擎优先级测试。
- 真实 Chrome：本地 `TV-Home.html` 与桌面中继的 SBS 线路 1 均达到 720p，Arirang TV 回归通过；SBS 线路 2 显示真实 `HTTP 404`。
- Cloudflare 0.4.1 已部署；纯 HTTPS 页面对 HTTP 内层清单会显示“网络请求失败（跨域或连接受限）”，不再误报格式不支持。
- Android `0.4.1-debug`、versionCode 6 构建完成，v1/v2 签名校验通过；实体 Android TV、iPhone / iPad 仍未验收。

## [0.4.0] - 2026-12-18

### 界面与交互

- 重做单文件播放器、Hub、频道同步页与 Android 本地列表，移除装饰性渐变、多余品牌元素和低信息量面板，统一为克制、易扫读的深色工具界面。
- 增加直播 / SBS 地方台 / 轮播 / 收藏筛选、频道收藏、最近观看、稳定线路记忆、播放清晰度选择、画中画、全屏与重试。
- 单文件播放器支持遥控器方向键、搜索、收藏、复测停止与进度展示；Hub 支持分类浏览、收藏持久化和键盘播放快捷键。

### 播放与探测

- 点击前显示线路可用延迟、较慢、不可用原因、待试播与上次结果；探测结果本地保留 7 天，30 分钟内视为新鲜。
- 浏览器跨域无法预检时不再误判为未连通；开始播放会中止后台复测，避免争抢直播带宽。
- 自动优先上次稳定线路和快速线路；超时、断流及 HLS 致命错误自动切换，手动选线失败后继续尝试其余线路。
- 轮播结束显示结束态并可重播，不按直播断流处理；直播流结束才触发换线。

### 跨端与同步

- Cloudflare 站点补齐 Web App Manifest、192/512 图标与 Service Worker App Shell；iPhone / iPad 可添加到主屏幕。
- 同步页改为配置与状态双栏，支持展示/复制频道表、复制配对链接、进度与错误状态；私人同步页由正式的 `scripts/build-private.mjs` 生成。
- 桌面中继与私人版改用 `runtime` 注入点；构建脚本对缺失或重复标记直接报错，避免静默生成失效页面。
- Android 本地模式新增筛选、收藏、复测进度、上次稳定线路、断流换线及轮播结束处理；关闭同步不再清除收藏和历史。

### 验证

- `npm test`：34 项全部通过，覆盖版本与构建注入点、PWA 元数据、Android 本地状态、源合并、排序、探测、中继与加密同步。
- 真实 Chromium：通用版、私人版、桌面中继和线上站点均为 224 个频道；通用版动态获取后为 293 条线路，SBS 地方台为 8 项；1440×900 与 390×844 无横向溢出、零脚本异常。
- 桌面中继实播 Arirang TV 成功，`readyState=4`，约 360p；私人同步页真实写入 Cloudflare 成功并返回 224 频道状态。
- Android `0.4.0-debug`、versionCode 5 构建成功，v1/v2 签名校验通过；实体 Android TV、iPhone / iPad 与 TiviMate 仍未验收。

## [0.3.1] - 2026-12-18

- 修复 TV-012，区分暂缺线路与缺台，允许公网 IPv4 和指定跳转地址，合并地方台别名，新增 SBS 地方台筛选。更新 Android 地址校验与 Windows 本机兼容播放入口。

## [0.3.0] - 2026-12-18

- 新增跨端 HTML 直播、频道搜索、收藏、本机探测、换线、云端配对及电脑私人版自动更新。上线 Cloudflare Worker 与 KV。
- 新增韩国第三份列表的三条精选备用线路，安卓预填同步地址。配对码、写入密钥和私人文件不进入通用压缩包。

## [0.2.0] - 2026-12-18

- Android 默认使用本地 HLS，内置频道、电视侧检测和换线，保留局域网入口。
- 新增单文件 HTML、加密异地同步、Worker KV、U 盘导入和失败保留旧表。
- 修复 TV-004 属性含逗号时的解析问题。补充源增量实测、问题跟踪、版本校验和回退说明。

## [0.1.0] - 2026-12-18

### 新增

- 建立家庭 IPTV Hub（Node.js `>=20`），支持多 M3U 源、ETag / Last-Modified 缓存与失败回退本地快照。
- 默认接入两份韩国源：`iptv-org kr.m3u` 与 `MyeongJun korean.m3u`。
- 实现频道名清洗、别名归一与跨源合并；同 URL 多名称保留身份冲突标记；同一频道多条 URL 作为平替线路。
- 实现 HLS / MPEG-TS / FLV / MP4 候选预探测、TTFB 降级、错误分类、并发控制与瞬态失败延迟复测。
- 实现候选评分与首选排序，身份冲突线路扣分并在前端自动切换中排除。
- 实现 `/api/health`、`/api/catalog`、`/api/events`（SSE）、`/api/settings`、刷新与复测接口。
- 实现 `/playlist.m3u` 导出与 `?all=1` 诊断模式；默认过滤离线、受限与身份冲突候选，兼容 TiviMate 等标准 M3U 客户端。
- 实现同源 `/relay/<candidateId>` 中继、HLS URI 改写、Range 透传与 AES-256-GCM 加密令牌（候选绑定、12 小时过期、拒绝旧格式）。
- 增加基础 SSRF 防护：协议白名单、私网/回环/链路本地拦截、每次重定向复验与 DNS 解析检查。
- 增加中文 PWA：状态筛选、搜索、平替线路详情、单线/整频道复测、SSE + 轮询同步、设置管理、离线 App Shell。
- 在 PWA 中加入 `blocked`“受限 / 拒绝”独立状态、状态样式与不可观看筛选归组。
- 在设置页加入 Hub 管理令牌输入框；令牌仅写入 `sessionStorage`，随 API 请求附带 `X-Admin-Token`，401 时给出中文提示并聚焦输入框，不写入 `localStorage`。
- 增加播放器编排：Chromium `hls.js`、Safari 原生 HLS、`mpegts.js`、9 秒起播看门狗、10 秒持续缓冲切换与身份冲突线路警示。
- 增加原生 Android TV WebView 壳：mDNS 自动发现、手填 Hub 地址、健康检查、遥控器焦点、全屏、返回/菜单键和屏幕常亮。
- 增加 Android Gradle Wrapper（Gradle 8.9）与可安装的 Debug APK：`outputs/yuanxuan-tv-androidtv-debug-v0.1.0.apk`。
- 增加 Windows 启动脚本 `start-hub.ps1`、`Dockerfile`、`.dockerignore` 与 `docker-compose.yml`。
- 完成开源选型、跨端架构、韩国源实测与 UI 对标调研，见 `work/research/`。
- 增加项目文档：`README.md`、`ARCHITECTURE.md`、`TESTING.md` 与 `CHANGELOG.md`。

### 验证

- `npm test`：6 个测试文件、24 项全部通过，包含 `blocked` 状态、管理令牌 `sessionStorage`、身份冲突、M3U 导出及瞬态连接重置后复测集成用例。
- 真实 Hub（2026-12-18 14:21:10 Asia/Shanghai 探测完成）：228 个频道、301 条候选；113 个可观看频道（109 `verified` + 4 `degraded`），134 条可播线路（129 `verified` + 5 `degraded`）；`/playlist.m3u` 输出 101 条 `#EXTINF`。
- 真实 Chromium：1920×1080 与 390×844 页面无横向溢出，SSE、搜索、设置、移动端详情抽屉正常；Arirang TV 720p HLS 通过 Hub 中继实际起播，无运行时错误；截图位于 `outputs/`。
- Android Debug APK：`outputs/yuanxuan-tv-androidtv-debug-v0.1.0.apk`（149,974 bytes，SHA-256 `5238823A98AAD48659F1917B18B439F3997B098911F7CF3D072E560462C0A6F8`）构建成功，`aapt` 与 `apksigner` v1/v2 静态校验通过。
- 调研阶段对 195 个去敏/非签名唯一 URL 实测，121 个通过（62.1%）；另 141 条带高风险参数记录未在调研脚本中探测。
- 尚未在 Android 模拟器、实体 Android TV 机顶盒、实体 iPhone / iPad 或真实 TiviMate 客户端上完成端到端验证；详见 `TESTING.md`。

### 已知限制

- 尚未支持 FFmpeg 转封装/转码、录制、时移、EPG、历史成功率与手动固定/排除线路。
- `fetch.proxyUrl` 当前统一作用于拉源、探测与中继，尚不支持分路径代理配置。
- `sessionStorage` 管理令牌属于会话级便利保护，不是强身份体系；读接口、`/playlist.m3u` 与初始 `/relay` 默认信任家庭局域网，无内建 TLS。
- iOS 仅提供 PWA，Android 播放依赖 System WebView；设备实际解码与长时稳定性待实体机验收。
