/*
 * MỤC "ORDER NHẠC" trên bảng điều khiển (module riêng; máy chủ: src/order-nhac, màn hình LIVE: order-nhac.js).
 */
import { connect } from './net.js';

const $ = (id) => document.getElementById(id);
const idle = (el) => document.activeElement !== el;
const cmd = (act, extra = {}) => net.command('nhac', { act, ...extra });
const set = (patch) => cmd('set', { patch });
let cur = null;
let lyricFor = null;

function msg(t, bad) {
  $('nhMsg').textContent = t || '';
  $('nhMsg').style.color = bad ? '#ff8a80' : '';
}

function mins(at) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function render(s) {
  const n = s && s.nhac;
  if (!n) return;
  cur = n;
  for (const [id, k] of [['nhGoiY', 'autoGoiY'], ['nhNhe', 'nheOnly'], ['nhVi', 'viOnly'], ['nhLoc', 'locOn'], ['nhAutoVideo', 'autoVideo'], ['nhAutoLyric', 'autoLyric'], ['nhAutoLen', 'autoLen'], ['nhLyricOn', 'lyricOn'], ['nhOn', 'on'], ['nhAuto', 'auto'], ['nhRead', 'readOut'], ['nhHush', 'hushBgm'], ['nhShow', 'showLive']]) if (idle($(id))) $(id).checked = !!n[k];
  for (const [id, k] of [['nhDuckVol', 'duckVol'], ['nhLyricDelay', 'lyricDelay'], ['nhLyricSec', 'lyricSec'], ['nhPer', 'perUser'], ['nhMax', 'max'], ['nhAutoNext', 'autoNext']]) if (idle($(id))) $(id).value = n[k];
  if (idle($('nhUrl'))) $('nhUrl').value = n.urlTpl || '';
  if (idle($('nhAppName')) && !$('nhAppName').value) $('nhAppName').value = n.appName || 'tbrowser';
  $('nhAppNow').innerHTML = n.appPath ? 'Đang dùng: <b></b>' : 'Đang dùng: <b>trình duyệt mặc định</b> (chưa chọn app)';
  if (n.appPath) $('nhAppNow').querySelector('b').textContent = n.appPath;

  $('nhNow').textContent = n.playing
    ? `▶ Đang phát: ${n.playing.song} (${n.playing.name}) · ${mins(n.playing.startedAt)}`
    : n.on
      ? 'Chưa phát bài nào.'
      : 'Đang TẮT nhận order.';
  // ô lời: đổi bài thì nạp lời đã lưu của bài đó
  const lk = n.playing ? n.playing.id + '|' + n.playing.lyricAt : '';
  if (lk !== lyricFor && idle($('nhLyric'))) {
    lyricFor = lk;
    $('nhLyric').value = n.playing ? n.playing.lyrics || '' : '';
  }
  $('nhLyric').disabled = !n.playing;
  const p = n.playing;
  $('nhLyricInfo').textContent = !p
    ? ''
    : (p.video ? '🎬 Video: ' + p.video.title + (p.video.sec ? ' (' + Math.floor(p.video.sec / 60) + ':' + String(p.video.sec % 60).padStart(2, '0') + ')' : '') + ' · ' : '') +
      (p.finding ? '🔎 Đang tìm lời…' : p.lyricSrc === 'tay' ? '📝 Lời bạn dán' : p.synced ? '📝 Lời tự tìm, chạy theo giây' + (p.lyricName ? ' · ' + p.lyricName : '') : p.lyricSrc === 'tu-dong' ? '📝 Lời tự tìm (không có mốc giây, chạy ước lượng)' + (p.lyricNote ? ' · ' + p.lyricNote : '') : '📝 Không tìm thấy lời đúng bài này')
      + (p.theLoai ? ' · 🎼 Thể loại (AI): ' + p.theLoai : '')
      + (n.loiAI ? ' · ⚠️ AI hỏi thể loại đang lỗi (' + n.loiAI + '): đang đoán theo tên rapper + tốc độ lời' : '')
      + (p.khopTT ? ' · ' + p.khopTT : n.khopLoi && n.khopTT && n.khopTT !== 'Sẵn sàng' ? ' · 🎧 ' + n.khopTT : '');
  $('nhLyric').placeholder = n.playing ? 'Dán lời bài "' + n.playing.song + '" vào đây...' : 'Chưa có bài đang phát';
  if (idle($('nhPlayerMode'))) $('nhPlayerMode').value = n.playerMode || 'trang';
  $('nhPlayerSt').textContent = n.playerMode === 'app' ? 'Đang mở từng video trong app' : n.playerOn ? '🟢 Trang phát nhạc đang mở' : '⚪ Trang phát nhạc chưa mở (có bài là game tự mở)';
  if (idle($('nhChan'))) $('nhChan').value = n.chan || '';
  const rj = n.rejected || [];
  $('nhRejected').textContent = rj.length ? '🚫 Bài bị lọc gần đây: ' + rj.map((r) => `${r.song} (${r.name}: ${r.why})`).join(' · ') : '';
  // quà order nhạc
  if (idle($('nhGiftMode'))) $('nhGiftMode').value = n.giftMode || 'uu-tien';
  if (idle($('nhGiftName'))) $('nhGiftName').value = n.giftName || '';
  $('nhGiftIdNow').textContent = n.giftId ? '✅ Đã chọn chính xác quà (mã ' + n.giftId + ')' : 'Đang nhận quà theo tên';
  const gk = JSON.stringify(n.recentGifts || []) + n.giftId;
  const gl = $('nhGiftRecent');
  if (gl.dataset.k !== gk) {
    gl.dataset.k = gk;
    const rg = n.recentGifts || [];
    if (!rg.length) gl.innerHTML = '<li class="empty">Chưa nhận quà nào. Nhờ ai đó tặng thử quà đã ghim (hoặc tự tặng bằng nick phụ).</li>';
    else
      gl.replaceChildren(
        ...rg.map((g) => {
          const li = document.createElement('li');
          const b = document.createElement('b');
          b.textContent = g.name;
          const nm = document.createElement('span');
          nm.className = 'nm';
          nm.textContent = ' · ' + g.user + (g.id ? ' · mã ' + g.id : '');
          li.append(b, nm);
          const pick = document.createElement('button');
          const chosen = (n.giftId && g.id === n.giftId) || (!n.giftId && g.name.toLowerCase() === (n.giftName || '').toLowerCase());
          pick.textContent = chosen ? '✅ Đang dùng' : 'Chọn';
          pick.disabled = chosen;
          pick.onclick = () => set({ giftName: g.name, giftId: g.id || '' });
          li.append(pick);
          return li;
        })
      );
  }
  const key = JSON.stringify(n.queue.map((q) => [q.id, q.gifts]));
  const ol = $('nhQueue');
  if (ol.dataset.k === key) return;
  ol.dataset.k = key;
  if (!n.queue.length) {
    ol.innerHTML = '<li class="empty">Hàng chờ trống</li>';
    return;
  }
  ol.replaceChildren(
    ...n.queue.map((q, i) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = (q.gifts ? `⭐${q.gifts} ` : '') + q.song; // chỉ bạn thấy trong bảng điều khiển
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = ' · ' + q.name;
      li.append(b, nm);
      if (i > 0) {
        const up = document.createElement('button');
        up.textContent = '⬆ Lên đầu';
        up.onclick = () => cmd('up', { id: q.id });
        li.append(up);
      }
      const rm = document.createElement('button');
      rm.textContent = '✖';
      rm.title = 'Bỏ bài này';
      rm.onclick = () => cmd('remove', { id: q.id });
      li.append(rm);
      return li;
    })
  );
}

