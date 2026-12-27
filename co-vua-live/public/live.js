/*
 * TRANG LIVE (sạch): ghép bàn cờ 2D + cảnh 3D + người chơi + giọng đọc.
 * Dữ liệu từ server -> director.js (đồng bộ cử động nhân vật) -> vẽ ra màn hình.
 */
import { guardLayout } from './layout-guard.js'; // chống lệch khung (phóng to lỡ tay, cuộn lệch)
import { connect } from './net.js';
import { Scene3D, NullScene } from './scene3d.js';
import { Director } from './director.js';
import { BoardView, setEdgeLabels } from './board.js';
import { BoardAnim } from './board-anim.js';
import { Tutorial } from './tutorial.js';
import { farmOn, farmBody, renderFarm } from './farm.js'; // chế độ cày điểm (chép từ Caro)
import { CoinFx } from './coin.js'; // đồng xu 3D (chép từ Caro)
import { setPieceSet } from './pieceset.js'; // chọn bộ quân cờ
import { renderTour, tourBadge } from './tournament.js'; // sơ đồ nhánh giải đấu
import { Voice } from './voice.js';
import { setupMcAo } from './mc-ao/mc-ao-live.js'; // MC ảo: nhân vật Live2D góc dưới phải (thư mục mc-ao/)
import { Sfx } from './sfx.js';
import { Music } from './music.js';
import { Fx } from './fx.js';
import { Celebrate } from './celebrate.js';
import { setFrame, renderRankBoard } from './rank.js';
import { renderGameClock } from './dong-ho-van.js'; // đồng hồ tổng của ván (giữa 2 thẻ người chơi)
import { renderNhac, nhacPlaying, nhacDuck } from './order-nhac.js'; // bảng order nhạc (cột phải)
import { renderLyrics } from './loi-bai-hat.js'; // ô lời bài hát trên cùng (thay chữ CỜ VUA LIVE)
import { renderGiftBoards } from './gift-boards.js'; // bảng top tặng quà + quà ván này
import { setCardRecord, setCardFair, setCardElo, capturedLine } from './records.js'; // chuỗi thắng + Elo, dòng 🛡 chống gian lận
import { Announcer } from './announce.js';
import { RankUp } from './rankup.js';
import { avatarSrc } from './avatar.js';
import { themeForGame, classicTheme, applyTheme } from './theme.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let layoutPref = params.get('layout') || 'auto';
if (params.get('bg') === 'none') document.body.classList.add('nobg');
const forceMuted = params.has('mute');

const stage = $('stage');
const boardView = new BoardView($('board'), 8);
let xepGame = null; // ván đã chạy hiệu ứng xếp quân
let tutSeq = 0;
// đoạn hướng dẫn cách đi quân mỗi ván (tutorial.js) - MC ảo bật thì nhân vật đọc
const tutorial = new Tutorial($('sceneWrap'), (text) => {
  if (!(mcAo && mcAo.routeCue({ id: 'tut' + ++tutSeq, role: 'mc', text, prio: 2, re: { key: 'howTo' } }))) voice.push({ role: 'mc', text, prio: 2 });
});
const boardAnim = new BoardAnim($('boardBox')); // thu / mở bàn cờ khi hết ván và bắt đầu ván (board-anim.js, chép từ Caro)
let scene;
try {
  scene = new Scene3D($('three'), 8);
} catch (e) {
  console.warn('Không bật được 3D:', e);
  scene = new NullScene();
  const note = document.createElement('div');
  note.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#9fb0d6;text-align:center;padding:1rem';
  note.textContent = 'Máy/trình duyệt này không bật được hình 3D (WebGL).';
  $('sceneWrap').appendChild(note);
}
const director = new Director(scene);
const voice = new Voice({
  onCaption(item) {
    const el = $('caption');
    if (!item) {
      el.classList.add('hidden');
      return;
    }
    if (item.noCaption) {
      el.classList.add('hidden');
      return;
    }
    el.className = item.role;
    el.querySelector('b').textContent = item.role === 'ref' ? '⚖ Trọng tài:' : '🎙 Điều phối:';
    el.querySelector('span').textContent = item.text;
  },
});
voice.forceMute = forceMuted;
const mcAo = setupMcAo({ sceneWrap: $('sceneWrap'), voice });
mcAo.setMuted(forceMuted);
const sfx = new Sfx();
const coinFx = new CoinFx(document.getElementById('coinScene'), sfx);
sfx.forceMute = forceMuted;
const music = new Music();
music.forceMute = forceMuted;
const fx = new Fx($('fx'), $('banner'), $('promo'));
fx.resize();
window.addEventListener('resize', () => fx.resize());

