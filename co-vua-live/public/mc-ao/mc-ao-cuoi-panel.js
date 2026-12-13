/*
 * MỤC "TIẾNG CƯỜI THẬT" trên bảng điều khiển (module riêng; máy chủ: src/mc-ao/cuoi.js).
 *  - 😂 Thu tiếng cười (micro, tối đa 6 giây) / 📁 Thêm file tiếng cười / 📂 mở thư mục data/tieng-cuoi
 *  - Danh sách tiếng cười: ▶ nghe thử, ✕ xoá
 */
import { decodeToWav, recordMic } from './thu-am.js';

const $ = (id) => document.getElementById(id);
const REC_SEC = 6;
let recorder = null;
let lastKey = '';
const player = new Audio();

function play(name) {
  player.src = '/mc-ao/cuoi/f/' + encodeURIComponent(name);
  player.play().catch(() => {});
}

async function upload(arrayBuf) {
  const { blob, sec } = await decodeToWav(arrayBuf, { maxSec: 8, normalize: true });
  if (sec < 0.4) throw new Error('không nghe thấy tiếng cười (đoạn thu gần như im lặng)');
  const r = await fetch('/mc-ao/cuoi/add', { method: 'POST', body: blob, headers: { 'Content-Type': 'audio/wav' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(j.error || 'lỗi ' + r.status);
  return j.name;
}

/** Gọi mỗi lần có trạng thái mới (mc-ao-panel.js). */
export function renderLaughs(v) {
  const list = v.laughOwn || [];
  const KIND = { nu: 'tiếng cười nữ người thật có sẵn, chọn hợp giọng MC' };
  $('mcCuoiState').textContent = list.length
    ? `😂 Đang dùng ${list.length} tiếng cười bạn tự thêm - câu có "haha / hì hì / hehe" MC cười bằng các tiếng này.`
    : KIND[v.laughKind]
      ? `😂 Đang dùng ${KIND[v.laughKind]} (${(v.laughs || []).length} kiểu cười) - tự thêm tiếng cười thì game dùng tiếng của bạn.`
      : '😂 Không phát tiếng cười: MC bỏ chữ "haha / hì hì" khi đọc' + (String(v.voiceMc).startsWith('vn:') ? ', giọng VieNeu tự cười bằng chính giọng đó.' : ' và chỉ cười bằng nét mặt.');
  if (document.activeElement !== $('mcLaughDefault')) $('mcLaughDefault').value = v.laughDefault || 'tu-dong';
  const key = list.join('|');
  if (key === lastKey) return;
  lastKey = key;
  $('mcCuoiList').replaceChildren(
    ...list.map((name) => {
      const chip = document.createElement('span');
      chip.className = 'cuoi-chip';
      const p = Object.assign(document.createElement('button'), { type: 'button', textContent: '▶ ' + name.replace(/\.\w+$/, '') });
      p.addEventListener('click', () => play(name));
      const x = Object.assign(document.createElement('button'), { type: 'button', textContent: '✕', title: 'Xoá' });
      x.addEventListener('click', async () => {
        if (!confirm(`Xoá tiếng cười "${name}"?`)) return;
        await fetch('/mc-ao/cuoi/remove?name=' + encodeURIComponent(name), { method: 'POST' }).catch(() => {});
      });
      chip.append(p, x);
      return chip;
    })
  );
}

export function setupCuoiPanel({ command }) {
  const msg = (t) => ($('mcCuoiMsg').textContent = t);
  $('mcCuoiRec').addEventListener('click', async () => {
    if (recorder) {
      recorder.stop();
      return;
    }
    try {
      recorder = await recordMic(REC_SEC, (left) => ($('mcCuoiRec').textContent = `⏹ Dừng (${left}s)`));
    } catch (e) {
      msg('⚠ Không mở được micro (' + ((e && e.message) || e) + '). Có thể dùng nút "📁 Thêm file tiếng cười".');
      return;
    }
    msg('🎙 Cười thật tự nhiên 1 tràng (2-4 giây) rồi bấm Dừng. Thu vài kiểu khác nhau: cười khúc khích, cười to, cười trêu...');
    const buf = await recorder.done;
    recorder = null;
    $('mcCuoiRec').textContent = '😂 Thu tiếng cười';
    try {
      const name = await upload(buf);
      msg('✅ Đã thêm ' + name + '. Bấm ▶ để nghe lại; chưa ưng thì ✕ xoá rồi thu lại.');
      play(name);
    } catch (e) {
      msg('⚠ Chưa thêm được: ' + ((e && e.message) || e));
    }
  });
  $('mcCuoiFile').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    let ok = 0;
    for (const f of files.slice(0, 10)) {
      try {
        if (f.size > 20 * 1024 * 1024) throw new Error('file quá lớn');
        await upload(await f.arrayBuffer());
        ok++;
      } catch (err) {
        msg(`⚠ ${f.name}: ${(err && err.message) || err}`);
      }
    }
    if (ok) msg(`✅ Đã thêm ${ok} tiếng cười.`);
  });
  $('mcLaughDefault').addEventListener('change', (e) => command('mcAo', { act: 'set', patch: { laughDefault: e.target.value } }));
  $('mcCuoiFolder').addEventListener('click', () => command('mcAo', { act: 'openLaughFolder' }));
  $('mcCuoiTest').addEventListener('click', () => command('mcAo', { act: 'test', text: 'Haha, trời ơi nước đi này làm mình cười muốn xỉu luôn á!' }));
}
