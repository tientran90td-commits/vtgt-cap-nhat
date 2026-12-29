'use strict';
/*
 * THUẬT TOÁN KHỚP LỜI THEO TIẾNG HÁT (module riêng, không đụng mạng / file).
 * Đầu vào:
 *   lines: [[ms | null, 'câu lời'], ...]  (lời kho có mốc giây hoặc lời không mốc)
 *   words: [{ t0, t1, w }, ...]            (AI nghe giọng (whisper) nghe được chữ nào ở giây nào, ms)
 * Cách làm:
 *   1) Tách lời thành từng tiếng (tiếng Việt: mỗi chữ cách nhau dấu cách là 1 tiếng).
 *   2) Gióng 2 dãy chữ bằng quy hoạch động (giống so 2 đoạn văn tìm chỗ trùng): chữ trùng (có dấu / bỏ dấu) được điểm,
 *      bỏ qua chữ thì bị trừ điểm. AI nghe nhạc hay sai chữ, thiếu chữ nên chỉ cần trùng phần lớn là gióng được.
 *   3) Câu nào có đủ chữ trùng -> lấy giây của chữ trùng đầu tiên làm "mốc chắc chắn".
 *      Mốc phải tăng dần theo thứ tự câu (bỏ mốc ngược).
 *   4) Câu không có mốc: nội suy giữa 2 mốc gần nhất (theo khoảng cách giây của lời kho nếu có, không thì theo số chữ).
 * Trả về { synced: [[ms, câu]...], tiLe: 0..1 (phần chữ lời gióng được), moc: số câu có mốc } hoặc null nếu không đủ tin cậy.
 */