const net = connect(render);

$('nhOn').onchange = (e) => set({ on: e.target.checked });
$('nhAuto').onchange = (e) => set({ auto: e.target.checked });
$('nhRead').onchange = (e) => set({ readOut: e.target.checked });
$('nhHush').onchange = (e) => set({ hushBgm: e.target.checked });
$('nhShow').onchange = (e) => set({ showLive: e.target.checked });
$('nhPer').onchange = (e) => set({ perUser: e.target.value });
$('nhMax').onchange = (e) => set({ max: e.target.value });
$('nhAutoNext').onchange = (e) => set({ autoNext: e.target.value });
$('nhNext').onclick = () => cmd('next');
$('nhOpen').onclick = () => cmd('open');
$('nhStop').onclick = () => cmd('stop');
$('nhClear').onclick = () => {
  if (cur && cur.queue.length && confirm('Xóa hết ' + cur.queue.length + ' bài đang chờ?')) cmd('clear');
};
$('nhChanSave').onclick = () => set({ chan: $('nhChan').value });
$('nhGoiY').onchange = (e) => set({ autoGoiY: e.target.checked });
$('nhNhe').onchange = (e) => set({ nheOnly: e.target.checked });
$('nhVi').onchange = (e) => set({ viOnly: e.target.checked });
$('nhLoc').onchange = (e) => set({ locOn: e.target.checked });
$('nhDuckVol').onchange = (e) => set({ duckVol: e.target.value });
$('nhPlayerMode').onchange = (e) => set({ playerMode: e.target.value });
$('nhPlayerOpen').onclick = async () => {
  const r = await post('/order-nhac/trang');
  msg(r.ok ? '✅ ' + r.msg : r.msg, !r.ok);
};
$('nhGiftMode').onchange = (e) => set({ giftMode: e.target.value });
$('nhGiftNameSave').onclick = () => set({ giftName: $('nhGiftName').value, giftId: '' });
$('nhAutoVideo').onchange = (e) => set({ autoVideo: e.target.checked });
$('nhAutoLyric').onchange = (e) => set({ autoLyric: e.target.checked });
$('nhAutoLen').onchange = (e) => set({ autoLen: e.target.checked });
$('nhLyricDelay').onchange = (e) => set({ lyricDelay: e.target.value });
$('nhLyricSlow').onclick = () => cmd('lyricShift', { ms: 1000 });
$('nhLyricFast').onclick = () => cmd('lyricShift', { ms: -1000 });
$('nhLyricRestart').onclick = () => cmd('lyricRestart');
$('nhLyricOn').onchange = (e) => set({ lyricOn: e.target.checked });
$('nhLyricSec').onchange = (e) => set({ lyricSec: e.target.value });
$('nhLyricSave').onclick = () => cmd('lyrics', { text: $('nhLyric').value });
$('nhLyricClear').onclick = () => {
  $('nhLyric').value = '';
  cmd('lyrics', { text: '' });
};
$('nhUrlSave').onclick = () => set({ urlTpl: $('nhUrl').value });
$('nhUrlYt').onclick = () => set({ urlTpl: 'https://www.youtube.com/results?search_query={q}' });
$('nhUrlYtm').onclick = () => set({ urlTpl: 'https://music.youtube.com/search?q={q}' });

