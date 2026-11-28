'use strict';
/*
 * MÁY ĐÁNH THAY: khi người chơi hết giờ (hoặc chủ phòng bấm "đánh thay"), chọn nước ĐI HỢP LÝ thay vì ô ngẫu nhiên:
 *   1) có nước thắng ngay -> đánh
 *   2) đối thủ sắp thắng (đang có 4) -> chặn
 *   3) tạo / chặn "4 mở", "4", "3 mở", cú đúp (3-3, 4-3), ưu tiên gần giữa bàn
 * Chỉ ĐỌC bàn cờ (Game), không đổi luật. Tôn trọng: ô bị cấm (luật O cấm ô), luật cấm của X (33/44/6), chặn 2 đầu.
 * Trả về { x, y, why } với why = lý do ngắn bằng tiếng Việt để MC / bảng tin nói cho khán giả hiểu.
 */

const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

function other(m) {
  return m === 'X' ? 'O' : 'X';
}

/** Đọc ô (có tính ô bị cấm là tường: không ai đi được). */
function makeView(game, banned) {
  return (x, y) => {
    const v = game.get(x, y);
    if (v === null) return '#';
    if (v === '' && banned && banned.x === x && banned.y === y) return '#';
    return v;
  };
}

/** Điểm "ghế" của việc `m` đặt quân vào (x,y): cộng các cửa sổ 5 ô còn sống đi qua ô đó. Tạm đặt rồi trả lại. */
function lineValue(game, view, x, y, m) {
  const L = game.winLength;
  const o = other(m);
  let total = 0;
  let threes = 0;
  game.cells[y][x] = m;
  for (const [dx, dy] of DIRS) {
    let dir = 0;
    for (let s = -(L - 1); s <= 0; s++) {
      let c = 0;
      let dead = false;
      for (let t = 0; t < L; t++) {
        const v = view(x + dx * (s + t), y + dy * (s + t));
        if (v === o || v === '#') {
          dead = true;
          break;
        }
        if (v === m) c++;
      }
      if (dead) continue;
      dir += c >= L ? 1e6 : c === L - 1 ? 2000 : c === L - 2 ? 160 : c === L - 3 ? 14 : 1;
    }
    if (dir >= 300 && dir < 1e6) threes++;
    total += dir;
  }
  // các ô làm tròn 5 quân kế tiếp: >=2 ô = "4 mở" / "4-4" (thắng chắc), 1 ô = một nước 4 buộc đối thủ phải chặn
  let completions = 0;
  const seen = new Set();
  for (const [dx, dy] of DIRS) {
    for (let t = -(L - 1); t <= L - 1; t++) {
      const ex = x + dx * t;
      const ey = y + dy * t;
      if (!t || seen.has(ex + ',' + ey) || view(ex, ey) !== '') continue;
      seen.add(ex + ',' + ey);
      game.cells[ey][ex] = m;
      const w = game.checkWin(ex, ey, m);
      game.cells[ey][ex] = '';
      if (w) completions++;
    }
  }
  game.cells[y][x] = '';
  return { total, threes, completions };
}

function winsAt(game, x, y, m) {
  game.cells[y][x] = m;
  const w = game.checkWin(x, y, m);
  game.cells[y][x] = '';
  return !!w;
}

function candidates(game, view, reach = 2) {
  const n = game.size;
  if (!game.moves.length) return [{ x: Math.floor(n / 2), y: Math.floor(n / 2) }];
  const out = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (view(x, y) !== '') continue;
      let near = false;
      for (let dy = -reach; dy <= reach && !near; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const v = game.get(x + dx, y + dy);
          if (v === 'X' || v === 'O') {
            near = true;
            break;
          }
        }
      }
      if (near) out.push({ x, y });
    }
  }
  if (!out.length) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (view(x, y) === '') out.push({ x, y });
  }
  return out;
}

/**
 * @param game  Game hiện tại
 * @param mark  'X' | 'O' (người sắp bị đánh thay)
 * @param opts  { banned: {x,y}|null, forbid: (x,y)=>bool (ô cấm riêng của mark), rng }
 */
