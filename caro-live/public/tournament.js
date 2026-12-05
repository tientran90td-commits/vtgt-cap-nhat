/*
 * SƠ ĐỒ NHÁNH GIẢI ĐẤU trên màn hình LIVE (server: src/tournament.js).
 * Hiện giữa bàn cờ trong lúc nghỉ giữa các trận: mỗi vòng 1 cột (Tứ kết -> Bán kết -> Chung kết -> Vô địch),
 * mỗi người có ảnh đại diện + hạt giống. Người THUA bị gạch DẤU X ĐỎ lên ảnh và mờ đi, người thắng viền xanh,
 * trận sắp đánh nhấp nháy vàng. Trong lúc đánh: dòng nhỏ "🏆 Bán kết 1" trên cùng màn hình.
 */
let lastKey = '';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function person(u, state, avatarSrc) {
  const row = el('div', 'tp ' + state);
  const av = el('div', 'tav');
  if (u && u.avatar) {
    const img = el('img');
    img.src = avatarSrc(u.avatar);
    img.alt = '';
    img.onerror = () => img.remove();
    av.appendChild(img);
  }
  av.appendChild(el('span', 'tini', u ? (u.name || '?').trim().charAt(0).toUpperCase() : '?'));
  if (state === 'lose') av.appendChild(el('i', 'tx', '✕')); // người thua: dấu X đỏ đè lên ảnh
  row.appendChild(av);
  row.appendChild(el('span', 'tname', u ? u.name : state === 'bye' ? 'miễn đấu' : 'chờ…'));
  if (u && u.seed) row.appendChild(el('span', 'tseed', '#' + u.seed));
  return row;
}

/** Vẽ sơ đồ nhánh vào #ovTour. */
export function renderTour(s, $, avatarSrc) {
  const t = s.tour;
  if (!t) return;
  const left = Math.max(0, Math.ceil((s.phaseEndsAt - Date.now()) / 1000));
  $('tourCount').textContent = t.curName ? `${t.curName} bắt đầu sau ${left} giây` : '';
  const key = JSON.stringify([t.rounds, t.cur, t.champion]);
  if (key === lastKey) return;
  lastKey = key;
  const box = $('tourTree');
  box.replaceChildren();
  t.rounds.forEach((rd, r) => {
    const col = el('div', 'tcol');
    col.appendChild(el('div', 'thead', rd.name));
    const list = el('div', 'tlist');
    rd.list.forEach((m, i) => {
      const cur = t.cur && t.cur.r === r && t.cur.i === i;
      const card = el('div', 'tmatch' + (cur ? ' cur' : '') + (m.bye ? ' bye' : ''));
      const st = (side) => (m.w ? (m.w === side ? 'win' : m.bye ? 'bye' : 'lose') : m[side] ? '' : 'empty');
      card.appendChild(person(m.a, m.a ? st('a') : m.bye ? 'bye' : 'empty', avatarSrc));
      card.appendChild(person(m.b, m.b ? st('b') : m.bye ? 'bye' : 'empty', avatarSrc));
      if (m.draws && !m.w) card.appendChild(el('div', 'tnote', `hòa ${m.draws} ván`));
      list.appendChild(card);
    });
    col.appendChild(list);
    box.appendChild(col);
  });
  // cột vô địch
  const col = el('div', 'tcol tchamp');
  col.appendChild(el('div', 'thead', '👑 Vô địch'));
  const list = el('div', 'tlist');
  const card = el('div', 'tmatch champ');
  card.appendChild(person(t.champion, t.champion ? 'win' : 'empty', avatarSrc));
  list.appendChild(card);
  col.appendChild(list);
  box.appendChild(col);
}

/** Dòng nhỏ trên cùng màn hình khi đang có giải: "🏆 GIẢI ĐẤU · Bán kết 1". */
export function tourBadge(s) {
  let b = document.getElementById('tourBadge');
  const t = s && s.tour;
  const text = t && t.stage === 'running' && t.curName ? `🏆 GIẢI ĐẤU · ${t.curName}` : s && s.tourQueued ? `🏆 Giải đấu ${s.tourQueued} người mở sau ván này` : '';
  if (!text) {
    if (b) b.remove();
    return;
  }
  if (!b) {
    b = el('div');
    b.id = 'tourBadge';
    const top = document.getElementById('top');
    if (top) top.appendChild(b);
  }
  if (b.textContent !== text) b.textContent = text;
}
