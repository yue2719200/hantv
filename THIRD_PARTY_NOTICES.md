# 第三方组件与许可

HanTV 自用 APK 0.5.5 内含以下第三方原生组件。项目自研的播放器、频道聚合和线路探测代码不复制下列 IPTV 客户端项目的代码。

## Android 播放

- **AndroidX Media3 1.5.1**，Apache-2.0；使用 ExoPlayer、HLS、DASH、容器解析与数据源模块。项目：<https://github.com/androidx/media>。
- **OkHttp 4.12.0**，Apache-2.0；供 Media3 数据源和 APK 原生线路预检复用连接并选择本地代理。项目：<https://github.com/square/okhttp>。

Apache License 2.0 完整文本随自用包与源码包提供，文件名为 `LICENSE.apache-2.0.txt`。

## Android 原生代理内核

- **libmihomo-android v0.3.22**，GPL-3.0；Copyright oviron 及其贡献者。项目：<https://github.com/oviron/libmihomo-android/tree/v0.3.22>。AAR 固定版本并核对发布方 SHA-256：`f283d6e79a329a53e65f3cfafe78df6cf52129e0e366689b8a194e18ed2f627c`。许可证随 APK 内置，源文件保存在 `android/app/libs/LICENSE.libmihomo-android.txt`。
- **Mihomo v1.19.35**，GPL-3.0；Copyright MetaCubeX 及其贡献者。项目：<https://github.com/MetaCubeX/mihomo/tree/v1.19.35>。由上述 AAR 以静态库方式包含。
- **MetaCubeX meta-rules-dat** 的 `geoip.metadb`、`geosite.dat`，GPL-3.0；项目：<https://github.com/MetaCubeX/meta-rules-dat>。用于订阅中的 `GEOIP` / `GEOSITE` 分流规则离线加载；许可证随 APK 内置。

包含以上组件的 APK 属于 GPL-3.0 组合作品。自用版源码包提供本项目对应源码；再分发 APK 时应同时遵守 GPL-3.0，提供对应源码和许可证。若不想承担 GPL 义务，可以移除 AAR 并关闭内置加速设置，普通播放器不依赖该内核。

## 网页与 Hub

- **hls.js**，Apache-2.0，见 `LICENSE.hls.js.txt`。
- **mpegts.js**，Apache-2.0，见 `public/vendor/LICENSE.mpegts.js.txt`。
- **bonjour-service**、**proxy-agent**，MIT。
- AndroidX WebKit，Apache-2.0；仅用于 WebView 的 `ProxyController`。
- Kotlin 标准库，Apache-2.0；运行 libmihomo-android 的 Kotlin 字节码需要。

## 登录与订阅

iKuuu 是用户自行选择的第三方网络服务，本项目与其运营方无隶属关系。APK 不保存 iKuuu 账号密码；登录在官方网页完成，只保存用户选择的 Clash / Mihomo 订阅地址及节点配置。订阅凭据只在本机应用私有目录中使用，不进入云同步和频道表。