// âm thanh + hiệu ứng khi quân cờ chạm bàn
director.onPlaced = (mv, shown) => {
  sfx.place(mv.m);
  if (mv.mate) {
    sfx.four();
    fx.showBanner('♚ CHIẾU HẾT!', 'open');
  } else if (mv.check) {
    sfx.four();
    fx.showBanner('⚠ CHIẾU!', '');
  } else if (mv.cap) {
    fx.showBanner('♟ ĂN QUÂN!', '');
  }
};

window.__caro = { scene, director, fx, sfx, music, boardView }; // dùng khi kiểm tra tự động
window.__st = () => state;
const spoken = new Set();
let state = null;
let offset = 0;

// ---------------------------------------------------------------- bố cục
function applyLayout() {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const lay = layoutPref === 'portrait' || layoutPref === 'landscape' ? layoutPref : W / H > 1.2 ? 'landscape' : 'portrait';
  const ratio = lay === 'portrait' ? 9 / 16 : 16 / 9;
  let sw;
  let sh;
  if (W / H > ratio) {
    sh = H;
    sw = H * ratio;
  } else {
    sw = W;
    sh = W / ratio;
  }
  stage.dataset.layout = lay;
  stage.style.width = sw + 'px';
  stage.style.height = sh + 'px';
  document.documentElement.style.fontSize = (lay === 'portrait' ? sh / 71.1 : sh / 40) + 'px';
  requestAnimationFrame(() => {
    boardView.resize($('boardBox').clientWidth);
    scene.resize($('sceneWrap').clientWidth, $('sceneWrap').clientHeight);
  });
}
window.addEventListener('resize', applyLayout);
applyLayout();
guardLayout(applyLayout);

// ---------------------------------------------------------------- tự làm mới sau cập nhật
// Có bản giao diện mới (s.rev đổi): đợi lúc không có ván đang đánh (sảnh chờ / vừa hết ván) rồi mới tải lại trang,
// nhiều nhất 3 phút thì tải luôn. Ván cờ nằm ở máy chủ nên tải lại trang không làm mất ván.
let liveRev = null;
let revSeenAt = 0;
function reloadCheck(s, eff) {
  if (liveRev == null || s.rev == null || s.rev === liveRev) return;
  if (!revSeenAt) revSeenAt = Date.now();
  const calm = (eff === 'lobby' || eff === 'finished' || eff === 'confirm') && !(voice && voice.current);
  if (calm || Date.now() - revSeenAt > 180000) location.reload();
}

// ---------------------------------------------------------------- dữ liệu
// ---------------------------------------------------------------- chỉ 1 màn hình LIVE phát tiếng (server chọn màn hình mở gần nhất)
const liveId = Math.random().toString(36).slice(2) + Date.now().toString(36);
let otherSpeaker = false;
function speakerCheck(s) {
  const other = !!(s.speaker && s.speaker !== liveId);
  if (other === otherSpeaker) return;
  otherSpeaker = other;
  const mute = forceMuted || other;
  voice.forceMute = sfx.forceMute = music.forceMute = mute;
  mcAo.setMuted(mute);
  if (other) { try { voice.stop(); } catch (e) {} }
  let note = document.getElementById('muteNote');
  if (!note) {
    note = document.createElement('div');
    note.id = 'muteNote';
    note.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99;background:rgba(0,0,0,.7);color:#ffd54a;font:700 12px system-ui;padding:3px 8px;border-radius:8px;pointer-events:none';
    note.textContent = '🔇 Tắt tiếng: đang có màn hình LIVE khác phát tiếng (chỉ 1 màn hình được đọc để không bị đè tiếng)';
    document.body.appendChild(note);
  }
  note.style.display = other ? '' : 'none';
}

const net = connect(
  (s) => {
    speakerCheck(s);
    const first = !state;
    if (first) liveRev = s.rev;
    state = s;
    offset = s.serverNow - Date.now();
    if (first) for (const c of s.cues) spoken.add(c.id); // không đọc lại thoại cũ khi mở trang
    director.onState(s, offset);
    mcAo.update(s);
    demoRibbon(!!s.demo);
    if (s.settings) {
      voice.setSettings(s.settings.voice);
      sfx.setOptions(s.settings.sfx);
      music.setOptions(s.settings.music);
    }
    handleExtras(s, first);
    $('hostName').textContent = s.host ? '@' + s.host : '';
    renderFeed(s);
  },
  (ok) => {
    if (ok) setTimeout(() => net.send({ type: 'hello', role: 'live', id: liveId }), 0); // báo server: đây là 1 màn hình LIVE
  }
);

