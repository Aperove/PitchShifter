# PitchShifter — 视频/音频变调浏览器插件(练唱用)

给网页里的 `<video>` / `<audio>` **实时变调**:改变调号(±12 半音)但**不改变速度**,方便练唱、转调、扒谱。免费、开源、无追踪。

**专业级音质**:变调内核用的是 [Rubber Band Library](https://breakfastquay.com/rubberband/)——众多专业音频软件同款的时间伸缩/变调引擎。「女歌男唱」常用的降 5 也清晰不糊。

> 🤖 **为什么会有这个插件:** 市面上的网页变调插件,要么有毒,要么用几下就开始收费。一气之下,作者把需求丢给 **Claude(Anthropic 的 AI)**,让它从零做了这个——免费、开源、无套路,音质还更好。**作者一行代码都没写**,全程只是描述想法,由 Claude 设计并实现。
>
> 🤖 **Why this exists:** Every pitch-shifter extension the author tried was either sketchy or started charging after a few uses. Fed up, the author handed the idea to **Claude (Anthropic's AI)**, which built this from scratch — free, open-source, no catches, and better quality. **The author didn't write a single line of code.**

> **v1.0.0**:把 Rubber Band 的 WASM 跑在 content script(隔离世界)+ ScriptProcessor,因而在 **YouTube 这类启用 Trusted Types 的站点也能用**(之前用 AudioWorklet 会被页面策略拦掉 WASM 初始化)。

## 功能

- 半音变调 **−12 ～ +12**,不变速
- **Rubber Band 高音质引擎**(实时 R2/Faster);降 5 这类大跨度也干净
- 加载失败/静音时自动回退 SoundTouch,再不行直通——**保证有声**
- 一键开关 / 归零
- 自动接管页面里后续出现的播放器(SPA 站点也行)
- 记住上次设置

## 安装(加载未打包扩展)

### Chrome / Edge

1. 打开 `chrome://extensions`(Edge 是 `edge://extensions`)
2. 右上角打开 **开发者模式**
3. 点 **加载已解压的扩展程序**,选择本仓库根目录(含 `manifest.json` 的那层)
4. 工具栏出现图标即可用

> 改了代码后:回扩展页点该扩展的 **刷新/重新加载**,并 **刷新目标网页**。

## 使用

1. 打开有视频/音频的页面(YouTube、Bilibili 等),开始播放
2. 点工具栏的 PitchShifter 图标(确认显示的版本号)→ 打开开关 → 拖半音滑块(或 −/＋)
3. 没声音时:在网页上点一下(浏览器要求用户交互后才放行音频)
4. 弹窗状态栏会显示当前引擎(Rubber Band 高音质 / SoundTouch 兼容模式 / 直通)

## 引擎与音质

| 引擎 | 何时启用 | 特点 |
|---|---|---|
| **Rubber Band**(WASM,content script + ScriptProcessor,R2/Faster) | 默认,几乎所有站点 | 实时高音质,大跨度变调(如降 5)干净 |
| **SoundTouch**(ScriptProcessor) | Rubber Band 加载失败/静音时自动回退 | 兼容性最强,大跨度有轻微「水下感」 |
| 直通(无变调) | 两个引擎都静音时 | 保证有声,便于排查捕获/上下文问题 |

- 只用 Rubber Band 的 **R2/Faster 实时引擎**;R3/Finer 是离线引擎,实时流里会输出静音,故不启用。
- 变调内核跑在 **隔离世界的 content script**,不受页面 CSP / Trusted Types 限制(这是能在 YouTube 工作的关键)。
- 实时变调存在**轻微延迟**,表现为视频对口型略偏、拖滑块响应略慢,练唱够用。
- 启用后会有 1~2 秒自检(测量输出电平),自动挑能出声的引擎。
- 处理在主线程(ScriptProcessor),页面极忙时可能偶有爆音;后续可升级到「Worklet + 同款无 eval 的 WASM」。

## 已知限制(浏览器硬规则,非 bug)

- **DRM 加密流无法处理**:Netflix、Spotify、Apple Music、网易云加密音频等。
- **跨域且未配 CORS 的媒体可能静音**。
- 一旦接管某媒体元素,“关闭”是切回**直通**(浏览器不允许还给默认输出)。

## 工作原理

```
<video>/<audio> → MediaElementSource → ScriptProcessor[Rubber Band wasm | SoundTouch] → 扬声器
```

- 变调内核:[Rubber Band](https://breakfastquay.com/rubberband/),经 [rubberband-wasm](https://github.com/Daninet/rubberband-wasm)(纯 C API,无 embind / `new Function`)编译为 WASM。
- content script 动态 `import` `rubberband.esm.js`,`fetch` + `WebAssembly.compile` 加载 `rubberband.wasm`,在 ScriptProcessor 回调里 process/retrieve。
- 因为不用 `new Function`/eval,可在 Trusted Types 站点运行;又因为在隔离世界,不受页面 CSP 限制。

## 目录结构

```
manifest.json                MV3 清单(含 wasm-unsafe-eval 的 CSP)
src/
  content.js                 选引擎、接管媒体、变调、与 popup 通信
  popup.html / popup.js      控制面板
  vendor/
    rubberband.esm.js        rubberband-wasm 的 JS 接口(GPL)
    rubberband.wasm          Rubber Band 编译产物(GPL)
    soundtouch.js            SoundTouchJS 兜底(LGPL)
package.json                 开发期依赖;npm run vendor 可重新拷贝 wasm
```

重新生成内核(升级 rubberband-wasm 后):`npm install && npm run vendor`

## Roadmap

- [x] Rubber Band 实时引擎(R2,content script + ScriptProcessor)
- [x] 输出电平自检 + 引擎级联兜底(SoundTouch / 直通)
- [x] 兼容 Trusted Types 站点(YouTube)
- [ ] 升级到 **AudioWorklet + 同款无 eval 的 WASM**(更低延迟、避免主线程爆音)
- [ ] **变速**(放慢难句、不变调)——Rubber Band 已支持 `set_time_ratio`
- [ ] **A–B 段落循环**;**人声消除**(出伴奏)
- [ ] **Firefox 打包**;工具栏图标;上架商店

## 许可

**GPL-2.0-or-later**(因捆绑 GPL 的 Rubber Band)。详见 [LICENSE](LICENSE)。公开分发前请附完整 GPL-2.0 文本。
