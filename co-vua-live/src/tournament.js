'use strict';
/*
 * GIẢI ĐẤU LOẠI TRỰC TIẾP (dùng chung cho Caro LIVE và Cờ Vua LIVE).
 * Chỉ lo NHÁNH ĐẤU: xếp hạt giống, tìm trận kế, ghi kết quả, đi tiếp. Không đụng luật cờ, không đụng màn hình.
 * Mọi dữ liệu là đối tượng thường (lưu được vào file khi cập nhật game giữa giải: resume.js).
 *
 * tour = {
 *   size: số người chủ phòng chọn (4/6/8), stage: 'signup' | 'running' | 'done',
 *   seeds: [người 1..N theo điểm], rounds: [[trận]], cur: { r, i } | null, champion: người | null
 * }
 * trận = { a: người|null, b: người|null, w: 'a'|'b'|null, draws: số ván hòa, bye: true nếu được miễn đấu }
 * Người: { id, name, avatar, seed }.
 */

// thứ tự hạt giống chuẩn: hạt giống 1 và 2 chỉ gặp nhau ở chung kết
const ORDER = {
  2: [[1, 2]],
  4: [[1, 4], [2, 3]],
  8: [[1, 8], [4, 5], [3, 6], [2, 7]],
};

const brief = (u, seed) => ({ id: u.id, name: u.name, avatar: u.avatar || '', seed });

/** Tạo giải mới ở bước đăng ký (đang cày điểm). */
function create(size) {
  const n = [4, 6, 8].includes(Number(size)) ? Number(size) : 6;
  return { size: n, stage: 'signup', seeds: [], rounds: [], cur: null, champion: null, startedAt: Date.now() };
}

/** Hết giờ cày điểm: xếp nhánh từ danh sách người (đã sắp theo điểm, cao nhất trước). Trả false nếu không đủ 2 người. */
function seed(tour, users) {
  const list = users.slice(0, tour.size).map((u, i) => brief(u, i + 1));
  if (list.length < 2) return false;
  const B = list.length <= 2 ? 2 : list.length <= 4 ? 4 : 8;
  const bySeed = (k) => list[k - 1] || null;
  const first = ORDER[B].map(([x, y]) => ({ a: bySeed(x), b: bySeed(y), w: null, draws: 0 }));
  const rounds = [first];
  for (let n = first.length / 2; n >= 1; n /= 2) rounds.push(Array.from({ length: n }, () => ({ a: null, b: null, w: null, draws: 0 })));
  tour.seeds = list;
  tour.rounds = rounds;
  tour.stage = 'running';
  // người không có đối thủ (thiếu người) được MIỄN vòng 1, đi thẳng vào vòng sau
  first.forEach((m, i) => {
    if (m.a && !m.b) settle(tour, 0, i, 'a', true);
    else if (!m.a && m.b) settle(tour, 0, i, 'b', true);
  });
  return true;
}

function settle(tour, r, i, side, bye = false) {
  const m = tour.rounds[r][i];
  m.w = side;
  if (bye) m.bye = true;
  const win = m[side];
  if (r + 1 >= tour.rounds.length) {
    tour.champion = win;
    tour.stage = 'done';
    tour.cur = null;
    return;
  }
  const nx = tour.rounds[r + 1][Math.floor(i / 2)];
  if (i % 2 === 0) nx.a = win;
  else nx.b = win;
}

/** Trận kế tiếp cần đánh (đủ 2 người, chưa có kết quả) theo thứ tự vòng. Trả { r, i, a, b } hoặc null. */
function next(tour) {
  if (!tour || tour.stage !== 'running') return null;
  for (let r = 0; r < tour.rounds.length; r++) {
    for (let i = 0; i < tour.rounds[r].length; i++) {
      const m = tour.rounds[r][i];
      if (!m.w && m.a && m.b) return { r, i, a: m.a, b: m.b };
    }
  }
  return null;
}

/** Bắt đầu đánh trận này (để màn hình tô sáng). */
function begin(tour, r, i) {
  tour.cur = { r, i };
}

/**
 * Ghi kết quả trận đang đánh. winnerId = id người thắng, null = hòa.
 * Hòa: đánh lại 1 ván; hòa lần 2 thì hạt giống cao hơn (số nhỏ hơn) đi tiếp.
 * Trả { done: đã xong trận?, replay: phải đánh lại?, winner, loser, byDraw }.
 */
function record(tour, winnerId) {
  const c = tour && tour.cur;
  if (!c) return { done: false };
  const m = tour.rounds[c.r][c.i];
  let side = null;
  let byDraw = false;
  if (winnerId) side = m.a && m.a.id === winnerId ? 'a' : m.b && m.b.id === winnerId ? 'b' : null;
  if (!side) {
    m.draws += 1;
    if (m.draws < 2) return { done: false, replay: true };
    side = m.a.seed <= m.b.seed ? 'a' : 'b';
    byDraw = true;
  }
  const winner = m[side];
  const loser = m[side === 'a' ? 'b' : 'a'];
  tour.cur = null;
  settle(tour, c.r, c.i, side);
  return { done: true, winner, loser, byDraw };
}

/** Tên vòng: Chung kết / Bán kết / Tứ kết / Vòng 1. */
function roundName(tour, r) {
  const left = tour.rounds.length - r;
  return left === 1 ? 'Chung kết' : left === 2 ? 'Bán kết' : left === 3 ? 'Tứ kết' : 'Vòng ' + (r + 1);
}

/** Tên trận đầy đủ, vd "Bán kết 2". */
function matchName(tour, r, i) {
  const n = roundName(tour, r);
  return tour.rounds[r].length > 1 ? `${n} ${i + 1}` : n;
}

/** Dữ liệu gửi màn hình (nhỏ gọn). */
function view(tour) {
  if (!tour) return null;
  const p = (u) => (u ? { id: u.id, name: u.name, avatar: u.avatar, seed: u.seed } : null);
  return {
    size: tour.size,
    stage: tour.stage,
    cur: tour.cur,
    curName: tour.cur ? matchName(tour, tour.cur.r, tour.cur.i) : '',
    champion: p(tour.champion),
    rounds: tour.rounds.map((rd, r) => ({ name: roundName(tour, r), list: rd.map((m) => ({ a: p(m.a), b: p(m.b), w: m.w, bye: !!m.bye, draws: m.draws })) })),
  };
}

module.exports = { create, seed, next, begin, record, roundName, matchName, view };
