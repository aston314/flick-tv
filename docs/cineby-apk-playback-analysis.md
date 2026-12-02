# Cineby APK 播放链接分析

分析日期：2026-12-02（北京时间）。关联：[播放源调研总表](vidsrc-provider-research.md)。

后续实现：Hexa 已接入 Flick 的共享 Go / Web 取源和多网站弹窗，见 [多网站选择验证](validation/multisite-source-picker.md)。下面保留 APK 分析当时的证据与范围；117 尚未验证新网站。

**结论：Cineby 使用「多源解析 SDK + 各网站专用解析器 + WebView 嗅探回退」取得媒体地址，再把 URL、请求头、备用线路和字幕交给播放器。它没有一个适用于所有网站的本地解密算法。**

本次已从实际接口取得 Hexa 的电影、剧集媒体地址，并验证电影的 HLS 清单和媒体样本；没有安装 Cineby，也没有在 117 上验证这些来源。实测摘要和当日 77 项源目录见 [JSON 证据](validation/cineby-apk-analysis-2026-12-02.json)。

## 1. 分析对象与证据边界

| 项目 | 值 |
| --- | --- |
| 用户提供文件 | `Cineby.apk`，约 47 MiB |
| SHA256 | `5cfdebe539c9faac7574083eb204ba452756650d27b3c216dc814fd914b324a3` |
| 应用 / 包名 | Cineby / `com.cineby.app` |
| versionName / versionCode | `3.1.10` / `100025` |
| minSdk / targetSdk | 24 / 36 |
| 实现 | Flutter / Dart AOT；Dart 3.10.1；业务命名空间 `package:sonix_hub/` |

Manifest 和 DEX 用 Androguard 检查；主要业务位于 ARM64 `libapp.so`，用 Blutter 恢复函数名、常量和带注释的汇编。工具版本固定为 `4a60ac648bf448c5a7596437243bcd0b9376fdf0`。下文的 `.dart` 路径是 **AOT 中保留的模块名，不是恢复出来的完整 Dart 源码**；地址对应本 APK 的 ARM64 文件，其他版本会变化。

分析输出留在本机临时目录 `/tmp/cineby-apk-analysis/out/`，不向仓库提交 APK、完整反汇编、第三方账户凭据或动态播放 token。APK 字符串指向的公开发布仓库不包含这些 Dart 业务源码，不能用发布仓库中的网页代替 APK 证据。

## 2. 播放入口如何选来源

`playback/stream_servers.dart`、`playback/stream_launcher.dart` 定义了五组内置来源：

| Cineby 菜单名 | 实际取源模块 | 方法 |
| --- | --- | --- |
| Aura | `VixSrcService` | VixSrc API → 播放页 → 签名 HLS 地址 |
| Nova | `VideasyService` | Videasy 取加密响应 → 外部解密服务 → 媒体 URL |
| Alpha | `MovieBoxDashService` | TMDB 信息匹配 MovieBox subject → DASH / MP4 |
| VidSrc | `VidsrcShService` | 页面配置 / token / WASM 解密，失败可回退 WebView |
| VidStuck | `VidStuckService` | 请求 token → 分线路 API → 本地 AES 处理链接 |

此外有动态 `VylaApiService` 源目录。不能把这里的 **Nova** 等同于 Flick 当前 Vidrock 的 Nova：前者指 Videasy，后者是另一个网站的线路。同名不能证明来源相同。

`StreamLauncher._race`（`0x8bad60`）会启动多个来源解析，使用完成回调接收结果和备用来源；动态 SDK 来源按本地成功记录排序后取前 10 项（`VylaApiService.raceSources`，`0x8bb474`），加入竞争流程。存在“Finding the fastest source”“answered first”等状态文案。**这里竞争的是解析响应，不是各 CDN 的长时间传输速度或首帧速度。**

解析结果最终统一成 `ResolvedStream` / `PlaybackSource`。播放器模块有 `VideoPlayerController.networkUrl` 调用，取源与播放是分开的。

## 3. 最容易复现：多源 SDK

模块：`services/vyla_api_service.dart`。