function chooseAutoMove(game, mark, opts = {}) {
  const rng = opts.rng || Math.random;
  const view = makeView(game, opts.banned || null);
  const forbid = opts.forbid || (() => false);
  const opp = other(mark);
  const c = (game.size - 1) / 2;
  const list = candidates(game, view).filter((p) => !forbid(p.x, p.y));
  if (!list.length) return null;

  // ván mới: đánh giữa bàn; nước 2 của người đi sau: sát quân đối thủ (chéo, hướng vào giữa)
  if (!game.moves.length) {
    const mid = list.find((p) => p.x === Math.floor(game.size / 2) && p.y === Math.floor(game.size / 2)) || list[0];
    return { ...mid, why: 'mở màn ở giữa bàn' };
  }

  const scored = [];
  for (const p of list) {
    if (winsAt(game, p.x, p.y, mark)) return { ...p, why: 'đánh thắng luôn' };
  }
  for (const p of list) {
    if (winsAt(game, p.x, p.y, opp)) return { ...p, why: 'chặn nước thắng của đối thủ' };
  }
  for (const p of list) {
    const mine = lineValue(game, view, p.x, p.y, mark);
    const theirs = lineValue(game, view, p.x, p.y, opp);
    let s = mine.total + 0.95 * theirs.total;
    if (mine.completions >= 2) s += 60000;
    else if (mine.completions === 1) s += 3000;
    if (mine.threes >= 2) s += 1500;
    if (theirs.completions >= 2) s += 30000; // chặn trước khi họ có 4 mở
    else if (theirs.completions === 1) s += 1200;
    if (theirs.threes >= 2) s += 900;
    s -= Math.hypot(p.x - c, p.y - c) * 0.6;
    scored.push({ p, s, mine, theirs });
  }
  scored.sort((a, b) => b.s - a.s);
  const best = scored[0];
  // chọn ngẫu nhiên trong vài nước gần ngang điểm để khỏi máy móc, nhưng không bao giờ chọn nước yếu hơn rõ rệt
  const near = scored.filter((r) => r.s >= best.s * 0.97 && r.s >= best.s - 40).slice(0, 3);
  const pick = near[Math.floor(rng() * near.length)];
  let why = 'đánh nước cân bằng gần quân đang đánh';
  if (pick.mine.completions >= 2) why = 'tạo hàng 4 mở, thắng chắc';
  else if (pick.theirs.completions >= 2) why = 'chặn trước hàng 4 mở của đối thủ';
  else if (pick.mine.completions === 1) why = 'tạo hàng 4 buộc đối thủ phải chặn';
  else if (pick.theirs.completions === 1) why = 'chặn hàng 4 của đối thủ';
  else if (pick.mine.threes >= 2) why = 'tạo cú đúp hai hàng 3';
  else if (pick.theirs.total > pick.mine.total * 1.2 && pick.theirs.total > 300) why = 'chặn hàng 3 của đối thủ';
  else if (pick.mine.total > 300) why = 'nối thêm hàng của mình';
  return { ...pick.p, why };
}

/** Chọn ô để O CẤM thay (luật O cấm ô): ô mà X đánh vào có lợi nhất, trừ ô O cũng cần. */
function chooseAutoBan(game, opts = {}) {
  const rng = opts.rng || Math.random;
  const view = makeView(game, null);
  const list = candidates(game, view);
  if (!list.length) return null;
  let best = null;
  for (const p of list) {
    const x = lineValue(game, view, p.x, p.y, 'X');
    const o = lineValue(game, view, p.x, p.y, 'O');
    const s = x.total + (x.completions >= 1 ? 4000 : 0) + (x.threes >= 2 ? 1500 : 0) - 0.5 * o.total + rng() * 5;
    if (!best || s > best.s) best = { ...p, s };
  }
  return best && { x: best.x, y: best.y, why: 'cấm ô mà X đánh vào có lợi nhất' };
}

module.exports = { chooseAutoMove, chooseAutoBan };