function boDau(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}
function tieng(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// điểm gióng
const KHOP_DAU = 2; // trùng cả dấu
const KHOP_KHONG_DAU = 1.4; // trùng khi bỏ dấu (AI hay nghe sai dấu)
const SAI = -1; // 2 chữ khác nhau đặt cạnh nhau
const BO_LOI = -0.5; // bỏ qua 1 chữ của lời (AI không nghe ra)
const BO_NGHE = -0.35; // bỏ qua 1 chữ AI nghe (tiếng đệm, nghe nhầm, đoạn lặp không có trong lời)

/** Gióng 2 dãy chữ. Trả về mảng: với mỗi chữ của lời -> vị trí chữ AI nghe tương ứng (hoặc -1). */
function giong(a, b) {
  const n = a.length;
  const m = b.length;
  const aKd = a.map(boDau);
  const bKd = b.map(boDau);
  const W = m + 1;
  const S = new Float32Array((n + 1) * W);
  const T = new Uint8Array((n + 1) * W); // 0 chéo, 1 bỏ lời, 2 bỏ nghe
  // đầu / cuối được bỏ chữ AI nghe miễn phí (nhạc dạo, lời nói đầu MV)
  for (let j = 1; j <= m; j++) {
    S[j] = 0;
    T[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    S[i * W] = S[(i - 1) * W] + BO_LOI;
    T[i * W] = 1;
    for (let j = 1; j <= m; j++) {
      const sc = a[i - 1] === b[j - 1] ? KHOP_DAU : aKd[i - 1] === bKd[j - 1] ? KHOP_KHONG_DAU : SAI;
      let best = S[(i - 1) * W + j - 1] + sc;
      let t = 0;
      const up = S[(i - 1) * W + j] + BO_LOI;
      if (up > best) {
        best = up;
        t = 1;
      }
      const left = S[i * W + j - 1] + (i === n ? 0 : BO_NGHE); // cuối bài: chữ AI nghe thừa không bị trừ
      if (left > best) {
        best = left;
        t = 2;
      }
      S[i * W + j] = best;
      T[i * W + j] = t;
    }
  }
  const map = new Int32Array(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const t = T[i * W + j];
    if (t === 0) {
      if (aKd[i - 1] === bKd[j - 1]) map[i - 1] = j - 1;
      i--;
      j--;
    } else if (t === 1) i--;
    else j--;
  }
  return map;
}

/** Bỏ các mốc làm thứ tự giây đi ngược (giữ dãy tăng dài nhất). */
function tangDan(moc) {
  const n = moc.length;
  if (!n) return [];
  const len = new Array(n).fill(1);
  const prev = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) {
      if (moc[k].t < moc[i].t && len[k] + 1 > len[i]) {
        len[i] = len[k] + 1;
        prev[i] = k;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < n; i++) if (len[i] > len[best]) best = i;
  const out = [];
  for (let i = best; i >= 0; i = prev[i]) out.unshift(moc[i]);
  return out;
}

function khop(lines, words, opt = {}) {
  const minTiLe = opt.minTiLe != null ? opt.minTiLe : 0.3;
  const L = (lines || []).map(([t, x]) => ({ goc: t == null ? null : Number(t), text: x, tieng: tieng(x) }));
  const flat = [];
  L.forEach((ln, li) => ln.tieng.forEach((w, k) => flat.push({ w, li, k })));
  const W = (words || [])
    .map((x) => ({ t0: Number(x.t0), t1: Number(x.t1), w: tieng(x.w)[0] }))
    .filter((x) => x.w && Number.isFinite(x.t0));
  if (flat.length < 8 || W.length < 8) return null;
  const map = giong(flat.map((x) => x.w), W.map((x) => x.w));
  let trung = 0;
  for (const v of map) if (v >= 0) trung++;
  const tiLe = trung / flat.length;
  // mốc cho từng câu: chữ trùng đầu tiên trong câu, lùi lại theo số chữ đứng trước nó (~0,28 giây / chữ)
  const moc = [];
  let base = 0;
  L.forEach((ln, li) => {
    const n = ln.tieng.length;
    let first = -1;
    let cnt = 0;
    for (let k = 0; k < n; k++) {
      const v = map[base + k];
      if (v >= 0) {
        cnt++;
        if (first < 0) first = k;
      }
    }
    if (n && cnt >= Math.min(2, n) && cnt / n >= 0.4) {
      const t = W[map[base + first]].t0 - first * 280;
      moc.push({ li, t: Math.max(0, Math.round(t)) });
    }
    base += n;
  });
  const chac = tangDan(moc);
  if (tiLe < minTiLe || chac.length < Math.min(4, Math.max(2, Math.floor(L.length / 4)))) return { synced: null, tiLe, moc: chac.length };
  // nội suy câu không có mốc
  const t = new Array(L.length).fill(null);
  for (const m of chac) t[m.li] = m.t;
  const coGoc = L.every((x) => x.goc != null);
  const demChu = (a, b) => L.slice(a, b).reduce((s, x) => s + Math.max(1, x.tieng.length), 0);
  for (let i = 0; i < L.length; i++) {
    if (t[i] != null) continue;
    let a = i - 1;
    while (a >= 0 && t[a] == null) a--;
    let b = i + 1;
    while (b < L.length && t[b] == null) b++;
    if (a >= 0 && b < L.length) {
      // giữa 2 mốc
      if (coGoc && L[b].goc > L[a].goc) t[i] = t[a] + ((L[i].goc - L[a].goc) * (t[b] - t[a])) / (L[b].goc - L[a].goc);
      else t[i] = t[a] + ((t[b] - t[a]) * demChu(a, i)) / Math.max(1, demChu(a, b));
    } else if (a >= 0) {
      // sau mốc cuối
      t[i] = coGoc ? t[a] + (L[i].goc - L[a].goc) : t[a] + demChu(a, i) * 330;
    } else if (b < L.length) {
      // trước mốc đầu
      t[i] = coGoc ? t[b] - (L[b].goc - L[i].goc) : t[b] - demChu(i, b) * 330;
    }
    t[i] = Math.max(0, Math.round(t[i]));
  }
  // giữ thứ tự tăng dần
  for (let i = 1; i < t.length; i++) if (t[i] < t[i - 1]) t[i] = t[i - 1];
  return { synced: L.map((x, i) => [t[i], x.text]), tiLe, moc: chac.length };
}

module.exports = { khop, giong, tieng, boDau };