const rankup = new RankUp($('rankup'), avatarSrc);
rankup.onShow = () => sfx.chime();
window.__rankup = rankup; // để thử nhanh trong F12

director.onReset = () => {
  fx.clear();
  // sang ván mới: bỏ các câu đang chờ của ván cũ
  if (state) for (const c of state.cues) if (c.gate) spoken.add(c.id);
};

// ---------------------------------------------------------------- hiệu ứng theo dữ liệu từ máy chủ
const announcer = new Announcer($('announce'), $('sceneWrap'));
let promoId = null;
let lastFeedId = 0;
let fxKey = null;
let celebStartedKey = null; // ván nào đã bắt đầu phát video ăn mừng (để giữ thoại chiến thắng lại, đọc sau khi video hết)
function handleExtras(s, first) {
  // thông báo của chủ phòng (bảng nhỏ + lời đọc)
  if (announcer.update(s.announce, first)) sfx.chime();
  // nhắc follow / chia sẻ
  if (s.promo && s.promo.id !== promoId) {
    promoId = s.promo.id;
    if (!first) {
      fx.showPromo(s.promo.text, s.promo.kind);
      sfx.pop();
    }
  }
  // quà / follow / chia sẻ mới -> tiếng chuông
  const top = s.feed.length ? s.feed[s.feed.length - 1].id : 0;
  if (first) lastFeedId = top;
  else {
    let gift = false;
    for (const f of s.feed) if (f.id > lastFeedId && f.kind === 'gift') gift = true;
    lastFeedId = top;
    if (gift) sfx.chime();
  }
}

const celebrate = new Celebrate($('celebVideo'), $('sceneWrap'), $('three'));
window.__celebrate = celebrate; // để thử nhanh trong F12

// kết quả ván: pháo hoa + nhạc (chạy 1 lần cho mỗi ván, đúng lúc màn hình kết quả hiện ra)
function resultEffects(s) {
  const key = s.gameNo + ':' + (s.result ? s.result.type : '');
  if (key === fxKey) return;
  fxKey = key;
  if (!s.result) return;
  const w = s.result.winner && s.players ? s.players[s.result.winner] : null;
  if (w) {
    sfx.win();
    fx.fireworks(6500);
    fx.showBanner('🏆 ' + w.name + ' ĐẠI THẮNG!', 'Xuất sắc! Khí thế ngút trời!');
    if (!(s.settings && s.settings.celebrateOn === false)) {
      celebrate.start(); // video ăn mừng (celebrate.js)
      celebStartedKey = fxKey;
    }
    if (s.result.rankUp) rankup.queue(s.result.rankUp, 'up'); // bảng đột phá hiện sau khi video ăn mừng chạy xong
    if (s.result.rankDown) rankup.queue(s.result.rankDown, 'down'); // rồi tới bảng độ kiếp thất bại của người thua
  } else {
    sfx.lose();
  }
}

// ---------------------------------------------------------------- vẽ giao diện
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

let feedKey = '';
/** Chế độ thử (khán giả ảo) mà lỡ phát lên LIVE thật là vi phạm "tương tác giả": luôn hiện dải chữ đỏ để chủ phòng nhận ra ngay. */
let demoEl = null;
function demoRibbon(on) {
  if (on && !demoEl) {
    demoEl = document.createElement('div');
    demoEl.textContent = '🧪 CHẾ ĐỘ THỬ • khán giả ảo, KHÔNG dùng khi LIVE thật';
    demoEl.style.cssText = 'position:fixed;top:3px;left:50%;transform:translateX(-50%);z-index:60;background:rgba(200,30,30,.88);color:#fff;font:700 11px system-ui,Arial;padding:3px 10px;border-radius:10px;pointer-events:none;white-space:nowrap';
    document.body.appendChild(demoEl);
  }
  if (demoEl) demoEl.style.display = on ? 'block' : 'none';
}

function renderFeed(s) {
  const key = s.feed.length ? s.feed[s.feed.length - 1].id + ':' + s.feed.length : '';
  if (key === feedKey) return;
  feedKey = key;
  const ul = $('feed');
  ul.replaceChildren();
  for (const f of s.feed.slice(-4)) {
    const li = document.createElement('li');
    li.className = `${f.kind}${f.mark ? ' ' + f.mark : ''}`;
    li.textContent = f.text;
    ul.appendChild(li);
  }
}

