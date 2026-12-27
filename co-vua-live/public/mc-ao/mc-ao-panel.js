/*
 * MỤC "MC ẢO" trên bảng điều khiển (module riêng; máy chủ: src/mc-ao, màn hình LIVE: mc-ao-live.js).
 */
import { connect } from '../net.js';
import { setupGiongPanel, vnEntries } from './mc-ao-giong-panel.js';
import { setupCuoiPanel, renderLaughs } from './mc-ao-cuoi-panel.js';
import { setupHocPanel, renderHoc } from './mc-ao-hoc-panel.js';

const $ = (id) => document.getElementById(id);
let cur = null;

const set = (patch) => net.command('mcAo', { act: 'set', patch });
const idle = (el) => document.activeElement !== el;

let lastPersonaFor = null; // nhân vật đang hiện tính cách trong ô

function fillSelect(sel, entries, value) {
  const key = JSON.stringify(entries);
  if (sel.dataset.k !== key) {
    sel.replaceChildren(...entries.map(([v, t]) => Object.assign(document.createElement('option'), { value: v, textContent: t })));
    sel.dataset.k = key;
  }
  if (idle(sel)) sel.value = value;
}

/** Ô chọn giọng: giọng Edge (cần mạng) + giọng VieNeu chạy trên máy (có "Giọng của tôi"). */
function fillVoices(v) {
  const voices = [...vnEntries([v.voiceMc, v.voiceRef]), ...Object.entries(v.voices || {}).map(([k, t]) => [k, 'Edge · ' + t])];
  fillSelect($('mcVoiceMc'), voices, v.voiceMc);
  fillSelect($('mcVoiceRef'), voices, v.voiceRef);
}

function render(s) {
  const v = s && s.mcAo;
  if (!v) return;
  cur = v;
  if (idle($('mcOn'))) $('mcOn').checked = !!v.on;
  const ai = v.ai || {};
  const gi = v.giong || {};
  const bits = [];
  bits.push(ai.hasKey ? (ai.error ? `⚠ AI: ${ai.error}` : ai.resting ? '⏸ Gemini đang nghỉ (hết lượt miễn phí tạm thời)' : '✅ đã có khóa Gemini') : '❌ chưa có khóa Gemini (MC chỉ đọc lời game + câu mẫu)');
  if (String(v.voiceMc).startsWith('vn:')) bits.push(gi.vnError ? `⚠ giọng VieNeu lỗi (${gi.vnError}) - đang đọc tạm bằng HoaiMy` : '🎙 giọng VieNeu (chạy trên máy)');
  else bits.push(gi.error ? `⚠ giọng Edge chưa dùng được (${gi.error}) - đang dùng giọng máy` : gi.lastOkAt ? '✅ giọng Edge tiếng Việt' : '🔊 giọng Edge: chưa đọc câu nào');
  bits.push(`🧠 nhớ ${v.remembered || 0} người xem`);
  $('mcState').textContent = bits.join(' · ');
  const u = ai.usage || {};
  const tot = (u.input || 0) + (u.output || 0);
  const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n));
  $('mcUsage').textContent = `🔢 Token AI đã dùng: ${fmt(tot)} (vào ${fmt(u.input || 0)} · ra ${fmt(u.output || 0)}, ${u.calls || 0} câu${u.calls ? `, ~${Math.round(tot / u.calls)}/câu` : ''}) · khóa tính hệ số ×2 thì bị trừ ~${fmt(tot * 2)}`;
  $('mcKey').placeholder = ai.hasKey ? 'đã có khóa (dán khóa mới để thay)' : 'dán khóa vào đây';
  fillSelect($('mcModel'), (v.models || []).map((m) => [m.id, m.name + (m.user ? ' (tự thêm)' : '')]), v.model ? v.model.id : '');
  if (idle($('mcCredit'))) $('mcCredit').value = v.model ? v.model.credit || '' : '';
  const preset = v.model && v.model.preset;
  $('mcHideRow').classList.toggle('hidden', !preset);
  $('mcHideLabel').textContent = preset || '';
  if (preset && idle($('mcHide'))) $('mcHide').checked = !!v.model.hideOn;
  fillSelect($('mcFrame'), [['nguc', 'Từ ngực trở lên'], ['nua', 'Nửa người'], ['toan', 'Cả người']], v.frame);
  for (const [id, key, unit, def] of [['mcSize', 'size', '%', 100], ['mcDx', 'dx', '', 0], ['mcDy', 'dy', '', 0]]) {
    const val = v[key] == null ? def : v[key];
    if (idle($(id))) $(id).value = val;
    $(id + 'V').textContent = $(id).value + unit;
  }
  fillVoices(v);
  renderLaughs(v);
  renderHoc(v);
  if (idle($('mcVolume'))) $('mcVolume').value = v.volume;
  for (const [id, k] of [['mcReadGame', 'readGame'], ['mcOneVoice', 'oneVoice'], ['mcOldVoice', 'oldVoice'], ['mcChatOn', 'chatOn'], ['mcCommentOn', 'commentOn'], ['mcGreetOn', 'greetOn']]) if (idle($(id))) $(id).checked = !!v[k];
  if (idle($('mcName'))) {
    $('mcName').value = v.mcName || '';
    $('mcName').placeholder = 'để trống = ' + (v.mcNameShown || 'tên nhân vật');
  }
  if (idle($('mcIdleTalk'))) $('mcIdleTalk').checked = !!v.idleTalk;
  if (idle($('mcIdleSec'))) $('mcIdleSec').value = v.idleSec;
  if (idle($('mcChatGap'))) $('mcChatGap').value = v.chatGapSec;
  if (idle($('mcChatGapPlaying'))) $('mcChatGapPlaying').value = v.chatGapPlayingSec;
  if (idle($('mcCommentGap'))) $('mcCommentGap').value = v.commentGapSec;
  if (v.personaFor !== lastPersonaFor) {
    // đổi nhân vật: hiện tính cách riêng của nhân vật mới
    lastPersonaFor = v.personaFor;
    delete $('mcPersona').dataset.dirty;
    $('mcPersona').value = v.persona || '';
  }
  $('mcPersonaWho').textContent = v.mcNameShown || 'nhân vật đang chọn';
  if (idle($('mcPersona')) && !$('mcPersona').dataset.dirty) $('mcPersona').value = v.persona || '';
  if (idle($('mcAiModel')) && !$('mcPersona').dataset.dirty) $('mcAiModel').value = v.aiModel || '';
  if (idle($('mcAiUrl')) && !$('mcPersona').dataset.dirty) $('mcAiUrl').value = v.aiUrl || '';
  $('mcFolderHint').title = v.folder || '';
}

