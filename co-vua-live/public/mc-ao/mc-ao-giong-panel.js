/*
 * MỤC "GIỌNG MC VIENEU" trên bảng điều khiển (module riêng).
 *  - Hiện trạng thái chương trình Giọng MC VieNeu (gói riêng, chạy trên máy).
 *  - 🎤 Thu giọng của tôi / 📁 chọn file ghi âm -> đổi sang WAV -> gửi lên máy chủ để clone.
 *  - Cung cấp danh sách giọng VieNeu ("vn:<tên>") cho ô chọn giọng của MC ảo.
 * Máy chủ: src/mc-ao/vieneu.js + src/mc-ao/http.js (/mc-ao/vieneu/...).
 */
import { decodeToWav, recordMic } from './thu-am.js';

const $ = (id) => document.getElementById(id);
export const MY_VOICE = 'Giọng của tôi';
const REC_SEC = 12;

let st = { found: false, running: false, ready: false, voices: [] };
let busy = '';
let onChange = () => {};

/** Danh sách giọng VieNeu cho ô chọn: [["vn:<id>", "nhãn"], ...] */
export function vnEntries(current) {
  const out = [];
  for (const v of st.voices || []) out.push(['vn:' + v.id, (v.cloned ? '⭐ ' : 'VieNeu · ') + v.name + (v.cloned ? ' (giọng thật, VieNeu)' : '')]);
  for (const cur of current || []) {
    if (typeof cur === 'string' && cur.startsWith('vn:') && !out.some(([k]) => k === cur)) out.unshift([cur, cur.slice(3) + ' (VieNeu - chờ chương trình giọng)']);
  }
  return out;
}

async function refresh(start = false) {
  try {
    const r = await fetch('/mc-ao/vieneu/status' + (start ? '?start=1' : ''), { cache: 'no-store' });
    const j = await r.json();
    const before = JSON.stringify(st.voices);
    st = j;
    if (JSON.stringify(st.voices) !== before) onChange();
  } catch (e) {
    /* máy chủ game chưa sẵn sàng */
  }
  show();
}

function show() {
  const has = (st.voices || []).some((v) => v.cloned);
  let t;
  if (busy) t = busy;
  else if (st.ready) t = `✅ Giọng MC VieNeu đang chạy · ${(st.voices || []).length} giọng` + (has ? ' · đã có giọng của bạn ⭐' : ' · chưa thu giọng của bạn');
  else if (st.running) t = st.error ? `⚠ Giọng MC VieNeu lỗi: ${st.error}. Cách sửa: tắt cửa sổ đen Giọng MC, mở Task Manager (Ctrl+Shift+Esc) > Chi tiết > tắt hết python.exe, rồi bấm "▶ Bật" (hoặc mở MO-GIONG-MC.bat).` : '⏳ Giọng MC VieNeu đang nạp (lần đầu mất khoảng 30 giây - 1 phút)...';
  else if (st.found) t = '⏸ Đã cài Giọng MC VieNeu nhưng chưa bật. Bấm "▶ Bật" (hoặc chọn giọng VieNeu là tự bật).';
  else t = '❌ Chưa cài Giọng MC VieNeu. Tải gói GiongMC-VieNeu-Windows.zip, giải nén vào thư mục Kho Game LIVE rồi bấm "▶ Bật".';
  $('mcVnState').textContent = t;
  $('mcVnRec').disabled = !!busy && !recorder;
  $('mcVnDel').classList.toggle('hidden', !has);
}

async function sendClone(arrayBuf, opts) {
  busy = '⏳ Đang đọc đoạn ghi âm...';
  show();
  try {
    const { blob, sec } = await decodeToWav(arrayBuf);
    if (sec < 3) throw new Error(`đoạn ghi âm chỉ có ${sec.toFixed(1)} giây tiếng nói - cần ít nhất 3 giây (tốt nhất 8-15 giây)`);
    busy = '⏳ Đang bật Giọng MC VieNeu...';
    show();
    for (let i = 0; i < 60 && !st.ready; i++) {
      await refresh(true);
      if (!st.found && !st.running) throw new Error('chưa cài Giọng MC VieNeu (xem hướng dẫn mục 27)');
      if (!st.ready) await new Promise((r) => setTimeout(r, 3000));
    }
    if (!st.ready) throw new Error('Giọng MC VieNeu chưa sẵn sàng, thử lại sau 1 phút');
    busy = `⏳ Đang tạo giọng từ ${sec.toFixed(0)} giây ghi âm...`;
    show();
    const r = await fetch('/mc-ao/vieneu/clone?name=' + encodeURIComponent(MY_VOICE), { method: 'POST', body: blob, headers: { 'Content-Type': 'audio/wav' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || 'lỗi ' + r.status);
    busy = '';
    await refresh();
    opts.set({ voiceMc: 'vn:' + MY_VOICE });
    opts.command('mcAo', { act: 'test', text: 'Chào cả nhà, đây là giọng mới của mình nè. Nghe có giống không mọi người?' });
    $('mcVnMsg').textContent = '✅ Xong! MC ảo đã chuyển sang "Giọng của tôi". Nếu nghe chưa giống, thu lại ở chỗ yên tĩnh, nói tự nhiên như lúc LIVE.';
  } catch (e) {
    busy = '';
    $('mcVnMsg').textContent = '⚠ Chưa tạo được giọng: ' + ((e && e.message) || e);
  }
  show();
}

let recorder = null;

async function toggleRecord(opts) {
  if (recorder) {
    recorder.stop();
    return;
  }
  try {
    recorder = await recordMic(REC_SEC, (left) => ($('mcVnRec').textContent = `⏹ Dừng (${left}s)`));
  } catch (e) {
    $('mcVnMsg').textContent = '⚠ Không mở được micro (' + ((e && e.message) || e) + '). Có thể dùng nút "📁 Chọn file ghi âm".';
    return;
  }
  refresh(true); // bật sẵn chương trình giọng trong lúc thu
  $('mcVnSample').classList.remove('hidden');
  $('mcVnMsg').textContent = '';
  const buf = await recorder.done;
  recorder = null;
  $('mcVnRec').textContent = '🎤 Thu giọng của tôi';
  $('mcVnSample').classList.add('hidden');
  sendClone(buf, opts);
}

export function setupGiongPanel(opts) {
  onChange = opts.onVoices || onChange;
  $('mcVnRec').addEventListener('click', () => toggleRecord(opts));
  $('mcVnStart').addEventListener('click', () => {
    busy = '';
    refresh(true);
  });
  $('mcVnFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 40 * 1024 * 1024) {
      $('mcVnMsg').textContent = '⚠ File quá lớn - chọn đoạn ghi âm ngắn 8-30 giây.';
      return;
    }
    $('mcVnMsg').textContent = '';
    refresh(true);
    sendClone(await f.arrayBuffer(), opts);
  });
  $('mcVnDel').addEventListener('click', async () => {
    if (!confirm('Xoá "Giọng của tôi"? MC ảo sẽ quay về giọng Edge HoaiMy.')) return;
    try {
      await fetch('/mc-ao/vieneu/remove?name=' + encodeURIComponent(MY_VOICE), { method: 'POST' });
    } catch (e) {
      /* bỏ qua */
    }
    opts.set({ voiceMc: 'vi-VN-HoaiMyNeural' });
    refresh();
  });
  refresh();
  setInterval(() => refresh(), 5000);
}