let rankKey = '';
const MEDALS = ['🥇', '🥈', '🥉'];
function renderRank(s) {
  const need = s.lobby ? s.lobby.need : 2;
  const key = JSON.stringify([s.top.map((u) => [u.id, u.points, u.name, u.mark]), s.phase, need]);
  if (key === rankKey) return;
  rankKey = key;
  setText($('rankNote'), 'Đủ tiên duyên lên đài đánh cờ');
  const ol = $('rankList');
  ol.replaceChildren();
  if (!s.top.length) {
    const li = document.createElement('li');
    li.className = 'hint';
    li.textContent = 'Bình luận / thả tim / chia sẻ để lên top!';
    ol.appendChild(li);
    return;
  }
  const rows = 6;
  for (let i = 0; i < rows; i++) {
    const u = s.top[i];
    const li = document.createElement('li');
    const no = document.createElement('span');
    no.className = 'no';
    no.textContent = MEDALS[i] || String(i + 1);
    const nm = document.createElement('span');
    nm.className = 'nm';
    li.append(no, nm);
    if (!u) {
      li.className = 'empty';
      nm.textContent = '—';
    } else {
      if (i < need) li.classList.add('pick');
      nm.textContent = u.name;
      if (u.mark) {
        const tg = document.createElement('span');
        tg.className = 'tg';
        tg.textContent = '★';
        li.appendChild(tg);
      }
      const pts = document.createElement('span');
      pts.className = 'pts';
      pts.textContent = u.points + (u.diamonds ? ' 💎' : '');
      li.appendChild(pts);
    }
    ol.appendChild(li);
  }
}

function setAvatar(card, person) {
  const img = card.querySelector('img');
  const span = card.querySelector('.av span');
  const url = person && person.avatar ? person.avatar : '';
  if (img.dataset.src !== url) {
    img.dataset.src = url;
    img.style.display = url ? '' : 'none';
    if (url) {
      img.referrerPolicy = 'no-referrer';
      img.src = avatarSrc(url);
      img.onerror = () => (img.style.display = 'none');
    } else {
      img.removeAttribute('src');
    }
  }
  setText(span, person && person.name ? [...person.name.trim()][0] || '?' : '?');
}

function renderPlayers(s, eff, now) {
  const confirming = eff === 'confirm' && !!s.confirm;
  const lobby = eff === 'lobby' || confirming;
  const pv = confirming ? s.confirm.slots : s.lobby.preview;
  const cards = { X: $('pX'), O: $('pO') };
  // đang tung đồng xu mà CHƯA có kết quả: chưa ai cầm Trắng hay Đen -> hiện 2 người (ngửa | sấp) với dấu "?"
  const tossing = eff === 'coin' && !!s.coin && !s.players.X;
  for (const mark of ['X', 'O']) {
    const card = cards[mark];
    const person = tossing ? (mark === 'X' ? s.coin.heads : s.coin.tails) : lobby ? (mark === 'X' ? pv[0] : pv[1]) : s.players[mark];
    setAvatar(card, person);
    setFrame(card.querySelector('.fr'), person && person.rank ? person.rank.tier : 0); // khung avatar theo cảnh giới
    setText(card.querySelector('.nm'), person ? person.name : 'Chờ người chơi…');
    let sub = '';
    if (confirming) sub = person ? (person.done ? (person.champion ? '❤ Người giữ bàn • sẵn sàng!' : '❤ Đã thả tim • sẵn sàng!') : person.champion ? 'Người giữ bàn • hãy THẢ TIM' : 'Hãy THẢ TIM để xác nhận') : '';
    else if (lobby) sub = person ? (person.champion ? `Nhà vô địch • thắng ${s.champion ? s.champion.streak : 1} ván` : 'Đang dẫn đầu tương tác') : 'Hãy tương tác để lên bàn';
    else if (tossing) sub = mark === 'X' ? 'Mặt NGỬA' : 'Mặt SẤP';
    else sub = `Cầm quân ${mark === 'X' ? 'TRẮNG' : 'ĐEN'}`;
    if (!lobby && !tossing && s.champion && s.players[mark] && s.champion.name === s.players[mark].name && s.champion.streak >= 1 && eff !== 'finished') sub += ` • chuỗi thắng ${s.champion.streak}`;
    let isCap = false;
    if (!lobby && !tossing && (eff === 'playing' || eff === 'finished')) {
      const cap = capturedLine(s, mark); // kiểu Chess.com: quân đã ăn + chênh lệch quân
      if (cap) (sub = cap), (isCap = true);
    }
    setText(card.querySelector('.sub'), sub);
    card.querySelector('.sub').classList.toggle('capt', isCap);
    setCardElo(card, s, tossing || lobby ? person : s.players[mark]);
    setCardRecord(card, s, tossing || lobby ? person : s.players[mark]);
    setCardFair(card, s, tossing || lobby ? null : s.players[mark], mark);
    setText(card.querySelector('.mk'), lobby || tossing ? '?' : mark === 'X' ? '⚪' : '⚫');

    const playing = eff === 'playing' && s.turn === mark;
    card.classList.toggle('active', playing);
    card.classList.toggle('winner', eff === 'finished' && director.resultReady && s.result && s.result.winner === mark);
    let pct = 0;
    let urgent = false;
    if (playing) {
      const left = Math.max(0, s.turnEndsAt - now);
      pct = Math.min(1, left / s.turnTotalMs);
      urgent = left < 8000;
    } else if (confirming && person && !person.done) {
      pct = Math.max(0, Math.min(1, (s.phaseEndsAt - now) / (s.phaseTotalMs || 1)));
      urgent = s.phaseEndsAt - now < 6000;
    }
    card.querySelector('.bar i').style.width = (pct * 100).toFixed(1) + '%';
    card.classList.toggle('urgent', urgent);
    // ĐỒNG HỒ TRONG THẺ: người đang tới lượt -> đếm ngược; người kia -> thời gian 1 lượt (mờ)
    const tm = card.querySelector('.tm');
    if (tm) {
      const show = (eff === 'playing' || eff === 'finished') && person && s.turnTotalMs > 0;
      tm.classList.toggle('hidden', !show);
      if (show) {
        const ms = playing ? Math.max(0, s.turnEndsAt - now) : s.turnTotalMs;
        const sec = Math.ceil(ms / 1000);
        const txt = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
        if (tm.textContent !== txt) tm.textContent = txt;
        tm.classList.toggle('idle', !playing);
      }
    }
  }
}