```http
GET https://sdk.vidsrc.party/api/sources

GET https://sdk.vidsrc.party/api/{source_key}/movie/{tmdb_id}

GET https://sdk.vidsrc.party/api/{source_key}/tv/{tmdb_id}/{season}/{episode}
```

`_path`（`0x7b6298`）组装上述路径；`resolve`（`0x7b5530`）接受 HTTP 200、`ok: true` 和非空 `streams`。本次这些请求无需登录或额外 API key。

目录结构：

```json
{
  "ok": true,
  "sources": [
    {"key": "hexa", "label": "Hexa", "dedicated": false},
    {"key": "moviebox", "label": "MovieBox", "dedicated": true}
  ]
}
```

2026-12-02 返回 77 项。这是 **77 个目录项目，不是 77 个经过验证的可用源**。`dedicated` 是目录字段，不能当作可播或高清标记。

解析响应示意（媒体地址已脱敏）：

```json
{
  "ok": true,
  "source": "hexa",
  "streams": [
    {
      "url": "https://<media-host>/<dynamic-path>.m3u8",
      "type": "hls",
      "quality": "Auto",
      "label": "Hexa - alpha",
      "audio": null,
      "headers": {
        "User-Agent": "<request-UA>",
        "Referer": "https://hexa.su/",
        "Origin": "https://hexa.su"
      },
      "proxyUrl": "https://sdk.vidsrc.party/proxy/v.m3u8?u=<encoded-url>&h=<encoded-headers>"
    }
  ]
}
```

应保留各条流的请求头。`url` 是源地址，`proxyUrl` 是 SDK 中转地址，不是两套独立片源。APK 通过 `ResolvedStream.fromVyla`（`0x7b4f7c`）组装直接流和 Relay 备选；中转增加一段外部服务依赖。SDK 与我们之前测试的 `vidsrc.party/api/play/...` 不是同一接口契约，不能互换响应解析代码。

### 实测结果

样本电影：TMDB `603`；剧集：TMDB `1396` / S1E1。少量定向请求，没有遍历请求全部 77 个源。

| 请求 / 线路 | 结果 | 可以得出的结论 |
| --- | --- | --- |
| `/api/hexa/movie/603` | 200，约 12.33 秒，返回 alpha、delta 两条流 | 电影取源可复现 |
| `/api/hexa/tv/1396/1/1` | 200，约 11.69 秒，返回两条流 | 季、集参数取源可复现；未继续验证该集媒体 |
| Hexa alpha | 主清单、子清单、初始化段、分片均 200 | 已读到真实 fMP4 视频数据，H.264、2592×1080 |
| Hexa alpha 音频 | 主清单有三条标为英语的独立音轨 | 应交主清单给播放器，单交视频子清单会漏音轨；未单独测试音频分片 |
| Hexa delta | API 标为 MP4，实际返回 HLS | SDK 的 `type` 字段有错误，需要检查响应与内容 |
| Hexa delta 分片 | Content-Type 为 `image/png`，含 PNG 包装和 TS 数据 | 直接探测识别为 1×1 PNG；去掉样本前 64 字节并以 MPEG-TS 探测，识别出 H.264 / AAC |
| `/api/braflix/movie/603` | 200，约 1.30 秒，返回标称 480p DASH | 取得链接，但后续跳转到媒体 CDN 返回 429，尚不能记为可播 |
| `/api/moviebox/movie/603` | 404，`ok: false, error: "no stream"` | 本次样本无资源，不代表其所有影片均不可用 |

Hexa alpha 分片限读 2 MiB，约 11.32 秒；SDK Relay 同类限读约 13.72 秒。连接、响应等待和读取都包含在内，**不是稳定吞吐测试，也不是两条路径的公平测速**。不能凭此承诺比当前来源快。主清单只列一档视频；2592×1080 是媒体编码尺寸，不保证原始画质、影片匹配或原生 1080p。

delta 清单宣称 1080 / 720 / 360 三档。本次只取列表末项用于小样本检查：标称 `640×360` 的流实际编码 `640×266`。不能只按 SDK `quality: Auto` 或清单上的高度显示实际播放分辨率。样本中的 64 字节包装也不能硬编码成所有分片的通用规则。

网络检查使用本机 Python requests，没有配置 HTTP(S) 代理环境变量，没有改变系统路由；不等同于 117 的网络路径。没有完成影片画面核对、连续播放、拖动、音画同步和实机验证。

