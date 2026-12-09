# Vidsrc.win 播放源取源方法与筛选记录

最后更新：2026-12-09（北京时间）。项目：Flick。

12 月 9 日补充：已将 Cinejoy 接入电影 / 剧集的可选视频源，默认 Nebula，保留 Vidrock 原有全局默认和 Hexa Alpha 规则。详见 [Cinejoy 接入验证](validation/cinejoy-integration.md)。前期 117 原生探测中，Cinejoy 的电影和剧集样本能出画面、拖动后恢复；电脑使用代理，117 没有代理，耗时不能混为一组。ThugTV 未通过该次原生首帧验证，暂不接入。下文 12 月 2 日记录保留其当时的验证边界。

目标：持续分析 [Vidsrc.win](https://vidsrc.win/) 聚合的不同播放网站，保留已经取得真实播放链接的方法，逐步筛选出画质高、首帧快、连续播放和拖动稳定的视频源。当前没有一个网站已经通过完整的持续高清播放验收；取得链接和能出画面是阶段性结果。

本文是后续调研的总入口。取源实现与播放器适配的边界见 [video-sources.md](video-sources.md)，详细实机记录见各网站下的验证链接。临时地址、签名和会话 token 不作为可复用的方法保存，示例均使用占位符。

新增：[Cineby APK 取源分析](cineby-apk-playback-analysis.md)。已从 APK 恢复多源 SDK、Videasy、VixSrc、MovieBox、VidStuck、VidSrc.sh 和 WebView 嗅探链路；SDK 当日目录有 77 项。Hexa 已接入 Flick 的共享取源和多网站弹窗，见 [多网站选择验证](validation/multisite-source-picker.md)；尚未在 117 验证。

## 1. 当前结论

| 网站 | Vidsrc.win 中的名称 | 真实链接获取 | 实机结果 | 当前决定 |
| --- | --- | --- | --- | --- |
| [vidsrc.party](https://vidsrc.party) | Brelix | 已掌握电影、剧集接口与异步轮询，取得 HLS 清单和分片 | mpv、Media3 均能出画面；后续反复缓冲，部分影片只有非原声音轨 | 保留方法，已被 Vidrock 替换，继续作为对照 |
| [vidrock.to](https://vidrock.to) | **Azute** | 已掌握电影、剧集接口及 URL 解码，Go 已集成 | Media3 可播；固定 1080p 已生效，但仍有多次缓冲 | 当前试用来源，继续筛选替代网站 |
| [vidlink.pro](https://vidlink.pro) | Vidlink | 本轮只检查入口，返回 403；没有取得可验证的播放清单 | 未验证 | 待重新分析，不能当成可用源 |
| [vidnest.fun](https://vidnest.fun) | Nest | 入口页面返回 200，尚未取得媒体链接 | 未验证 | 待分析 |
| [embed.wplay.me](https://embed.wplay.me) | Vid | 入口页面返回 200，尚未取得媒体链接 | 未验证 | 待分析 |
| [vidsrc.sh](https://vidsrc.sh) | 不在本次 34 项快照内；此前单独调研 | 已追踪页面链路，受保护接口返回 403，没有取得 HLS | 未验证 | 暂缓，不与 Brelix 混同 |
| [hexa.su](https://hexa.su) | 从 Cineby APK 扩充，非下表 34 项快照 | 通过 `sdk.vidsrc.party/api/hexa/...` 取得电影 / 剧集链接，已接入 Flick；纠正 SDK 的 MP4 / HLS 误标 | Go 真实取源和浏览器交互通过；117 未验证，分片包装需实机检查 | 多网站弹窗的第二个网站，继续验证 |

**已掌握独立网站取源方法的是 Brelix 和 Vidrock；新增 Hexa 的外部 SDK 取源路径。** 后者仍依赖解析服务，未恢复 Hexa 自身的独立接口。其他网站即使存在本地脚本、能打开页面或返回资源服务器域名，也尚不能据此记为“已取源”。

Cineby SDK 的 Braflix 能返回标称 480p DASH，但媒体 CDN 返回 429，因此尚未通过媒体验证。APK 的 Aura / Nova / Alpha 分别对应 VixSrc / Videasy / MovieBox，不能与 Vidrock 的同名线路混同。

“换源”在这里指换另一个网站。Vidrock 内的 Nova、Lyra 等属于同一个网站的线路；切换这些线路或在 Brelix 中排除一个 token，都不代表换了网站。

## 2. Vidsrc.win 与各网站的关系

Vidsrc.win 提供目录和来源菜单，选择不同来源会切换播放器 iframe。它没有提供一个已经验证、可通用于所有来源的真实媒体解析接口。

取源链路应分别记录：

```text
TMDB 电影 / 电视剧身份
  → Vidsrc.win 选中的来源网站及其 iframe
  → 来源自己的取源接口 / 页面请求
  → 动态播放清单 URL + 必要请求头
  → 子清单、分片、音轨和字幕
  → Flick 播放器实测
```

本次来源列表取自 Vidsrc.win 当日公开客户端 `assets/index-DCb5aHd0.js` 的 `oa` 数组。名称可能与实际网站品牌不同：**Azute 对应 Vidrock**，而 **Vidsrc HD 对应 braflix.dev**。以后以实际 iframe 域名、请求与媒体内容确认来源，不能只按菜单名判断。

同一个网站的不同线路也可能共享底层视频。不同域名、不同线路名称、不同 token 都不能单独证明视频资源独立。

## 3. 已掌握：Brelix / vidsrc.party

### 3.1 电影与剧集请求

电影：

```http
GET https://vidsrc.party/api/play/movie/{tmdb_id}?async=1&wait=1
Referer: https://vidsrc.party/movie/{tmdb_id}
Accept: */*
User-Agent: <对应播放请求使用的 UA>
```

剧集：

```http
GET https://vidsrc.party/api/play/tv/{tmdb_id}/{season}/{episode}?async=1&wait=1
Referer: https://vidsrc.party/tv/{tmdb_id}/{season}/{episode}
```

身份使用 TMDB ID，电视剧需要同时传季和集。

### 3.2 异步响应与地址读取

脱敏后的成功结构：

```json
{
  "jobId": "<job_id>",
  "status": "ready",
  "result": {
    "token": "<dynamic_token>",
    "source": { "kind": "auto", "quality": null },
    "file": {
      "playlist": "/v/<dynamic_token>/stream",
      "stream": "/v/<dynamic_token>/stream",
      "playback": "hls",
      "mime": "application/vnd.apple.mpegurl",
      "hlsStart": "/api/v/<dynamic_token>/hls",
      "stats": "/api/v/<dynamic_token>/stats",
      "subtitles": "/api/v/<dynamic_token>/subtitles"
    }
  }
}
```

若 `status=running`，保留相同影片 Referer，继续请求：

```http
GET https://vidsrc.party/api/jobs/{job_id}?wait=1
```

`ready` 后优先读取 `result.file.playlist`，缺失时再检查 `stream`；按 `https://vidsrc.party` 补全相对 URL。`error`、空地址或不支持的格式不能交给播放器当作成功结果。

### 3.3 清单与分片

- `/v/{token}/stream` 返回 HLS 清单，不是视频文件本体。
- 清单内的 `/p/{token}/...` 是后续分片请求，播放器需继续携带匹配的 Referer / UA。
- 播放清单和分片均成功，才证明该动态地址在本次会话里可读。
- 曾观察到旧 token 返回 HTTP 410，需重新取源；未测定固定有效期。
- 字幕和 stats 接口已在网站中观察到，Flick 尚未完整接入该网站的字幕链路。

### 3.4 网页的恢复机制

当日 `embed.js?v=phase-1` 使用 JW Player，并导入 `recovery.js?v=seek-fix-3`：

- 取源支持 `quality` 和 `exclude`；`exclude` 的值来自此前返回的动态 token。
- `audio=sub|dub` 是网站的动漫原声/配音参数，不能当作 `audio=en` 使用。
- 网页每 2.5 秒轮询 stats；seek 时节流 POST `/api/v/{token}/seek`。
- 恢复模块会区分仍有数据到达与完全停滞，进行有限重试，再考虑换线路。
- 实测带 `exclude` 重新取源时，仍可能拿到同一底层媒体资源。

这些是网站客户端行为证据，不能据此声称 Flick 已实现同样的恢复逻辑。

### 3.5 实测与保留原因

- 电影 `603`、剧集 `171802 S1E1` 的解析接口和 HLS 请求成功。
- preview.7 在 117 用 Media3 播放电影 603，首帧约 1.66 秒；初次缓冲约 4.68 秒，之后连续推进约 213 秒；跳到 600 秒耗时约 16.48 秒。
- 后续电影 `969681` 反复耗尽缓存，曾出现约 17.7 秒缓冲；唯一音轨标为 `ta`（泰米尔语）。
- mpv 也能播放，经必要 TLS / 请求头配置后出现真实画面；当次缓存耗尽，解码和输出丢帧计数为零。不能把供给问题直接判为 mpv 解码故障。
- 电脑浏览器与安卓最初网络路径不同，不能将其速度直接作同条件比较。

方法保留在 [preview.7 的 online.go](https://github.com/aston314/flick-tv/blob/f621aa892c9641dd7b23e21c021162b686d2a5f4/core/internal/server/online.go)。验证详情见 [Media3 / Brelix 实机记录](validation/media3-online-117.md)。

## 4. 已掌握：Vidrock / vidrock.to（菜单名 Azute）

### 4.1 请求与原始返回

```http
GET https://vidrock.to/api/movie/{tmdb_id}
Referer: https://vidrock.to/movie/{tmdb_id}
Accept: application/json
Cache-Control: no-cache
```

```http
GET https://vidrock.to/api/tv/{tmdb_id}/{season}/{episode}
Referer: https://vidrock.to/tv/{tmdb_id}/{season}/{episode}
```

原始响应按线路名称组织，直接提供语言标签、类型和混淆后的 URL，**没有通用清晰度字段**：

```json
{
  "Nova":  { "url": "<base64url_ciphertext>", "language": "English", "flag": "us", "type": "hls" },
  "Atlas": { "url": "<base64url_ciphertext>", "language": "English", "flag": "us", "type": "hls" },
  "Lyra":  { "url": "<base64url_ciphertext>", "language": "Hindi", "flag": "ind", "type": "hls" },
  "Astra": { "url": "", "language": "", "flag": "", "type": "" }
}
```

观察到的 15 个槽位：Nova、Atlas、Astra、Orion、Luna、Lyra、Elara、Vega、Aether、Solara、Altair、Cyra、Seren、Aeris、Vela。每部影片实际非空数量不同；名称不代表固定语言。

初次电影 603 返回 3 条、电影 969681 返回 10 条、TV 171802 S1E1 返回 4 条，这是当时接口的样本数量，**包含后来被排除的 Atlas**。

### 4.2 URL 解码方法

当日公开客户端：`https://vidrock.to/assets/index-luXK8qtp.js`。

SHA256：`6c4b11e665e65ad130ca76ddf359d6f8405a608b9582763d77e30e5bad3d4171`。

该版本函数 `TZ` 的处理顺序：

1. 将线路 `url` 按 base64url 解码，处理 `-`、`_` 和缺失 padding。
2. 取前 12 字节作为 AES-GCM nonce。
3. 剩余数据为密文及认证 tag；使用公开客户端中的 32 字节密钥解码。
4. 将明文按 UTF-8 转成媒体 URL，再校验 scheme、host 等。

这是网站公开客户端的 URL 混淆格式。Go 已实现相同格式，固定测试向量验证了 nonce/tag 布局；密钥与校验逻辑保存在 [online.go](../core/internal/server/online.go) 的 `vidrockURLKey` / `decodeVidrockURL`。以后若规则变化，需要重新记录实际公开脚本及其 SHA256，不能假定旧变量名、旧密钥永久有效。

### 4.3 媒体请求头与承载方式

```http
Referer: https://vidrock.to/
Origin: https://vidrock.to
Accept: */*
User-Agent: <取源与播放器一致的 UA>
```

解码结果可能是多个 CDN 的 HLS 地址，必须将必要请求头应用到主清单、子清单及分片请求。当前 Go 返回源地址，Android 播放器直连，不依赖电脑中转；当前在线视频使用 Media3，种子使用 mpv。

部分 Nova 分片含约 64 字节 PNG 前缀，后面是 MPEG-TS。曾发生普通文件探测只识别图片、强制 TS 探测识别 H.264/AAC 的情况；Media3 的原生 HLS 播放已出画面。其他播放器需单独实测，不能仅按文件扩展名判断。

### 4.4 清晰度如何取得

Nova 的主清单示例：

```m3u8
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
<1080p_variant_url>
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720
<720p_variant_url>
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
<360p_variant_url>
```

部分影片还提供 `3840x2160` 档。以下三者分别保存：

| 信息 | 来源 | 含义 |
| --- | --- | --- |
| 最高可用档位 | 主清单 `RESOLUTION` | 网站声明提供的档位，不等于已验证这一档的全部分片 |
| 当前解码尺寸 | 播放器 video-size | 当前实际画面大小；宽银幕影片可为 1920×800、1280×534 |
| 主观画质 | 实际看片 | 清晰度、压缩、噪点、是否低清放大；像素尺寸不能替代 |

Flick 浏览资源时只读清单元数据，单次上限 512 KiB、并发 4、总识别预算 7 秒，不为卡片扫描整段视频。单一媒体清单未提供尺寸时显示“清晰度待识别”，不根据 URL 中的 `720` / `480` 猜测。相关实现见 [online_quality.go](../core/internal/server/online_quality.go)。

播放器有独立画质图标，选择“自动”或实际支持的固定档位。自动模式在 117 曾从 360p 升到 720p 再降回 360p；固定 1080p 已切到 1920×800，位置未重置。主清单标为 1080p、当前自动播放 360p 时，不能误记成“网站只有 360p”。

### 4.5 Atlas：明确排除

Atlas 多次请求返回 HTTP 502。用户已要求排除；当前在 URL 解码及清单识别前过滤 Atlas。保留其历史记录便于以后解释筛选结果，不默认重新启用。

### 4.6 实测与当前不足

- preview.8 已安装到 117，Nova 能播放；初次自动选择 640×266，首帧约 12.65 秒。
- preview.10 已验证画质选择，固定 1080p 出现真实 1920×800 画面，但仍多次缓冲，单次等待曾约 24 秒。
- 电影 1368337 的 Lyra 实际播放为 1280×720；同片 Nova 主清单声明最高 2160p，未完成持续 4K 验证。
- 电脑直连的单个 5.005 秒分片样本：1080p 约 1.35 MB、下载约 9.89 秒；720p 约 0.86 MB、约 9.17 秒。该小样本说明此路径存在供给不足，不能推广为所有影片、线路和时段的速度。
- 接口英语标签与原声音轨、完整影片一致性仍需逐片核对；不按语言自动过滤，用户可自行选线。
- 动态地址的准确过期时间、重取后的续播、完整字幕链路和长期高清稳定性尚未全部验收。

详情见 [Vidrock 首次实机记录](validation/vidrock-117.md) 和 [画质切换与旧帧修复记录](validation/vidrock-quality-117.md)。

## 5. 已追踪但未完成：vidsrc.sh

此前单独分析过 [streamviva-android](https://github.com/loak7993-code/streamviva-android)，该调研与 Brelix 不是同一个网站。

观察到的链路：

```text
/embed/movie/{imdb}
  → /vs_src.php?type=movie&id={imdb}
  → 临时镜像页面
  → /embed/player/movie/{imdb}?vs=...
  → 页面验证
  → /embed/verify.php
  → api.php?...&stream_urls&api_token=...
  → stream-host /generate.php?api_token=...
  → 预期的媒体清单与分片（本次未取得）
```

公共元数据返回了标题、文件名和 `stream_urls_api_host`，但播放接口返回 `403 invalid api token`。`stream_urls_api_host` 是接口服务器，不能当成真实播放地址。Chicory/WASM 的存在也不能替代有效的接口会话。当前只保留发现，状态为“未取到媒体清单，原生播放未验证”。

## 6. 当日 34 个来源的后续清单

下列 URL 是 Vidsrc.win 来源配置的基础地址，**不是全部已经拿到的视频链接**。电影/剧集路径由各网站规则补充。未知状态保留为待分析，不把名字相似的网站当作同一接口。

| 菜单名称 | 基础地址 | 状态 |
| --- | --- | --- |
| Brelix | https://vidsrc.party | 已取源；已替换，方法保留 |
| Vidsrc HD | https://braflix.dev/embed | 待分析 |
| Vidads | https://vidstuck.cc/embed | 待分析 |
| Braflix | https://api.cineby.homes/embed | 待分析 |
| Bolt | https://vidbolt.xyz | 待分析 |
| Azute | https://vidrock.to | 即 Vidrock；当前试用 |
| Vid | https://embed.wplay.me/embed | 页面 200；未取到媒体 |
| Mist | https://play.xpass.top/e | 待分析 |
| Peach | https://peachify.net/embed | 待分析 |
| Nest | https://vidnest.fun | 页面 200；未取到媒体 |
| Pass | https://vidcore.net | 待分析 |
| Mistify | https://vaplayer.ru/embed | 待分析 |
| Simplify | https://zxcstream.cc/player | 待分析 |
| Cine | https://cinesrc.st/embed | 待分析 |
| Vidmux | https://vidlux.site/embed | 待分析 |
| Diablo | https://vsembed.ru/embed | 待分析 |
| Italian | https://vixsrc.to | 待分析 |
| Vidind | https://player.vidify.top/embed | 待分析 |
| Main | https://player.vidzee.wtf/embed | 待分析 |
| Vidlink | https://vidlink.pro | 入口 403；未取到媒体 |
| Nero | https://vidfast.pro | 待分析 |
| Flixify | https://vidflix.club | 待分析 |
| Astra | https://vidsrc.su/embed | 待分析 |
| Vidplay | https://vidsrc.cc/v2/embed | 待分析 |
| Hindi | https://www.viduki.net/1 | 待分析 |
| Vidsrc | https://vidsrc2.ru/embed | 待分析 |
| 2embed | https://www.2embed.stream/embed | 待分析 |
| PrimeWire | https://primesrc.me/embed | 待分析 |
| French | https://frembed.pics/api | 待分析 |
| French No Ads | https://zenix.mom/embed | 待分析 |
| Club | https://moviesapi.to | 待分析 |
| Sage | https://111movies.com | 待分析 |
| Aura | https://player.autoembed.app/embed | 待分析 |
| Portuguese | https://superflixapi.beer | 待分析 |

## 7. 后续统一筛选方法

每轮用相同 TMDB ID、季集、固定清晰度和相近时间对比，记录设备、播放器、版本、网络路径和代理状态。浏览器自动降到低清后流畅，不能证明安卓固定 1080p 也会流畅。

建议每个候选至少验证一部电影和一集电视剧，并覆盖以下项目。连续 10 分钟固定 1080p 可作为第一轮比较窗口；这是后续测试目标，当前不是已达成结论。

| 项目 | 必须留下的数据 |
| --- | --- |
| 取源 | 入口/iframe、请求方法、ID 类型、季集、请求头、响应字段、耗时、脚本版本或 SHA256 |
| 链接可读 | 主清单、子清单、分片的状态码与格式；是否为验证页或空响应 |
| 画质 | 主清单声明、固定选择、实际解码尺寸、码率/分片体积及主观观感 |
| 首帧 | 取源耗时与播放器准备到首帧耗时分别计时 |
| 连续播放 | 观察时长、媒体推进、缓冲次数、总等待和最长等待；自动升降档单独记录 |
| 跳转 | 向前、向后及远距离 seek 的目标、恢复耗时，是否重新取源 |
| 音轨/字幕 | 接口标签、实际音轨、原声/配音、字幕列表与同步情况 |
| 有效期 | 旧链接的失败码、重取过程、能否保持观看位置 |
| 播放器兼容 | 分别记录实际使用的 Media3/mpv，不因换网站而默认换播放器 |
| 结论 | 本次适用影片/线路、保留/排除/待查原因、下一步与未验证项 |

可补充 `分片耗时 ÷ 媒体时长`：小于 1 代表该样本供给快于播放消耗，大于 1 表示持续播放可能耗尽预缓冲。单个分片只能定位问题，候选排名仍需多个分片和连续播放结果。

优先选择固定 1080p 下可持续供给、拖动恢复快、原声可靠的来源，再比较更高画质。清单的 `2160p` 标签和一次首帧成功都不足以判定网站胜出。

## 8. 新网站记录模板

以后在本文增加方法小节并更新总表；长日志单独放 `docs/validation/`，此处只保留结论、取源方法和证据链接。

```markdown
### 网站：<名称与域名>

- 调研/复测日期：
- Vidsrc.win 菜单名与实际 iframe：
- 状态：待分析 / 已取源 / 看片试用 / 已验证 / 已排除
- 输入身份：TMDB 或 IMDb；movie/tv；季集参数
- 请求链路：方法、端点、必要头、轮询/解码步骤
- 脱敏响应与播放 URL 字段：
- 动态地址、过期和重取：
- 客户端资源 URL、版本/SHA256、代码位置：
- 主清单档位 / 实际解码尺寸 / 固定选档：
- 音频语言 / 字幕：
- 设备、播放器、APK版本、网络/代理状态：
- 样本 TMDB ID、季集、线路：
- 取源耗时 / 首帧 / 连播缓冲 / seek：
- 当前结论和限制：
- 证据文档/提交：
- 下一步：
```

## 9. 现有证据索引

- [取源适配及当前产品行为](video-sources.md)
- [Brelix / Media3 实机测量](validation/media3-online-117.md)
- [Vidrock 初次切换](validation/vidrock-117.md)
- [Vidrock 固定画质及重播旧帧修复](validation/vidrock-quality-117.md)
- [Go Vidrock 解码和取源](../core/internal/server/online.go)
- [Go 清单质量识别](../core/internal/server/online_quality.go)
- [Media3 实际格式选择](../android/app/src/main/java/tv/flick/local/NativeMedia3PlayerController.java)
- [历史 Brelix 取源实现](https://github.com/aston314/flick-tv/blob/f621aa892c9641dd7b23e21c021162b686d2a5f4/core/internal/server/online.go)

当前记录只总结已发生的分析和测量；新增网站后继续追加，不覆盖已失败、已排除来源的原因。