function renderHint(s, eff, now) {
  const el = $('hint');
  let html = '';
  if (eff === 'lobby') html = `Luật: <b>${s.rules}</b>`;
  else if (eff === 'confirm') html = 'Hai người chơi hãy <b>thả tim ❤</b> để xác nhận';
  else if (eff === 'coin') html = 'Trọng tài đang <b>tung đồng xu</b>…';
  else if (eff === 'playing') {
    const p = s.players[s.turn];
    const name = p ? p.name : '';
    if (director.busy || !p) html = `<b>${escapeHtml(name || '…')}</b> đang đi quân…`;
    else {
      const left = Math.max(0, Math.ceil((s.turnEndsAt - now) / 1000));
      html = `Lượt của <b>${escapeHtml(name)}</b> • còn <b>${left}s</b> • ${s.settings && s.settings.squareNumbers ? 'gõ <b>số ô đi</b> rồi <b>số ô đến</b>, vd <b>53 37</b>' : 'gõ nước đi như <b>e2 e4</b>, <b>mã f3</b>'}`;
    }
  } else if (eff === 'finished' && s.result) html = escapeHtml(s.result.text);
  if (el.dataset.h !== html) {
    el.dataset.h = html;
    el.innerHTML = html;
  }
}

function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let cfKey = '';
function renderConfirm(s, now) {
  const key = JSON.stringify(s.confirm.slots.map((p) => [p.id, p.done, p.champion]));
  if (key !== cfKey) {
    cfKey = key;
    const ul = $('cfList');
    ul.replaceChildren();
    for (const p of s.confirm.slots) {
      const li = document.createElement('li');
      li.className = p.done ? 'done' : 'wait';
      li.textContent = `${p.done ? '✅' : '❤'} ${p.champion ? '👑 ' : ''}${p.name}${p.champion ? ' (giữ bàn)' : ''}${p.done ? ' • sẵn sàng' : ' • chờ thả tim'}`;
      ul.appendChild(li);
    }
  }
  const left = Math.max(0, Math.ceil((s.phaseEndsAt - now) / 1000));
  setText($('cfCount'), String(left));
  if (left <= 5 && left > 0 && left !== lastTick) {
    lastTick = left;
    sfx.tick(left === 1);
  }
}