const net = connect(render, null);
setupGiongPanel({ set, command: (c, a) => net.command(c, a), onVoices: () => cur && fillVoices(cur) });
setupCuoiPanel({ command: (c, a) => net.command(c, a) });
setupHocPanel({ command: (c, a) => net.command(c, a) });

$('mcOn').addEventListener('change', (e) => set({ on: e.target.checked }));
$('mcKeySave').addEventListener('click', () => {
  const k = $('mcKey').value.trim();
  if (!k) return;
  net.command('mcAo', { act: 'key', key: k });
  $('mcKey').value = '';
});
$('mcKeyDel').addEventListener('click', () => {
  if (confirm('Xoá khóa Gemini khỏi máy này?')) net.command('mcAo', { act: 'key', key: '' });
});
$('mcModel').addEventListener('change', (e) => set({ model: e.target.value }));
$('mcFrame').addEventListener('change', (e) => set({ frame: e.target.value }));
// cỡ + vị trí nhân vật: kéo tới đâu màn LIVE đổi tới đó
for (const [id, key, unit] of [['mcSize', 'size', '%'], ['mcDx', 'dx', ''], ['mcDy', 'dy', '']]) {
  $(id).addEventListener('input', (e) => {
    $(id + 'V').textContent = e.target.value + unit;
    set({ [key]: +e.target.value });
  });
}
$('mcPosReset').addEventListener('click', () => set({ size: 100, dx: 0, dy: 0 }));
$('mcCredit').addEventListener('change', (e) => cur && cur.model && set({ credit: { model: cur.model.id, text: e.target.value } }));
$('mcHide').addEventListener('change', (e) => cur && cur.model && set({ hideParts: { model: cur.model.id, on: e.target.checked } }));
$('mcFolder').addEventListener('click', () => net.command('mcAo', { act: 'openFolder' }));
$('mcRefresh').addEventListener('click', () => net.command('mcAo', { act: 'refreshModels' }));
$('mcVoiceMc').addEventListener('change', (e) => {
  if (e.target.value.startsWith('vn:')) fetch('/mc-ao/vieneu/status?start=1').catch(() => {}); // chọn giọng VieNeu: bật luôn chương trình giọng
  set({ voiceMc: e.target.value });
});
$('mcVoiceRef').addEventListener('change', (e) => set({ voiceRef: e.target.value }));
$('mcVolume').addEventListener('change', (e) => set({ volume: Number(e.target.value) }));
for (const [id, k] of [['mcReadGame', 'readGame'], ['mcOneVoice', 'oneVoice'], ['mcOldVoice', 'oldVoice'], ['mcChatOn', 'chatOn'], ['mcCommentOn', 'commentOn'], ['mcGreetOn', 'greetOn']])
  $(id).addEventListener('change', (e) => set({ [k]: e.target.checked }));
$('mcName').addEventListener('change', (e) => set({ mcName: e.target.value }));
$('mcIdleTalk').addEventListener('change', (e) => set({ idleTalk: e.target.checked }));
$('mcIdleSec').addEventListener('change', (e) => set({ idleSec: Number(e.target.value) }));
$('mcChatGap').addEventListener('change', (e) => set({ chatGapSec: Number(e.target.value) }));
$('mcChatGapPlaying').addEventListener('change', (e) => set({ chatGapPlayingSec: Number(e.target.value) }));
$('mcCommentGap').addEventListener('change', (e) => set({ commentGapSec: Number(e.target.value) }));
for (const id of ['mcPersona', 'mcAiModel', 'mcAiUrl']) $(id).addEventListener('input', () => ($('mcPersona').dataset.dirty = '1'));
$('mcPersonaSave').addEventListener('click', () => {
  set({ persona: $('mcPersona').value, aiModel: $('mcAiModel').value, aiUrl: $('mcAiUrl').value });
  delete $('mcPersona').dataset.dirty;
});
$('mcTest').addEventListener('click', () => {
  net.command('mcAo', { act: 'test', text: $('mcTestText').value.trim() });
  $('mcTestText').value = '';
});
$('mcUsageReset').addEventListener('click', () => net.command('mcAo', { act: 'resetUsage' }));
$('mcForget').addEventListener('click', () => {
  if (confirm('Xoá hết những gì MC ảo nhớ về người xem?')) net.command('mcAo', { act: 'forget' });
});