## 4. Nova / Videasy：依赖外部解密服务

模块：`services/videasy_service.dart`；入口 `extractStream`（`0x7b14a0`）。

```http
GET https://api.videasy.net/{server_path}/sources-with-title
    ?title={urlencoded_title}&mediaType=movie&year={year}&tmdbId={tmdb_id}
```

电视剧将 `mediaType` 改为 `tv`，附加 `seasonId={season}&episodeId={episode}`。标题和年份参与请求，不能只传 ID。

APK 中固定的八条子线路：

| 名称 | server_path |
| --- | --- |
| Neon | `myflixerzupcloud` |
| Yoru | `cdn` |
| Cypher | `moviebox` |
| Sage | `1movies` |
| Jett | `primesrcme` |
| Reyna | `primewire` |
| Breach | `m4uhd` |
| Vyse | `hdmovie` |

取到加密文本后：

```http
POST https://enc-dec.app/api/dec-videasy
Content-Type: application/json

{"text":"<raw-encrypted-response>","id":"<tmdb-id>"}
```

读取 `result`，必要时再次 JSON 解码，取 `sources` 中第一条 URL 和字幕列表。交给播放器的 Referer 是 `https://player.videasy.net/`，Origin 是 `https://player.videasy.net`，另带浏览器 UA。**这个 APK 没有在该模块本地完成 Videasy 解密。**

本次 Neon / TMDB 603 请求约 29 秒超时，未进入解密阶段；其他七条未测。远端解密器和 Videasy 任一端失效都会影响该链路。

## 5. Aura / VixSrc：从播放页构造 HLS

模块：`services/vixsrc_service.dart`；入口 `extractStream`（`0x7b2608`）。

```http
GET https://vixsrc.to/api/movie/{tmdb_id}?lang=en
GET https://vixsrc.to/api/tv/{tmdb_id}/{season}/{episode}?lang=en
User-Agent: <Chrome-124-desktop-UA>
Accept: application/json, text/plain, */*
X-Requested-With: XMLHttpRequest
Referer: https://vixsrc.to/
```

1. 从 JSON 的 `src` 取得播放页。
2. 抓播放页里的 `window.video` / `window.masterPlaylist`，读视频 ID、token、expires。
3. 构造 `https://vixsrc.to/playlist/{video_id}?token=...&expires=...&lang=en`，根据页面能力附加 `b=1`、`h=1`。
4. 使用播放页 Referer 获取清单；`_patchManifest`（`0x7b33c0`）补全相对 URI、移除字幕关联并调整英语音轨默认状态，必要时返回 base64 data URI。

本次按实际 API 路径和上述头请求 TMDB 603，返回 403 HTML，未取得 HLS。静态代码存在，不表示已经解决当前服务端访问限制。该 APK 强制英语的策略也不应直接复制到 Flick。

## 6. Alpha / MovieBox：需要内容匹配和会话

主要模块：`services/moviebox_dash_service.dart`。

```text
TMDB ID → TMDB 标题 / 原名 / 年份 / 类型
  → MovieBox 标题搜索与结果匹配
  → subjectId
  → play-info（电视剧带季、集）
  → DASH / MP4 resources + signCookie + captions
```

恢复到的 TV 网关：`https://tv.aoneroom.com/wefeed-tv-bff`。

```http
GET /search/result?keyword={title}&page=1&perPage=20&subjectType=0
GET /subject/play-info/v2?subjectId={subject_id}[&se={season}&ep={episode}]
```

`findSubject`（`0x53b85c`）、`search`（`0x53cb34`）、`playInfo`（`0x52fc18`）处理匹配和取源。请求涉及会话 token 和 `x-tr-signature` / `HmacMD5`；返回媒体可能需要 `signCookie`。另有 mobile / H5 API 用于季信息、字幕等。

这条不是“TMDB ID 拼成一个匿名 MP4 URL”。APK 中还带有静态身份回退值，本记录不发布或复用这些身份。未复现完整网关会话；SDK 的 MovieBox 返回无资源，也不能当成 APK 内置网关的测试结果。

## 7. VidStuck：两阶段请求和本地 AES