// biển báo nhỏ ở góc: các điều cần thiết (không đọc thành tiếng)
let signKey = '';
function renderSign(s, now) {
  const el = $('sign');
  const sg = s.sign;
  el.classList.toggle('hidden', !sg);
  if (!sg) {
    signKey = '';
    return;
  }
  const key = sg.lines.join('|');
  if (key !== signKey) {
    signKey = key;
    const ul = $('signList');
    ul.replaceChildren();
    for (const l of sg.lines) {
      const li = document.createElement('li');
      li.textContent = l;
      ul.appendChild(li);
    }
  }
  el.classList.toggle('pulse', !!sg.pulse);
}

// tiếng đồng hồ tích tắc khi người chơi sắp hết giờ
let clockSec = -1;
let clockTurn = '';
function clockTick(s, eff, now) {
  const lim = s.settings ? Number(s.settings.clockSeconds) || 0 : 15;
  if (eff !== 'playing' || !lim || director.busy || !s.players || !s.players[s.turn]) {
    clockSec = -1;
    return;
  }
  const left = Math.ceil((s.turnEndsAt - now) / 1000);
  const turnKey = s.gameNo + ':' + s.moves.length + ':' + s.turn;
  if (turnKey !== clockTurn) {
    clockTurn = turnKey;
    clockSec = -1;
  }
  if (left > lim || left < 1) {
    if (left > lim) clockSec = -1;
    return;
  }
  if (left !== clockSec) {
    clockSec = left;
    sfx.clock(left % 2 === 0, left <= 5);
  }
}

let coinKey = null;
let coinDoneKey = null;
let lastTick = -1;
function renderOverlay(s, eff, now) {
  const ov = $('overlay');
  const lobbyEl = $('ovLobby');
  const coinEl = $('ovCoin');
  const cfEl = $('ovConfirm');
  const resEl = $('ovResult');
  let which = '';
  farmBody(s);
  if (eff === 'lobby') which = s.tour && s.tour.stage === 'running' ? 'tour' : farmOn(s) ? 'farm' : 'lobby';
  else if (eff === 'confirm') which = 'confirm';
  else if (eff === 'coin') which = 'coin';
  else if (eff === 'finished' && director.resultReady) which = 'result';
  if (which !== 'coin') coinFx.stop();
  tourBadge(s);
  ov.classList.toggle('hidden', !which);
  lobbyEl.classList.toggle('hidden', which !== 'lobby');
  $('ovFarm').classList.toggle('hidden', which !== 'farm');
  $('ovTour').classList.toggle('hidden', which !== 'tour');
  if (which === 'tour') renderTour(s, $, avatarSrc);
  cfEl.classList.toggle('hidden', which !== 'confirm');
  coinEl.classList.toggle('hidden', which !== 'coin');
  resEl.classList.toggle('hidden', which !== 'result');

  if (which === 'farm') {
    renderFarm(s, now, $);
    const left = Math.ceil((s.phaseEndsAt - now) / 1000);
    if (!s.lobby.waiting && left <= 5 && left > 0 && left !== lastTick) {
      lastTick = left;
      sfx.tick(left === 1);
    }
  }
  if (which === 'lobby') {
    const left = Math.ceil((s.phaseEndsAt - now) / 1000);
    const c = $('ovCount');
    if (s.lobby.waiting || left <= 0) {
      setText(c, 'Chờ thêm người tương tác…');
      c.classList.add('wait');
    } else {
      setText(c, String(left));
      c.classList.remove('wait');
      if (left <= 5 && left !== lastTick) {
        lastTick = left;
        sfx.tick(left === 1);
      }
    }
  } else if (which === 'confirm' && s.confirm) {
    renderConfirm(s, now);
  } else if (which === 'coin' && s.coin) {
    coinFx.set(s, () => director.nowServer());
    const done = s.coin.revealed && s.coin.first;
    if (done && coinDoneKey !== s.gameNo) {
      coinDoneKey = s.gameNo;
      if (now - s.phaseStartedAt < (s.coin.revealMs || 0) + 1500) sfx.coinDone();
    }
    setText($('coinResult'), done ? `${s.coin.first.name} cầm quân TRẮNG • đi trước` : s.coin.face ? 'Đồng xu đang dừng…' : '');
  } else if (which === 'result' && s.result) {
    resultEffects(s);
    setText($('resText'), s.result.text);
    setText($('resNote'), s.result.note || '');
    const left = Math.max(0, Math.ceil((s.phaseEndsAt - now) / 1000));
    setText($('resNext'), `Ván mới sau ${left}s`);
  }
}

