/* PitchShifter — popup 控制面板(i18n) */
const $ = (id) => document.getElementById(id);
const t = (k, subs) => chrome.i18n.getMessage(k, subs) || k;
let tabId = null;

function send(msg) {
  return new Promise((resolve) => {
    if (tabId == null) return resolve(null);
    try {
      chrome.tabs.sendMessage(tabId, msg, (resp) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(resp);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

// 确保目标页里有活的 content script;没有就按需注入
async function ensureContentScript() {
  let state = await send({ type: 'getState' });
  if (state && state.ok) return state;
  if (tabId != null && chrome.scripting && chrome.scripting.executeScript) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content.js'] });
      await new Promise((r) => setTimeout(r, 350));
      state = await send({ type: 'getState' });
      if (state && state.ok) return state;
    } catch (e) {
      console.log('[PitchShifter popup] injection failed:', e && e.message);
    }
  }
  return null;
}

function engineName(e) {
  if (e === 'rubberband') return t('engineRubberband');
  if (e === 'soundtouch') return t('engineSoundtouch');
  if (e === 'passthrough') return t('enginePassthrough');
  return '';
}

function setSemisLabel(v) {
  $('semisVal').textContent = v > 0 ? `+${v}` : `${v}`;
  $('range').value = String(v);
}

function setStatus(state) {
  const el = $('status');
  el.textContent = '';
  el.className = 'status';
  if (!state) {
    const s = document.createElement('span');
    s.className = 'warn';
    s.textContent = t('statusUnsupported');
    el.appendChild(s);
    return;
  }
  if (!state.enabled) { el.textContent = t('statusOff'); return; }
  const eng = engineName(state.engine);
  const tail = eng ? ` · ${eng}` : '';
  if (state.mediaCount > 0) el.textContent = t('statusCaptured', [String(state.mediaCount)]) + tail;
  else el.textContent = t('statusNoMedia') + tail;
}

function setPanelEnabled(on) { $('panel').classList.toggle('disabled', !on); }

async function applySemis(v, persist) {
  const val = Math.max(-12, Math.min(12, v | 0));
  setSemisLabel(val);
  if (persist) {
    chrome.storage.local.set({ semitones: val });
    await send({ type: 'setSemitones', semitones: val });
  }
}

function localizeStatic() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const m = t(el.getAttribute('data-i18n'));
    if (m) el.textContent = m;
  });
}

async function init() {
  localizeStatic();
  try { $('ver').textContent = 'v' + chrome.runtime.getManifest().version; } catch (_) {}

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab && tab.id;

  const store = await chrome.storage.local.get(['semitones']);
  let semis = typeof store.semitones === 'number' ? store.semitones : 0;

  const state = await ensureContentScript();
  if (state && state.ok) {
    semis = state.semitones;
    $('toggle').checked = state.enabled;
    $('toggle').disabled = false;
    setPanelEnabled(state.enabled);
    setStatus(state);
  } else {
    $('toggle').checked = false;
    $('toggle').disabled = true;
    setPanelEnabled(false);
    setStatus(null);
  }
  setSemisLabel(semis);

  $('toggle').addEventListener('change', async (e) => {
    const on = e.target.checked;
    setPanelEnabled(on);
    const resp = await send({ type: 'setEnabled', enabled: on });
    setStatus(resp && resp.ok ? resp : { enabled: on, mediaCount: 0 });
  });
  $('range').addEventListener('input', (e) => applySemis(parseInt(e.target.value, 10), true));
  $('minus').addEventListener('click', () => applySemis(parseInt($('range').value, 10) - 1, true));
  $('plus').addEventListener('click', () => applySemis(parseInt($('range').value, 10) + 1, true));
  $('reset').addEventListener('click', async () => {
    setSemisLabel(0);
    chrome.storage.local.set({ semitones: 0 });
    await send({ type: 'reset' });
  });
}

init();