模块：`services/vidstuck_service.dart`、`services/cryptojs_aes.dart`。

`resolve`（`0x7777c8`）取 TMDB 元信息后尝试 `andromeda`、`orion`、`milkyway`、`atlas`、`berkas` 五条路径。

```text
POST https://vidstuck.cc/backend/boobs
  → token、ts
GET https://vidstuck.cc/backend/servers/{path}?<obfuscated-parameters>
  → links[{link,resolution,type}]
  → decryptLink → 媒体 URL
```

首个 POST 的外层 JSON 使用混淆字段名携带 ID、媒体类型、路径和可选季集；还带一个由明文 `{id,media_type,path,season,episode}` 序列化后 AES 加密的字段。第二阶段再带 token、ts、标题、年份 / IMDb 等元信息。不是普通 `GET /servers/{tmdb_id}`。

`decryptLink`（`0x778c90`）对 `xArD_` 前缀格式先去前缀、Base64 / UTF-8 解码，再交 `CryptoJsAes.decrypt`；无前缀则直接尝试后者。AES 处理有 `Salted__` 检查和 MD5 派生，与 CryptoJS/OpenSSL 的口令格式相关。相对地址补 `https://vidstuck.cc`。这条只完成静态跟踪，未复现完整 API 会话。

## 8. VidSrc.sh：WebView 执行 WASM，不是 Chicory

模块：`services/vidsrc_sh_service.dart`；`resolve`（`0x7a143c`）。

```text
/vs_src.php?type=movie|tv&id=...（剧集另带季集）
  → 镜像页 / CFG.playerUrl / CONFIG
  → apiToken + metaApi
  → stream_urls API
  → generate.php?api_token=...
  → 加密响应及 wasm / wasm_url
  → WebView WebAssembly 解密 → 播放地址
```

`_decrypt` 创建 headless WebView，执行 `WebAssembly.compile / instantiate`，调用导出的 `alloc`、`decrypt`，从 WASM memory 解码返回文本。这里是 JavaScript + WebView，与之前 StreamViva 的 Java / Chicory 实现不同。

代码明确处理 `CONFIG.apiToken` 缺失的情况，会转向浏览器取源回退。这不能证明它能绕过实时验证，也不能据此推翻此前对 `vidsrc.sh` 的 403 结论。本次没有通过这条路径取得媒体。

## 9. 通用 WebView 嗅探回退

`screens/player/stream_resolver_screen.dart` 注入抓取脚本：

- 包装 fetch、XHR，观察页面资源和 video / source 节点。
- 匹配 `.m3u8`、`.mp4`、`.webm`、`.ts`、`manifest.mpd` 以及若干 proxy URL。
- 解析 `__NEXT_DATA__`、字幕 JSON、VTT / SRT 和字幕 Blob。
- 通过 `window.flutter_inappwebview.callHandler('HZLink', ...)` 回传候选。
- `_handleCandidate`（`0x934de0`）、`_probeUrl`（`0x9370b0`）筛选地址，处理 Referer、Origin、UA 和 Cookie，最后返回 `streamUrl / headers / alternateSources / subtitles`。

因此“需要 WebView 执行网站脚本”和“最终必须用网站播放器播放”是两回事。这个 APK 尝试让 WebView 负责找到链接，再让原生播放器接手；有运行时验证或特殊分片的来源仍可能失败。

## 10. 对 Flick 的直接价值

1. **优先候选是 Hexa**：本轮已从电影和电视剧接口拿到流，电影视频样本已验证；应下一步检查画面是否对应、音频、真实清晰度、连续播放和 117 首帧，之后再决定是否集成。
2. 可在 Go 里实现 SDK 适配器，输出现有的 URL、headers、质量和字幕契约。无需引入 Flutter，也不要求更换 mpv / Media3。
3. SDK 是额外的外部解析依赖。长期可参考相应网站适配器独立实现取源，但不能把 APK 中的账户 token、解密服务或全部 77 项目录直接当作可靠底座。
4. 格式应按响应和媒体内容验证；自动选源要结合媒体可达性、首帧、持续缓冲和画质。不能照搬“第一个解析成功就最快”。

本次没有修改 Flick 的来源选择、播放器或发布版本。
