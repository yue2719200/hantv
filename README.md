# HanTV 韩视

HanTV 是一个自用的韩国 IPTV 客户端，共用一套频道规范化、线路检测与播放逻辑：

- Android TV / 手机：Media3 原生播放，System WebView 负责频道与控制界面。
- iPhone、iPad、桌面与其他手机：单文件网页播放器或 PWA。
- 可选 Cloudflare Worker：只在设备间加密同步频道表，不解密、不代理视频流。
- 可选 Android 应用内代理：通过 Mihomo 订阅分流，不申请系统 VPN 权限。

公开仓库与私有仓库分开维护：

- 本仓库保存通用源码、审计后的脱敏频道表、公开站信息和第三方许可。
- 私有仓库保存个人播放列表配置、完整频道表、域名归属规则和实际 Cloudflare KV 配置。
- 设备配对码、同步写入令牌、代理订阅和本地私钥不进入任何 Git 历史，也不作为公开 Release 附件。

`public-data/channels.json` 是公开脱敏底表，只包含无查询参数、无凭据的通用媒体地址，不包含本地 `urlRules`；`public-data/public-site.json` 登记公开 Cloudflare 站点的范围和入口。公开站只接收脱敏数据。

## 本地运行

需要 Node.js 20 或更高版本。

```powershell
npm ci
npm test
npm run audit:public
npm run build:demo
node src/server.mjs
```

打开 `http://localhost:8787`，在设置中加入自己的 M3U 播放列表。也可以复制 `source-presets.example.json` 为被忽略的 `data/source-presets.json`，再按真实地址修改。

`npm run build:demo` 只生成 `Demo 01` 等占位频道，用于测试界面、构建和 CI。真实构建不会把播放列表写进源码；先在本机生成脱敏构建，再运行 `npm run public:export-data` 更新公开数据：

- 本地源配置：`data/source-presets.json` 或 `data/config.json`
- 源快照：`data/sources/`
- 可选的本地解析规则：`data/source-policy.json`
- 生成频道表：`data/catalog.json`、`outputs/`、`work/`
- Android 生成资产：`android/app/src/main/assets/channels.json`、`app-public.html`
- Android 私人资产：`android/app/src/local/`

以上路径均在 `.gitignore` 中。不要用 `git add -f` 把它们带入版本库。

## Android 构建

公开调试构建先生成演示资产：

```powershell
npm run build:demo
./android/gradlew.bat assembleDebug
```

真实自用构建需要本机播放列表与私人同步配置，属于未跟踪的本地资产，不在本仓库提供。中继地址、配对码和写入令牌由本机构建脚本注入，不能提交。

APK 内置的 Mihomo、`libmihomo-android` 与 Geo 数据采用 GPL-3.0；许可与组件说明见 `THIRD_PARTY_NOTICES.md`、`android/app/libs/` 和 `android/app/src/main/assets/vpn/`。自用不受影响；若对外分发 APK，需要同时履行 GPL-3.0 的源码与许可义务。

## 发布安全

`scripts/public-audit.mjs` 会拒绝把以下内容带入公开仓库：除 `public-data/` 白名单产物外的真实媒体链接与频道表、原始 `#EXTM3U` 内容、任意位置的 Worker 主机、私人令牌、Windows 用户路径、配对运行时和私人生成物。导出到 GitHub 时只使用白名单文件，并在推送前运行：

```powershell
npm run audit:public
npm test
npm run build:demo
git diff --exit-code
```

CI 会重复执行这些检查。真实播放列表可能含临时签名、地域限制或版权问题，应仅由使用者在本机配置并妥善保管。

## 两库同步

本地主项目通过两个独立远端维护：

```powershell
npm run github:sync          # 公开：源码 + 脱敏底表 + 公开站登记
npm run github:sync:private  # 私有：完整源码 + 本机源配置 + 完整底表 + KV 配置
npm run github:sync:all      # 依次同步两库
```

公开导出与私有导出使用不同目录、不同 Git 历史和不同安全检查。私有库仍不会收录配对令牌、写入密钥或含配对信息的本地 HTML。

## 已知边界

- 检测结果带时间戳；“可观看”表示当时能读取媒体，不代表硬件解码或长期连续播放不会失败。
- iOS、桌面浏览器与电视硬件各有跨域、混合内容、解码器和遥控限制。
- 小米盒子 5、其他 Android TV、iPhone / iPad 与真实代理节点仍需要实体设备验收。
- 项目代码许可见 `LICENSE.apache-2.0.txt`；第三方组件许可单独列出。
