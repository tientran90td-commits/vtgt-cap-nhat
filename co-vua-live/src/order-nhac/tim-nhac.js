'use strict';
/*
 * TỰ TÌM NHẠC + LỜI (module riêng của Order nhạc).
 *  - timVideo: tìm bài trên YouTube, lấy video đầu tiên (mã video, tên, độ dài) để mở thẳng vào bài.
 *    Đọc từ trang tìm kiếm của YouTube: nếu YouTube đổi giao diện mà không đọc được thì game quay về mở trang tìm kiếm.
 *  - timLoi: tìm lời trên LRCLIB (kho lời miễn phí, có lời chạy theo giây nếu có).
 * Kết quả nhớ tạm theo tên bài để không tìm lại.
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const cacheVideo = new Map();
const cacheLoi = new Map();

function remember(map, k, v) {
  if (map.size > 300) map.delete(map.keys().next().value);
  map.set(k, v);
  return v;
}

function secs(t) {
  const p = String(t || '').split(':').map(Number);
  if (!p.length || p.some((x) => !Number.isFinite(x))) return 0;
  return p.reduce((a, x) => a * 60 + x, 0);
}

/** Video đầu tiên { id, title, sec, alts:[{id,title,sec}...] } hoặc null. alts = các video dự phòng (video bị chặn nhúng thì phát cái sau). */
async function timVideo(query) {
  const k = String(query).toLowerCase();
  if (cacheVideo.has(k)) return cacheVideo.get(k);
  const url = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) + '&sp=EgIQAQ%253D%253D';
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'vi,en;q=0.8' }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('YouTube trả lỗi ' + r.status);
  const html = await r.text();
  const list = [];
  let from = 0;
  while (list.length < 6) {
    const i = html.indexOf('"videoRenderer":{"videoId":"', from);
    if (i < 0) break;
    from = i + 30;
    const part = html.slice(i, i + 6000);
    const id = (/"videoId":"([\w-]{11})"/.exec(part) || [])[1];
    if (!id || list.some((v) => v.id === id)) continue;
    let title = (/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(part) || [])[1] || '';
    try {
      title = JSON.parse('"' + title + '"');
    } catch (e) {
      /* giữ nguyên */
    }
    const len = (/"lengthText":\{.{0,400}?"simpleText":"([\d:]+)"/.exec(part) || [])[1];
    const sec = secs(len);
    if (sec && sec > 15 * 60) continue; // bỏ video quá dài (tổng hợp nhiều bài)
    list.push({ id, title: title.slice(0, 120), sec });
  }
  if (!list.length) return null;
  return remember(cacheVideo, k, { ...list[0], alts: list.slice(1) });
}

/** Bỏ chữ remix / lofi / cover... để tìm đúng lời bài gốc. */
function cleanForLyric(q) {
  return String(q)
    .replace(/\b(remix|lofi|lo-fi|cover|live|karaoke|beat|speed ?up|sped ?up|slowed|reverb|ver\.?|version|official|mv|tiktok|nhạc trẻ|edm|house|vinahouse)\b/gi, ' ')
    .replace(/[()[\]|]/g, ' ')
    .replace(/\s+-\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Chữ thường, bỏ dấu, chỉ còn chữ + số (để so tên bài). */
function words(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}

/** Tên bài trong kho lời có khớp với tên người xem gõ không (>= 80% chữ của tên bài có trong câu order). */
function sameSong(query, trackName) {
  const q = new Set(words(query));
  const t = words(trackName);
  if (!t.length) return false;
  return t.filter((w) => q.has(w)).length / t.length >= 0.8;
}

function parseLrc(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/.exec(line.trim());
    if (m) out.push([Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000), m[3].slice(0, 120)]);
  }
  return out.length ? out : null;
}

/**
 * Lời bài: { synced:[[ms, câu]...] | null, plain: 'câu\ncâu' | '', name, note } hoặc null.
 *  - Chỉ nhận lời của ĐÚNG bài (tên bài khớp câu order), không đúng thì thôi (thà không có lời còn hơn lời bài khác).
 *  - Lời chạy theo giây chỉ dùng khi độ dài bản lời gần bằng độ dài video (lệch <= 6 giây). Bản remix / speed up
 *    dài ngắn khác bản gốc -> không chạy theo giây (vì sẽ lệch tiếng hát), chỉ hiện lời thường.
 * sec = độ dài video đang phát (0 nếu chưa biết).
 */
async function timLoi(query, sec = 0) {
  const q = cleanForLyric(query);
  const k = q.toLowerCase() + '|' + Math.round(sec || 0);
  if (cacheLoi.has(k)) return cacheLoi.get(k);
  const r = await fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(q), {
    headers: { 'User-Agent': 'CoVuaLIVE/1.0 (order nhac)' },
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw new Error('Kho lời trả lỗi ' + r.status);
  const list = await r.json();
  const ok = (Array.isArray(list) ? list : []).filter((x) => !x.instrumental && (x.syncedLyrics || x.plainLyrics) && sameSong(q, x.trackName));
  if (!ok.length) return remember(cacheLoi, k, null);
  const diff = (x) => (sec && x.duration ? Math.abs(Number(x.duration) - sec) : 999);
  let pick = null;
  let synced = null;
  if (sec) {
    const withTime = ok.filter((x) => x.syncedLyrics && diff(x) <= 6).sort((a, b) => diff(a) - diff(b));
    if (withTime.length) {
      pick = withTime[0];
      synced = parseLrc(pick.syncedLyrics);
    }
  }
  if (!pick) pick = ok.find((x) => x.plainLyrics) || ok[0];
  let plain = String(pick.plainLyrics || '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  if (!plain && pick.syncedLyrics) plain = (parseLrc(pick.syncedLyrics) || []).map((x) => x[1]).filter(Boolean).join('\n');
  return remember(cacheLoi, k, {
    synced,
    plain: plain.slice(0, 5000),
    name: `${pick.trackName || ''} - ${pick.artistName || ''}`.slice(0, 120),
    note: synced ? '' : sec ? 'Bản nhạc này dài ngắn khác bản lời (remix / cover…): lời chạy ước lượng' : '',
  });
}

module.exports = { timVideo, timLoi, cleanForLyric, sameSong };