async function post(path) {
  try {
    return await (await fetch(path, { method: 'POST', cache: 'no-store' })).json();
  } catch (e) {
    return { ok: false, msg: 'Lỗi kết nối, thử lại' };
  }
}

$('nhFind').onclick = async () => {
  const name = $('nhAppName').value.trim() || 'tbrowser';
  msg('Đang tìm "' + name + '" trên máy (vài giây)...');
  const r = await post('/order-nhac/tim?name=' + encodeURIComponent(name));
  if (r.ok) msg('✅ Đã tìm thấy và chọn: ' + r.path);
  else msg(r.msg || 'Không tìm thấy', true);
};
$('nhAppSave').onclick = async () => {
  const r = await post('/order-nhac/app?path=' + encodeURIComponent($('nhAppPath').value.trim()));
  if (r.ok) {
    msg('✅ Đã lưu app mở nhạc');
    $('nhAppPath').value = '';
  } else msg(r.msg || 'Không lưu được', true);
};
$('nhAppDefault').onclick = async () => {
  const r = await post('/order-nhac/app?path=');
  msg(r.ok ? '✅ Sẽ mở bằng trình duyệt mặc định' : r.msg, !r.ok);
};
$('nhTest').onclick = async () => {
  const r = await post('/order-nhac/thu');
  msg(r.ok ? '✅ ' + r.msg + ' (bài thử: Lạc Trôi)' : r.msg, !r.ok);
};
