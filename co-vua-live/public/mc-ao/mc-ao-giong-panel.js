/*
 * MỤC "GIỌNG MC VIENEU" trên bảng điều khiển (module riêng).
 *  - Hiện trạng thái chương trình Giọng MC VieNeu (gói riêng, chạy trên máy).
 *  - 🎤 Thu giọng của tôi / 📁 chọn file ghi âm -> đổi sang WAV -> gửi lên máy chủ để clone.
 *  - Cung cấp danh sách giọng VieNeu ("vn:<tên>") cho ô chọn giọng của MC ảo.
 * Máy chủ: src/mc-ao/vieneu.js + src/mc-ao/http.js (/mc-ao/vieneu/...).
 */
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
  else if (st.running) t = st.error ? `⚠ Giọng MC VieNeu lỗi: ${st.error}` : '⏳ Giọng MC VieNeu đang nạp (lần đầu mất khoảng 30 giây - 1 phút)...';
  else if (st.found) t = '⏸ Đã cài Giọng MC VieNeu nhưng chưa bật. Bấm "▶ Bật" (hoặc chọn giọng VieNeu là tự bật).';
  else t = '❌ Chưa cài Giọng MC VieNeu. Tải gói GiongMC-VieNeu-Windows.zip, giải nén vào thư mục Kho Game LIVE rồi bấm "▶ Bật".';
  $('mcVnState').textContent = t;
  $('mcVnRec').disabled = !!busy && !recorder;
  $('mcVnDel').classList.toggle('hidden', !has);
}

function toWav(buf) {
  const sr = buf.sampleRate;
  const n = Math.min(buf.length, sr * 30); // tối đa 30 giây
  const mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels;
  }
  // cắt khoảng lặng đầu / cuối
  let a = 0;
  let b = n;
  while (a < n && Math.abs(mono[a]) < 0.01) a++;
  while (b > a && Math.abs(mono[b - 1]) < 0.01) b--;
  a = Math.max(0, a - Math.round(sr * 0.15));
  b = Math.min(n, b + Math.round(sr * 0.25));
  const pcm = mono.subarray(a, b);
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o, s) => [...s].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + pcm.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, sr, true);
  out.setUint32(28, sr * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return { blob: new Blob([out.buffer], { type: 'audio/wav' }), sec: pcm.length / sr };
}

async function sendClone(arrayBuf, opts) {
  busy = '⏳ Đang đọc đoạn ghi âm...';
  show();
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const audio = await ctx.decodeAudioData(arrayBuf.slice(0));
    ctx.close();
    const { blob, sec } = toWav(audio);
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
let recTimer = null;

async function toggleRecord(opts) {
  if (recorder) {
    recorder.stop();
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  } catch (e) {
    $('mcVnMsg').textContent = '⚠ Không mở được micro (' + ((e && e.message) || e) + '). Có thể dùng nút "📁 Chọn file ghi âm".';
    return;
  }
  refresh(true); // bật sẵn chương trình giọng trong lúc thu
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
  recorder.onstop = async () => {
    clearInterval(recTimer);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    $('mcVnRec').textContent = '🎤 Thu giọng của tôi';
    $('mcVnSample').classList.add('hidden');
    const buf = await new Blob(chunks).arrayBuffer();
    sendClone(buf, opts);
  };
  recorder.start();
  $('mcVnSample').classList.remove('hidden');
  $('mcVnMsg').textContent = '';
  let left = REC_SEC;
  const tick = () => {
    $('mcVnRec').textContent = `⏹ Dừng (${left}s)`;
    if (left-- <= 0 && recorder) recorder.stop();
  };
  tick();
  recTimer = setInterval(tick, 1000);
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
