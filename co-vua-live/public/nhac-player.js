/*
 * TRANG PHÁT NHẠC ORDER (nhac.html) - module riêng của Order nhạc.
 * Mở 1 lần trong app nghe nhạc (TBrowser...) rồi cứ để đó: game tự nạp bài, hết bài tự chuyển,
 * và báo giây đang phát về game để lời bài hát trên màn LIVE chạy khớp tiếng hát.
 * Video bị chặn phát ngoài YouTube thì tự thử video dự phòng.
 */
import { connect } from './net.js';

const $ = (id) => document.getElementById(id);
let yt = null; // YouTube player
let ytReady = false;
let curId = null; // bài order đang phát (id trong hàng chờ)
let cands = []; // các video thử lần lượt
let ci = 0;
let lastState = null;
let unlocked = false;

const net = connect(
  (s) => {
    lastState = s;
    apply(s);
  },
  (ok) => {
    $('st').textContent = ok ? '🟢 Đã nối game' : '🔴 Mất kết nối game, đang nối lại…';
    if (ok) net.command('nhac', { act: 'player' });
  }
);
setInterval(() => net.command('nhac', { act: 'player' }), 3000); // báo game: trang phát nhạc đang mở

// ---------- YouTube ----------
window.onYouTubeIframeAPIReady = () => {
  yt = new YT.Player('yt', {
    width: '100%',
    height: '100%',
    playerVars: { autoplay: 1, rel: 0, playsinline: 1, origin: location.origin },
    events: {
      onReady: () => {
        ytReady = true;
        curId = null; // bài có thể đã tới trước khi trình phát sẵn sàng -> nạp lại
        if (lastState) apply(lastState);
      },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.PLAYING) {
          unlocked = true;
          $('tap').classList.add('hidden');
        }
        if (e.data === YT.PlayerState.ENDED && curId != null) net.command('nhac', { act: 'ended', id: curId });
      },
      onError: () => tryNext(), // video không cho phát ngoài YouTube / đã bị xóa -> thử video khác
    },
  });
};
// trình phát YouTube không tải được (thường do trình duyệt chặn quảng cáo / chặn theo dõi)
setTimeout(() => {
  if (!ytReady) {
    $('msg').classList.remove('hidden');
    $('msg').innerHTML = '⚠ Không tải được trình phát YouTube.<br><small>Tắt <b>chặn quảng cáo / chặn theo dõi</b> của trình duyệt cho trang <b>localhost</b> (biểu tượng khiên trên thanh địa chỉ), rồi bấm tải lại trang (F5).</small>';
  }
}, 10000);
const tag = document.createElement('script');
tag.src = 'https://www.youtube.com/iframe_api';
document.head.appendChild(tag);

function msg(html) {
  $('msg').innerHTML = html;
  $('msg').classList.toggle('hidden', !html);
}

function load() {
  if (!ytReady || !cands[ci]) return;
  msg('');
  yt.loadVideoById(cands[ci]);
  // trình duyệt chặn tự phát có tiếng: hiện nút bấm 1 lần
  setTimeout(() => {
    if (yt && yt.getPlayerState && yt.getPlayerState() !== YT.PlayerState.PLAYING && !unlocked) $('tap').classList.remove('hidden');
  }, 3500);
}

function tryNext() {
  ci += 1;
  if (ci < cands.length) return load();
  // hết video để thử: bỏ qua bài này
  if (curId != null) net.command('nhac', { act: 'ended', id: curId });
}

// âm lượng: MC / giọng đọc đang nói thì nhỏ lại (vặn từ từ cho êm), nói xong to lại
let vol = 100;
let volTarget = 100;
setInterval(() => {
  if (!ytReady || !yt.setVolume || Math.abs(vol - volTarget) < 1) return;
  vol += Math.sign(volTarget - vol) * Math.min(Math.abs(volTarget - vol), volTarget < vol ? 12 : 5); // nhỏ xuống nhanh, to lên chậm
  yt.setVolume(Math.round(vol));
}, 60);

function apply(s) {
  const n = s.nhac;
  if (n) volTarget = n.duck ? Number(n.duckVol ?? 25) : 100;
  const p = n && n.on ? n.playing : null;
  const q = (n && n.queue) || [];
  $('next').textContent = q.length ? `⏭ Tiếp: ${q[0].song} · ${q[0].name}${q.length > 1 ? `  (+${q.length - 1} bài)` : ''}` : 'Hàng chờ trống';
  if (!p) {
    if (curId != null && ytReady) yt.stopVideo();
    curId = null;
    $('song').textContent = '🎵 Trang phát nhạc order';
    $('who').textContent = '';
    msg('Chưa có bài nào.<br><small>Người xem bình luận <b>ms: tên bài + ca sĩ</b> để order. Cứ để trang này mở trong lúc LIVE.</small>');
    return;
  }
  $('song').textContent = '🎵 ' + p.song;
  $('who').textContent = 'theo yêu cầu của ' + p.name;
  if (!p.video) {
    if (curId != null && ytReady) yt.stopVideo();
    curId = null;
    msg(p.prepared ? '⚠ Không tìm được video cho bài này (đã mở trang tìm kiếm trong app).<br><small>Bấm "Bài tiếp" trong bảng điều khiển để bỏ qua.</small>' : '🔎 Đang tìm bài trên YouTube…');
    return;
  }
  if (p.id !== curId) {
    curId = p.id;
    cands = [p.video.id, ...(p.video.alts || [])];
    ci = 0;
    load();
  }
}

// báo giây đang phát để lời chạy khớp
setInterval(() => {
  if (!ytReady || curId == null || !yt.getPlayerState) return;
  if (yt.getPlayerState() === YT.PlayerState.PLAYING) net.command('nhac', { act: 'pos', id: curId, t: Math.round(yt.getCurrentTime() * 10) / 10 });
}, 1000);

$('tap').onclick = () => {
  unlocked = true;
  $('tap').classList.add('hidden');
  if (yt && ytReady) yt.playVideo();
};
