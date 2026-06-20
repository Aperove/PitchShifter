# Privacy Policy — PitchShifter

_Last updated: 2026_

**PitchShifter collects no data. None.**

- ❌ No analytics, no tracking, no telemetry, no accounts.
- ❌ No network requests of any kind. All audio processing runs **locally** in your browser via bundled WebAssembly — nothing is uploaded.
- ✅ The only thing saved is your **last chosen pitch value**, stored locally on your device via `chrome.storage.local`. It never leaves your machine and is not shared with anyone.

## Permissions, and why they're needed

- **Host access (`http://*/*`, `https://*/*`)** — to read the `<video>`/`<audio>` element on the page you're on, so it can route that audio through the local pitch-shifting engine. It only does anything when you turn the extension **on**.
- **activeTab / scripting** — to connect to (and if needed, inject the script into) the current tab when you open the popup.
- **storage** — to remember your last pitch setting, locally.

## No remote code

All code, including the Rubber Band WebAssembly engine, is bundled in the extension package. Nothing is fetched or executed from a remote server.

## Contact / Source

- Source code: https://github.com/Aperove/PitchShifter
- Issues: https://github.com/Aperove/PitchShifter/issues

---

# 隐私政策(中文)

**PitchShifter 不收集任何数据。**

- 无统计、无追踪、无账号;**不发起任何网络请求**,所有变调处理都在你本地浏览器里完成。
- 唯一保存的是你**上次选择的半音值**,通过 `chrome.storage.local` 存在你自己的设备上,不会上传、不会共享。

权限用途:访问页面上的音视频元素(仅在你开启时)以做本地变调;activeTab/scripting 用于打开弹窗时连接当前标签页;storage 用于记住上次设置。所有代码(含 Rubber Band WASM)均打包在扩展内,无远程代码。