function processVoice() {
  const due = director.dueCues(spoken);
  const now = director.nowServer();
  // Thoại chiến thắng KHÔNG đọc đè lên nhạc video ăn mừng: giữ lại, video hết mới đọc
  const s = state;
  const celebOn = !(s && s.settings && s.settings.celebrateOn === false);
  const playing = celebrate.active(); // video đang chạy: giữ MỌI lời đọc lại, tránh đọc đè lên nhạc
  const holdResult = celebOn && s && s.result && s.result.winner && celebStartedKey !== s.gameNo + ':' + s.result.type;
  for (const c of due) {
    if (playing || (holdResult && c.gate && c.gate.k === 'result')) continue;
    spoken.add(c.id);
    if (now - c.at > (c.gate && c.gate.k === 'result' ? 60000 : 15000)) continue; // câu đã quá cũ
    if (!mcAo.routeCue(c)) voice.push(c);
  }
  const need = !forceMuted && ((voice.supported && voice.settings.on && voice.needsGesture) || sfx.needsGesture() || music.needsGesture());
  $('unlock').classList.toggle('hidden', !need);
}

// ---------------------------------------------------------------- giao diện đổi theo ván (theme.js)
// ?theme=0..7 trên địa chỉ trang = ép 1 kiểu. Bảng điều khiển có ô tick 'Đổi màu bàn + nhân vật mỗi ván'.
const forcedTheme = params.has('theme') && Number.isFinite(Number(params.get('theme'))) ? Number(params.get('theme')) : null;
let themeKey = null;
function themeTick(s) {
  if (!s || s.gameNo === undefined) return;
  const auto = s.settings ? s.settings.themeAuto !== false : true;
  const key = forcedTheme !== null ? 'f' + forcedTheme : auto ? 'a' + s.gameNo : 'c';
  const edge = !(s.settings && s.settings.squareNumbers); // dùng số ô: bỏ nhãn a-h, 1-8 quanh bàn
  if (setEdgeLabels(edge)) themeKey = null;
  if (key === themeKey) return;
  themeKey = key;
  const t = forcedTheme !== null ? themeForGame(0, forcedTheme) : auto ? themeForGame(s.gameNo) : classicTheme();
  applyTheme(t, boardView, scene);
}

// ---------------------------------------------------------------- logo tên kênh
const LOGO_FONTS = {
  default: 'inherit',
  arial: 'Arial, "Helvetica Neue", sans-serif',
  segoe: '"Segoe UI", Roboto, sans-serif',
  tahoma: 'Tahoma, Verdana, sans-serif',
  trebuchet: '"Trebuchet MS", sans-serif',
  verdana: 'Verdana, Geneva, sans-serif',
  georgia: 'Georgia, serif',
  times: '"Times New Roman", Times, serif',
  palatino: '"Palatino Linotype", Palatino, serif',
  impact: 'Impact, "Arial Black", sans-serif',
  comic: '"Comic Sans MS", "Comic Neue", cursive',
  courier: '"Courier New", monospace',
};
let logoKey = '';
function renderLogo(s) {
  const st = (s && s.settings) || {};
  const on = st.logoOn !== false && !!(st.logoName || st.logoSub);
  const key = on ? JSON.stringify([st.logoName, st.logoSub, st.logoFont, st.logoSize, st.logoColor, st.logoBold, st.logoItalic, st.logoFrame]) : '';
  if (key === logoKey) return;
  logoKey = key;
  const box = $('logo');
  box.classList.toggle('hidden', !on);
  setText($('logoName'), st.logoName || '');
  setText($('logoSub'), st.logoSub || '');
  $('logoSub').style.display = st.logoSub ? '' : 'none';
  box.style.fontFamily = LOGO_FONTS[st.logoFont] || LOGO_FONTS.default;
  box.style.setProperty('--logo-scale', String((Number(st.logoSize) || 100) / 100));
  box.style.fontWeight = st.logoBold === false ? '400' : '900';
  box.style.fontStyle = st.logoItalic ? 'italic' : 'normal';
  box.classList.toggle('noframe', st.logoFrame === false);
  const solid = st.logoColor && st.logoColor !== 'gold' && /^#[0-9a-fA-F]{6}$/.test(st.logoColor) ? st.logoColor : '';
  box.classList.toggle('solid', !!solid);
  box.style.setProperty('--logo-color', solid || '#ffc94a');
}

