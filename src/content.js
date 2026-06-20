/*
 * PitchShifter — content script
 * 把网页 <video>/<audio> 的声音接进 Web Audio,变调后输出。
 *
 * 引擎:Rubber Band(rubberband-wasm,纯 C API,无 new Function/embind)
 *   在 content script(隔离世界,不受页面 CSP/Trusted Types 约束)里用
 *   ScriptProcessorNode 驱动 —— 这样在 YouTube 这类启用 Trusted Types 的站点也能跑。
 * 兜底:Rubber Band 加载/静音 → SoundTouch → 直通。
 *
 * 重要:createMediaElementSource 一旦接管,声音只走我们的图;
 *   所以【等 AudioContext 真正 running 才接管】,否则会把视频弄哑。
 */
(() => {
  if (window.__pitchShifterLoaded) return;
  window.__pitchShifterLoaded = true;

  const TAG = '[PitchShifter]';
  const log = (...a) => console.log(TAG, ...a);
  const warn = (...a) => console.warn(TAG, ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const semisToScale = (s) => Math.pow(2, s / 12);

  log('content script v' + (chrome.runtime.getManifest && chrome.runtime.getManifest().version) + ' loaded @', location.href);

  const state = { enabled: false, semitones: 0 };

  let audioCtx = null;
  let observer = null;
  let engine = null;
  const disabledEngines = new Set();
  const pending = new Set();
  const controllers = new WeakMap();
  const controllerList = [];

  // Rubber Band(wasm)
  let rbi = null, RBOpt = null, rbPromise = null;
  // SoundTouch(兜底)
  let soundTouchMod = null, stPromise = null;

  const RB_ESM_URL = chrome.runtime.getURL('src/vendor/rubberband.esm.js');
  const RB_WASM_URL = chrome.runtime.getURL('src/vendor/rubberband.wasm');
  const ST_URL = chrome.runtime.getURL('src/vendor/soundtouch.js');

  const BUF = 4096;

  function getCtx() {
    if (!audioCtx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctor();
      log('AudioContext created, state =', audioCtx.state, 'sampleRate =', audioCtx.sampleRate);
      const resume = () => audioCtx.resume().catch(() => {});
      document.addEventListener('pointerdown', resume, { capture: true });
      document.addEventListener('keydown', resume, { capture: true });
      document.addEventListener('click', resume, { capture: true });
    }
    return audioCtx;
  }

  function whenRunning(ctx, cb) {
    if (ctx.state === 'running') { cb(); return; }
    let done = false;
    const finish = () => {
      if (done || ctx.state !== 'running') return;
      done = true;
      ctx.removeEventListener('statechange', onState);
      document.removeEventListener('pointerdown', onGesture, true);
      document.removeEventListener('keydown', onGesture, true);
      document.removeEventListener('click', onGesture, true);
      log('AudioContext is now running');
      cb();
    };
    const onState = () => finish();
    const onGesture = () => ctx.resume().then(finish).catch(() => {});
    ctx.addEventListener('statechange', onState);
    document.addEventListener('pointerdown', onGesture, true);
    document.addEventListener('keydown', onGesture, true);
    document.addEventListener('click', onGesture, true);
    ctx.resume().then(finish).catch(() => {});
  }

  // —— 引擎加载 ——
  function ensureRubberband() {
    if (!rbPromise) {
      rbPromise = (async () => {
        const mod = await import(RB_ESM_URL);
        RBOpt = mod.RubberBandOption;
        const bytes = await fetch(RB_WASM_URL).then((r) => r.arrayBuffer());
        const wasmModule = await WebAssembly.compile(bytes);
        rbi = await mod.RubberBandInterface.initialize(wasmModule);
        log('Rubber Band (wasm) initialized');
        return true;
      })().catch((e) => { warn('Rubber Band(wasm) 加载失败:', e && (e.message || e)); return false; });
    }
    return rbPromise;
  }
  function ensureSoundtouch() {
    if (!stPromise) {
      stPromise = import(ST_URL).then((m) => { soundTouchMod = m; return true; }).catch((e) => { warn('SoundTouch 加载失败:', e && e.message); return false; });
    }
    return stPromise;
  }

  // —— Rubber Band 控制器(隔离世界 + ScriptProcessor)——
  function makeRubberbandController(ctx) {
    const ch = 2;
    const opts = RBOpt.RubberBandOptionProcessRealTime; // R2/Faster 实时引擎
    const st = rbi.rubberband_new(ctx.sampleRate, ch, opts, 1.0, semisToScale(state.semitones));
    try { rbi.rubberband_set_max_process_size(st, BUF); } catch (_) {}

    const inP = [], outP = [];
    const inPtrs = rbi.malloc(ch * 4);
    const outPtrs = rbi.malloc(ch * 4);
    for (let c = 0; c < ch; c++) {
      inP[c] = rbi.malloc(BUF * 4);
      outP[c] = rbi.malloc(BUF * 4);
      rbi.memWritePtr(inPtrs + c * 4, inP[c]);
      rbi.memWritePtr(outPtrs + c * 4, outP[c]);
    }

    const node = ctx.createScriptProcessor(BUF, ch, ch);
    node.onaudioprocess = (e) => {
      const ib = e.inputBuffer, ob = e.outputBuffer, n = ib.length;
      for (let c = 0; c < ch; c++) {
        const d = c < ib.numberOfChannels ? ib.getChannelData(c) : ib.getChannelData(0);
        rbi.memWrite(inP[c], d);
      }
      rbi.rubberband_process(st, inPtrs, n, 0);
      const avail = rbi.rubberband_available(st);
      const got = avail > 0 ? rbi.rubberband_retrieve(st, outPtrs, Math.min(avail, n)) : 0;
      for (let c = 0; c < ch; c++) {
        const out = ob.getChannelData(c);
        if (got > 0) { const data = rbi.memReadF32(outP[c], got); out.set(data.subarray(0, Math.min(got, n))); }
        for (let i = got; i < n; i++) out[i] = 0;
      }
    };

    return {
      node,
      setSemis: (s) => { try { rbi.rubberband_set_pitch_scale(st, semisToScale(s)); } catch (_) {} },
      dispose: () => { try { for (let c = 0; c < ch; c++) { rbi.free(inP[c]); rbi.free(outP[c]); } rbi.free(inPtrs); rbi.free(outPtrs); rbi.rubberband_delete(st); } catch (_) {} },
    };
  }

  // —— SoundTouch 控制器(兜底)——
  function makeSoundtouchController(ctx) {
    const st = new soundTouchMod.SoundTouch();
    try { st.stretch.setParameters(ctx.sampleRate, 0, 0, 0); } catch (_) {}
    st.stretch.quickSeek = true;
    st.pitchSemitones = state.semitones;
    const node = ctx.createScriptProcessor(BUF, 2, 2);
    const inI = new Float32Array(BUF * 2);
    const outI = new Float32Array(BUF * 2);
    node.onaudioprocess = (e) => {
      const ib = e.inputBuffer, ob = e.outputBuffer, n = ib.length;
      const L = ib.getChannelData(0);
      const R = ib.numberOfChannels > 1 ? ib.getChannelData(1) : L;
      for (let i = 0; i < n; i++) { inI[2 * i] = L[i]; inI[2 * i + 1] = R[i]; }
      st.inputBuffer.putSamples(inI, 0, n);
      st.process();
      const take = Math.min(st.outputBuffer.frameCount, n);
      if (take > 0) st.outputBuffer.receiveSamples(outI, take);
      const oL = ob.getChannelData(0);
      const oR = ob.numberOfChannels > 1 ? ob.getChannelData(1) : null;
      for (let i = 0; i < take; i++) { oL[i] = outI[2 * i]; if (oR) oR[i] = outI[2 * i + 1]; }
      for (let i = take; i < n; i++) { oL[i] = 0; if (oR) oR[i] = 0; }
    };
    return { node, setSemis: (s) => { st.pitchSemitones = s; }, dispose: () => {} };
  }

  async function buildController(ctx, eng) {
    try {
      if (eng === 'rubberband') { if (!(await ensureRubberband())) return null; return makeRubberbandController(ctx); }
      if (eng === 'soundtouch') { if (!(await ensureSoundtouch())) return null; return makeSoundtouchController(ctx); }
    } catch (e) { warn('build', eng, 'failed:', e); }
    return null;
  }

  // —— 测量启用路由下输出是否有声 ——
  async function verifyAudible(c) {
    if (!state.enabled || !c.node) return true;
    const ctx = c.ctx;
    let srcA, outA;
    try {
      srcA = ctx.createAnalyser(); outA = ctx.createAnalyser();
      srcA.fftSize = 2048; outA.fftSize = 2048;
      try { c.source.disconnect(); } catch (_) {}
      try { c.node.disconnect(); } catch (_) {}
      c.source.connect(srcA); srcA.connect(c.node); c.node.connect(outA); outA.connect(ctx.destination);
      const buf = new Float32Array(2048);
      const lvl = (a) => { a.getFloatTimeDomainData(buf); let m = 0; for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > m) m = v; } return m; };
      let inMax = 0, outMax = 0, stalls = 0;
      for (let i = 0; i < 12; i++) {
        await sleep(200);
        if (c.mediaEl.paused || c.mediaEl.readyState < 2) { if (++stalls > 20) break; i--; continue; }
        inMax = Math.max(inMax, lvl(srcA));
        outMax = Math.max(outMax, lvl(outA));
        if (outMax > 0.0008) break;
      }
      log(`verify engine=${c.engine} inputLevel=${inMax.toFixed(4)} outputLevel=${outMax.toFixed(4)}`);
      if (inMax < 0.0008) { log('输入端无信号(媒体静音/暂停/DRM/跨域),非引擎问题'); return true; }
      return outMax > 0.0008;
    } finally {
      try { if (srcA) c.source.disconnect(srcA); } catch (_) {}
      try { if (srcA) srcA.disconnect(); } catch (_) {}
      try { if (outA && c.node) c.node.disconnect(outA); } catch (_) {}
      try { if (outA) outA.disconnect(); } catch (_) {}
      applyRouting(c);
    }
  }

  async function cascadeSetup(c) {
    const candidates = ['rubberband', 'soundtouch'].filter((e) => !disabledEngines.has(e));
    for (const eng of candidates) {
      const built = await buildController(c.ctx, eng);
      if (!built) { disabledEngines.add(eng); continue; }
      c.node = built.node; c.setSemis = built.setSemis; c.dispose = built.dispose || (() => {}); c.engine = eng; engine = eng;
      applyRouting(c);
      const audible = await verifyAudible(c);
      if (audible) { log('✓ 生效引擎:', eng); return; }
      warn('✗ 引擎输出静音:', eng, '— 切下一个');
      disabledEngines.add(eng);
      try { c.node.disconnect(); } catch (_) {}
      try { c.dispose(); } catch (_) {}
      c.node = null;
    }
    engine = 'passthrough'; c.engine = 'passthrough'; c.node = null; c.setSemis = () => {}; c.dispose = () => {};
    applyRouting(c);
    warn('⚠ 所有引擎都静音 → 直通(有声但无变调)。多半是捕获/上下文问题。');
  }

  async function attach(mediaEl) {
    if (!(mediaEl instanceof HTMLMediaElement)) return;
    if (controllers.has(mediaEl)) { applyRouting(controllers.get(mediaEl)); return; }

    const ctx = getCtx();
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch (_) {} }
    if (ctx.state !== 'running') {
      if (!pending.has(mediaEl)) {
        pending.add(mediaEl);
        warn('AudioContext 未 running(=' + ctx.state + '),等待页面交互后接管,视频暂保持原声');
        whenRunning(ctx, () => { pending.delete(mediaEl); attach(mediaEl); });
      }
      return;
    }

    let source;
    try {
      source = ctx.createMediaElementSource(mediaEl);
      log('captured media element:', mediaEl.tagName);
    } catch (err) {
      warn('无法接管该媒体(可能已占用或受 DRM 保护):', err);
      return;
    }

    const c = { mediaEl, source, ctx, node: null, engine: null, setSemis: () => {}, dispose: () => {} };
    controllers.set(mediaEl, c);
    controllerList.push(c);
    await cascadeSetup(c);
  }

  function applyRouting(c) {
    try { c.source.disconnect(); } catch (_) {}
    if (c.node) { try { c.node.disconnect(); } catch (_) {} }
    if (state.enabled && c.node) {
      c.source.connect(c.node);
      c.node.connect(c.ctx.destination);
    } else {
      c.source.connect(c.ctx.destination);
    }
  }

  function applySemitones() { for (const c of controllerList) c.setSemis(state.semitones); }
  function findMedia() { return Array.from(document.querySelectorAll('video, audio')); }

  async function enable() {
    state.enabled = true;
    getCtx();
    const media = findMedia();
    log('enable(): found', media.length, 'media element(s)');
    for (const el of media) await attach(el);
    startObserver();
  }
  function disable() {
    state.enabled = false;
    log('disable(): bypassing', controllerList.length, 'controller(s)');
    for (const c of controllerList) applyRouting(c);
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches && node.matches('video, audio')) attach(node);
          if (node.querySelectorAll) node.querySelectorAll('video, audio').forEach(attach);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => {
      try {
        if (msg.type === 'getState') {
          sendResponse({ ok: true, enabled: state.enabled, semitones: state.semitones, engine, mediaCount: controllerList.length || findMedia().length });
        } else if (msg.type === 'setEnabled') {
          log('setEnabled', msg.enabled);
          if (msg.enabled) await enable(); else disable();
          sendResponse({ ok: true, enabled: state.enabled, engine, mediaCount: controllerList.length });
        } else if (msg.type === 'setSemitones') {
          state.semitones = clamp(Number(msg.semitones) || 0, -12, 12);
          applySemitones();
          sendResponse({ ok: true, semitones: state.semitones });
        } else if (msg.type === 'reset') {
          state.semitones = 0;
          applySemitones();
          sendResponse({ ok: true, semitones: 0 });
        } else {
          sendResponse({ ok: false, error: 'unknown message' });
        }
      } catch (err) {
        warn('message handler error:', err);
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  });

  try {
    chrome.storage.local.get(['semitones'], (r) => {
      if (typeof r.semitones === 'number') state.semitones = clamp(r.semitones, -12, 12);
    });
  } catch (_) {}
})();