// ---------------------------------------------------------------- vòng lặp
let last = performance.now();
function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const time = t / 1000;
  director.update(dt, time);
  const dv = director.view;
  dv.labels = state && state.settings ? state.settings.showCellLabels !== false : true;
  dv.sqNumbers = !!(state && state.settings && state.settings.squareNumbers === true); // SỐ Ô (board.js)
  renderLogo(state);
  dv.select = state && state.select && !director.busy && director.effPhase === 'playing' ? state.select : null;
  themeTick(state);
  const S = (state && state.settings) || {};
  if (state && state.gameNo !== undefined && scene.setCast) scene.setCast(S.castOn !== false, state.gameNo); // mỗi ván bốc 2 trong 9 nhân vật (cast.js)
  const variety = S.variety !== false; // nền động, cử chỉ, kiểu ngồi, hiệu ứng đổi kiểu
  if (scene.setVariety && scene.varietyOn !== variety) scene.setVariety(variety);
  if (fx) fx.varietyOn = variety;
  boardView.handOn = S.handOn !== false;
  setPieceSet(S.pieceSet || 'celtic'); // chọn bộ quân cờ (pieceset.js)
  boardView.driftOn = S.boardDrift !== false;
  if (state && state.gameNo !== undefined) boardView.drift.setGame(state.gameNo); // mỗi ván một kiểu hoa / lá
  // XẾP QUÂN NHANH khi ván mới bắt đầu (xep-quan.js); đi cùng ô "Bàn cờ thu / mở" trong bảng điều khiển
  boardView.xep.on = S.boardAnim !== false;
  if (state && state.gameNo !== undefined && director.effPhase === 'playing' && dv.moves && dv.moves.length === 0 && xepGame !== state.gameNo) {
    xepGame = state.gameNo;
    boardView.xep.start(time + 0.2); // chờ bàn cờ mở ra một chút (board-anim.js) rồi xếp ngay
  }
  boardView.draw(dv, time);
  scene.render();
  if (state) {
    const now = director.nowServer();
    const eff = director.effPhase;
    renderRankBoard(state, avatarSrc);
    renderGiftBoards(state, avatarSrc);
    renderNhac(state);
    renderLyrics(state);
    reloadCheck(state, eff);
    tutorial.tick(S.tutorialOn !== false, state, S.squareNumbers === true);
    boardAnim.tick(S.boardAnim !== false, eff, state.gameNo, state.phaseEndsAt - now);
    renderPlayers(state, eff, now);
    renderGameClock(state, eff, now);
    renderHint(state, eff, now);
    renderOverlay(state, eff, now);
    renderSign(state, now);
    clockTick(state, eff, now);
    processVoice();
    music.duck(!!voice.current || celebrate.active() || mcAo.speaking());
    music.hush(nhacPlaying(state)); // đang phát bài người xem order: tắt nhạc nền game
    nhacDuck(state, !!voice.current || mcAo.speaking(), voice.forceMute, (m) => net.send(m)); // MC nói: nhạc order nhỏ lại
    celebrate.tick();
    rankup.tick(eff === 'finished' && director.resultReady, celebrate.active());
    if (celebrate.active() && eff !== 'finished') celebrate.stop(); // sang bước khác (ván mới...) thì dừng ăn mừng
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- bàn phím + mở khóa tiếng
function unlockVoice() {
  voice.unlock();
  mcAo.unlock();
  sfx.unlock();
  music.unlock();
}
$('unlock').addEventListener('click', unlockVoice);
window.addEventListener('pointerdown', unlockVoice);
// TỰ BẬT TIẾNG (không cần bấm chuột): trình duyệt cho phép phát tiếng sẵn (nguồn "Link" của TikTok LIVE Studio,
// cửa sổ Edge mở bằng Kho Game LIVE) -> tự mở khóa luôn. Trình duyệt chặn thì nút "bấm để bật giọng" vẫn hiện như cũ.
unlockVoice();
setInterval(() => {
  const u = $('unlock');
  if (u && !u.classList.contains('hidden')) unlockVoice();
}, 2000);

window.addEventListener('keydown', (e) => {
  unlockVoice();
  const k = e.key.toLowerCase();
  if (k === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  } else if (k === 'p') {
    layoutPref = 'portrait';
    applyLayout();
  } else if (k === 'l') {
    layoutPref = 'landscape';
    applyLayout();
  } else if (k === 'm') {
    voice.forceMute = !voice.forceMute;
    sfx.forceMute = voice.forceMute;
    music.forceMute = voice.forceMute;
    sfx.setOptions({});
    music.setOptions({});
    mcAo.setMuted(voice.forceMute);
    if (voice.forceMute) voice.stop();
  }
});
