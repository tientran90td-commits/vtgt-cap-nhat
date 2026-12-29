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

/** Danh sách video tìm được trên YouTube [{id,title,sec}] (nhớ tạm theo câu tìm). */
async function videoList(query) {
  const k = String(query).toLowerCase();
  if (cacheVideo.has(k)) return cacheVideo.get(k);
  const url = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) + '&sp=EgIQAQ%253D%253D';
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'vi,en;q=0.8' }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('YouTube trả lỗi ' + r.status);
  const html = await r.text();
  const list = [];
  let from = 0;
  while (list.length < 12) {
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
    let kenh = (/"(?:ownerText|longBylineText)":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(part) || [])[1] || '';
    try {
      kenh = JSON.parse('"' + kenh + '"');
    } catch (e) {
      /* giữ nguyên */
    }
    list.push({ id, title: title.slice(0, 120), sec, kenh: kenh.slice(0, 80) });
  }
  return remember(cacheVideo, k, list);
}

// chữ trong tên video cho thấy KHÔNG phải bản gốc (trừ khi người xem tự gõ chữ đó)
const NOT_ORIGINAL = ['live', 'concert', 'show', 'liveshow', 'fancam', 'cover', 'karaoke', 'beat', 'instrumental', 'remix', 'lofi', 'speed', 'sped', 'slowed', 'reverb', 'reaction', 'mashup', 'lien khuc', 'tong hop', 'playlist', 'acoustic', 'piano', 'guitar', 'ver', 'version', 'tiktok', '1 hour', '1 gio', 'nightcore', 'remake', 'parody', 'tap', 'hat lai', 'the voice', 'idol', 'got talent', 'sing my song', 'rap viet', 'stage', 'performance', 'tour'];
const ORIGINAL = ['official', 'mv', 'm v', 'audio', 'lyric', 'lyrics', 'video lyrics', 'official music video'];

function hasPhrase(wordsArr, phrase) {
  const p = phrase.split(' ');
  for (let i = 0; i + p.length <= wordsArr.length; i++) if (p.every((w, j) => wordsArr[i + j] === w)) return true;
  return false;
}

/**
 * Chọn video BẢN GỐC: tránh bản live / concert / cover / remix... (trừ khi người xem gõ chữ đó),
 * ưu tiên "Official / MV / Audio / Lyrics", và nếu biết độ dài bản lời trong kho lời thì ưu tiên video dài đúng bằng đó
 * (bản gốc dài đúng như bản lời -> lời chạy khớp tiếng hát).
 * Trả về { id, title, sec, alts:[...] } hoặc null.
 */
async function timVideo(query, lyricDurs = []) {
  const list = await videoList(query);
  if (!list.length) return null;
  const qw = words(query);
  const scored = list.map((v, rank) => {
    const tw = words(v.title);
    let score = -rank * 2; // YouTube xếp trên thì nhỉnh hơn chút
    let bad = false;
    for (const ph of NOT_ORIGINAL) if (hasPhrase(tw, ph) && !hasPhrase(qw, ph)) {
      score -= 40;
      bad = true;
    }
    for (const ph of ORIGINAL) if (hasPhrase(tw, ph)) score += 8;
    if (!bad && lyricDurs.length) {
      const ds = lyricDurs.map((x) => (typeof x === 'number' ? { sec: x, artist: '' } : x));
      const nhieuCaSi = new Set(ds.map((x) => khoaCaSi(x.artist))).size > 1;
      const dungCaSi = ds.filter((x) => x.artist && coCaSi(x.artist, chuVideo(v), query));
      if (dungCaSi.length) score += 15; // video đúng ca sĩ có trong kho lời
      // bài trùng tên nhiều ca sĩ: chỉ tin độ dài của bản lời đúng ca sĩ video này
      const xet = nhieuCaSi ? dungCaSi : ds;
      if (v.sec && xet.length) {
        const d = Math.min(...xet.map((x) => Math.abs(x.sec - v.sec)));
        if (d <= 3) score += 60;
        else if (d <= 8) score += 25;
      }
    }
    return { v, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored.map((x) => x.v);
  return { ...best[0], alts: best.slice(1, 6) };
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

/**
 * CA SĨ: nhiều bài Việt TRÙNG TÊN (vd "Không Buông" có nhiều ca sĩ hát bài khác nhau).
 * Kho lời ghi ca sĩ -> dò tên ca sĩ đó trong tên video / tên kênh / câu order để biết lời có đúng bài đang phát không.
 */
function caSi(artistName) {
  return String(artistName || '')
    .split(/\s*(?:,|&|\/|;|\+|\bx\b|\bft\.?|\bfeat\.?|\bvs\.?|\bvới\b|\bwith\b)\s*/i)
    .map((a) => words(a))
    .filter((w) => w.length && w.join('').length >= 2);
}
function khoaCaSi(artistName) {
  return caSi(artistName).map((a) => a.join(' ')).sort().join('|');
}
/** Có thấy tên (1 trong các) ca sĩ của bản lời trong các chữ cho trước không. */
function coCaSi(artistName, ...texts) {
  const tw = words(texts.filter(Boolean).join(' '));
  return caSi(artistName).some((a) => hasPhrase(tw, a.join(' ')));
}
/** Chữ để dò ca sĩ của 1 video: tên video + tên kênh. */
function chuVideo(v) {
  return v ? `${v.title || ''} ${v.kenh || ''}` : '';
}

/**
 * Làm sạch 1 câu lời: kho lời có bài kèm "mã karaoke" (vd "{agent:v1}", "<00:12.34>", hay cả dòng
 * "<Con:53.410:53.873|thuyền:53.873:54.337|...>" ghi giờ từng chữ) -> bỏ hết, chỉ giữ chữ để hát.
 * Trả về null nếu cả dòng chỉ là mã (bỏ dòng đó).
 */
function cleanLine(t) {
  let x = String(t || '');
  if (/[^\s|<>:]+:\d+(?:\.\d+)?:\d+(?:\.\d+)?\|/.test(x) || /^\s*<[^>]*\|[^>]*>?\s*$/.test(x)) return null; // dòng giờ từng chữ
  x = x.replace(/\{[^}]*\}/g, ' ') // {agent:v1}
    .replace(/<\d+:\d+(?:\.\d+)?>/g, ' ') // <00:12.34>
    .replace(/\[\d+:\d+(?:\.\d+)?\]/g, ' ') // [00:12.34] còn sót
    .replace(/^\s*(v\d+|bg|f|m|d)\s*:\s*/i, '') // nhãn người hát "v1:", "bg:"
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (/[<>|{}]/.test(x) && /\d+\.\d+/.test(x)) return null; // còn sót mã giờ
  return x.slice(0, 120);
}

function parseLrc(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const t = cleanLine(m[3]);
    if (t === null) continue;
    out.push([Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000), t]);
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
/** Các bản lời ĐÚNG tên bài trong kho lời (để biết độ dài bản gốc + chọn lời). */
async function loiList(query) {
  const q = cleanForLyric(query);
  const k = 'raw|' + q.toLowerCase();
  if (cacheLoi.has(k)) return cacheLoi.get(k);
  const r = await fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(q), {
    headers: { 'User-Agent': 'CoVuaLIVE/1.0 (order nhac)' },
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw new Error('Kho lời trả lỗi ' + r.status);
  const list = await r.json();
  let ok = (Array.isArray(list) ? list : []).filter((x) => !x.instrumental && (x.syncedLyrics || x.plainLyrics) && sameSong(q, x.trackName));
  // không thấy: tìm lại chỉ bằng tên bài (bỏ phần ca sĩ gõ sai / ký hiệu lạ)
  const title = q.split(' - ')[0].trim();
  if (!ok.length && title && title !== q) {
    const r2 = await fetch('https://lrclib.net/api/search?track_name=' + encodeURIComponent(title), { headers: { 'User-Agent': 'CoVuaLIVE/1.0 (order nhac)' }, signal: AbortSignal.timeout(9000) }).catch(() => null);
    const l2 = r2 && r2.ok ? await r2.json().catch(() => []) : [];
    // tìm lỏng (có thể trùng tên bài của ca sĩ khác) -> đánh dấu, chỉ dùng khi độ dài khớp video
    ok = (Array.isArray(l2) ? l2 : []).filter((x) => !x.instrumental && x.syncedLyrics && sameSong(title, x.trackName)).map((x) => ({ ...x, loose: true }));
  }
  return remember(cacheLoi, k, ok);
}

/** Độ dài (giây) các bản lời đúng bài - để chọn video bản gốc. */
async function loiDurations(query) {
  const ok = await loiList(query);
  const out = [];
  for (const x of ok) {
    if (x.loose || !x.syncedLyrics || !x.duration) continue;
    const d = { sec: Math.round(Number(x.duration)), artist: x.artistName || '' };
    if (!out.some((o) => o.sec === d.sec && o.artist === d.artist)) out.push(d);
  }
  return out;
}

/**
 * BÙ LỆCH THEO ĐỘ DÀI: video dài hơn bản lời trong kho thường là do MV có đoạn mở đầu (nhạc dạo, cảnh phim) dài hơn
 * -> cho lời chạy chậm lại đúng phần chênh đó (video ngắn hơn thì cho lời chạy sớm hơn). Lệch dưới 1 giây thì thôi.
 * Chỉ là ước đoán: bài nào vẫn lệch thì chủ phòng chỉnh bằng nút lời nhanh / chậm trong bảng điều khiển.
 */
const LECH_TOI_DA = 12; // giây: chênh độ dài tối đa còn dùng lời chạy theo giây (có bù)
function buLech(videoSec, loiSec) {
  const d = Math.round((Number(videoSec) - Number(loiSec)) * 1000);
  return Number.isFinite(d) && Math.abs(d) >= 1000 ? d : 0;
}

async function timLoi(query, sec = 0, video = null) {
  const q = cleanForLyric(query);
  const k = q.toLowerCase() + '|' + Math.round(sec || 0) + '|' + ((video && video.id) || '');
  if (cacheLoi.has(k)) return cacheLoi.get(k);
  const diff = (x) => (sec && x.duration ? Math.abs(Number(x.duration) - sec) : 999);
  let ok = (await loiList(query)).filter((x) => !x.loose || diff(x) <= 6);
  // bài trùng tên của nhiều ca sĩ: chỉ lấy lời của đúng ca sĩ (thấy trong tên video / tên kênh / câu order).
  // Không biết chắc là ca sĩ nào -> không lấy lời kho (để thử phụ đề của chính video), tránh hiện lời bài khác.
  const dung = ok.filter((x) => x.artistName && coCaSi(x.artistName, chuVideo(video), query));
  if (dung.length) ok = dung;
  else if (new Set(ok.map((x) => khoaCaSi(x.artistName))).size > 1) ok = [];
  if (!ok.length) return remember(cacheLoi, k, null);
  let pick = null;
  let synced = null;
  let bu = 0;
  if (sec) {
    const withTime = ok.filter((x) => x.syncedLyrics && diff(x) <= (x.loose ? 6 : LECH_TOI_DA)).sort((a, b) => diff(a) - diff(b));
    if (withTime.length) {
      pick = withTime[0];
      synced = parseLrc(pick.syncedLyrics);
      bu = synced ? buLech(sec, pick.duration) : 0;
      if (bu) synced = synced.map(([t, x]) => [Math.max(0, t + bu), x]);
    }
  }
  if (!pick) pick = ok.find((x) => x.plainLyrics) || ok[0];
  let plain = String(pick.plainLyrics || '').split('\n').map((l) => cleanLine(l)).filter(Boolean).join('\n');
  if (!plain && pick.syncedLyrics) plain = (parseLrc(pick.syncedLyrics) || []).map((x) => x[1]).filter(Boolean).join('\n');
  return remember(cacheLoi, k, {
    synced,
    plain: plain.slice(0, 5000),
    name: (`${pick.trackName || ''} - ${pick.artistName || ''}`.slice(0, 110) + (bu ? ` (bù ${bu > 0 ? '+' : ''}${(bu / 1000).toFixed(1)} giây)` : '')),
    bu,
    note: synced ? '' : sec ? 'Bản nhạc này dài ngắn khác bản lời (remix / cover…): lời chạy ước lượng' : '',
  });
}

/** HTML trang video YouTube (nhớ tạm vài trang, dùng chung cho phụ đề / thông tin / bài đề xuất). */
const cacheTrang = new Map();
async function trangVideo(videoId) {
  if (cacheTrang.has(videoId)) return cacheTrang.get(videoId);
  const r = await fetch('https://www.youtube.com/watch?v=' + videoId + '&hl=vi', { headers: { 'User-Agent': UA, 'Accept-Language': 'vi,en;q=0.8' }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('YouTube trả lỗi ' + r.status);
  const html = await r.text();
  if (cacheTrang.size > 20) cacheTrang.delete(cacheTrang.keys().next().value);
  cacheTrang.set(videoId, html);
  return html;
}

/**
 * Thông tin video để lọc bài: từ khóa (thẻ) + mô tả do kênh ghi, video có bị YouTube đánh dấu không hợp gia đình / giới hạn tuổi.
 * Trả về { text, familySafe, ageLimit } (text = tên kênh + thẻ + mô tả).
 */
async function timThongTin(videoId) {
  if (!/^[\w-]{11}$/.test(String(videoId || ''))) return null;
  const html = await trangVideo(videoId);
  const kw = /"keywords":(\[[^\]]*\])/.exec(html);
  let keywords = [];
  try {
    keywords = kw ? JSON.parse(kw[1]) : [];
  } catch (e) {
    /* bỏ qua */
  }
  let desc = (/"shortDescription":"((?:[^"\\]|\\.)*)"/.exec(html) || [])[1] || '';
  try {
    desc = JSON.parse('"' + desc + '"');
  } catch (e) {
    /* giữ nguyên */
  }
  const author = (/"author":"((?:[^"\\]|\\.)*)"/.exec(html) || [])[1] || '';
  return {
    text: [author, keywords.join(', '), desc.slice(0, 1500)].join('\n'),
    familySafe: !/"isFamilySafe":false/.test(html),
    ageLimit: /AGE_VERIFICATION_REQUIRED|"reason":"[^"]*(age|tuổi)/i.test(html),
  };
}

/**
 * Phụ đề lời bài hát có sẵn trong video YouTube (nhiều MV Việt có). Ưu tiên phụ đề do kênh làm (tiếng Việt),
 * không có mới dùng phụ đề tự động. Trả về { synced:[[ms, câu]...], plain:'', name, note } hoặc null.
 * Lấy từ trang video của YouTube: YouTube đổi cách làm thì có thể không lấy được (khi đó coi như không có lời).
 */
const cachePhuDe = new Map();
async function timPhuDe(videoId, chiThuCong = false) {
  if (!/^[\w-]{11}$/.test(String(videoId || ''))) return null;
  const ck = videoId + (chiThuCong ? '|tay' : '');
  if (cachePhuDe.has(ck)) return cachePhuDe.get(ck);
  const r = await timPhuDe0(videoId, chiThuCong);
  return remember(cachePhuDe, ck, r);
}
async function timPhuDe0(videoId, chiThuCong) {
  const html = await trangVideo(videoId);
  const m = /"captionTracks":(\[.*?\])\s*,\s*"audioTracks"/.exec(html) || /"captionTracks":(\[.*?\])/.exec(html);
  if (!m) return null;
  let tracks = [];
  try {
    tracks = JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
  const manual = tracks.filter((t) => t.kind !== 'asr');
  const pick = chiThuCong
    ? manual.find((t) => /^vi/.test(t.languageCode)) || null // chỉ phụ đề tiếng Việt kênh tự làm (khớp đúng video này)
    : manual.find((t) => /^vi/.test(t.languageCode)) || manual[0] || tracks.find((t) => /^vi/.test(t.languageCode)) || null;
  if (!pick || !pick.baseUrl) return null;
  const url = String(pick.baseUrl).replace(/\\u0026/g, '&') + '&fmt=json3';
  const r2 = await fetch(url.startsWith('http') ? url : 'https://www.youtube.com' + url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(9000) });
  if (!r2.ok) throw new Error('Phụ đề trả lỗi ' + r2.status);
  const txt = await r2.text();
  if (!txt.trim()) return null;
  let data;
  try {
    data = JSON.parse(txt);
  } catch (e) {
    return null;
  }
  const synced = [];
  for (const ev of data.events || []) {
    if (!ev.segs) continue;
    const line = cleanLine(ev.segs.map((x) => x.utf8 || '').join('').replace(/\n/g, ' ').replace(/[♪♫]/g, ' '));
    if (!line) continue;
    if (synced.length && synced[synced.length - 1][1] === line) continue;
    synced.push([Math.round(Number(ev.tStartMs) || 0), line]);
  }
  if (synced.length < 4) return null;
  return { synced, plain: '', name: 'Phụ đề YouTube', note: pick.kind === 'asr' ? 'Phụ đề tự động của YouTube (có thể sai chữ)' : '' };
}

/**
 * Bài không có trong kho lời: thử phụ đề lời của video đang chọn, rồi các bản khác của bài (bỏ bản live/cover...),
 * rồi tìm thêm "<tên bài> lyrics". Trả về { video, loi } của bản đầu tiên có phụ đề lời, hoặc null.
 */
async function timBanCoLoi(song, video) {
  const tried = new Set();
  const tryList = async (list) => {
    for (const v of list) {
      if (!v || !v.id || tried.has(v.id) || tried.size >= 6) continue;
      tried.add(v.id);
      const loi = await timPhuDe(v.id).catch(() => null);
      if (loi) return { video: { id: v.id, title: v.title || '', sec: v.sec || 0 }, loi };
    }
    return null;
  };
  const first = await tryList([video, ...((video && video.alts) || []).slice(0, 2)]);
  if (first) return first;
  const more = await timVideo(song + ' lyrics').catch(() => null);
  return more ? tryList([more, ...(more.alts || []).slice(0, 2)]) : null;
}

/**
 * Video YouTube đề xuất phát tiếp (cột "tiếp theo" bên phải trang video). Trả về [{id, title, sec}].
 * Đọc từ trang video: YouTube đổi giao diện thì có thể không đọc được (trả về []).
 */
async function timGoiY(videoId) {
  if (!/^[\w-]{11}$/.test(String(videoId || ''))) return [];
  const html = await trangVideo(videoId);
  const out = [];
  const seen = new Set([videoId]);
  const add = (id, title, len) => {
    if (!id || seen.has(id) || !title) return;
    seen.add(id);
    try {
      title = JSON.parse('"' + title + '"');
    } catch (e) {
      /* giữ nguyên */
    }
    out.push({ id, title: String(title).slice(0, 120), sec: secs(len) });
  };
  // kiểu cũ: compactVideoRenderer
  let from = 0;
  while (out.length < 25) {
    const i = html.indexOf('"compactVideoRenderer":{"videoId":"', from);
    if (i < 0) break;
    from = i + 30;
    const part = html.slice(i, i + 5000);
    const id = (/"videoId":"([\w-]{11})"/.exec(part) || [])[1];
    const title = (/"title":\{(?:"accessibility":\{.*?\},)?"simpleText":"((?:[^"\\]|\\.)*)"/.exec(part) || /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(part) || [])[1];
    const len = (/"lengthText":\{.{0,400}?"simpleText":"([\d:]+)"/.exec(part) || [])[1];
    add(id, title, len);
  }
  // kiểu mới: lockupViewModel (chỉ lấy video, bỏ danh sách phát / mix)
  from = 0;
  while (out.length < 25) {
    const i = html.indexOf('"lockupViewModel":{', from);
    if (i < 0) break;
    from = i + 20;
    const part = html.slice(i, i + 8000);
    if (!/"contentType":"LOCKUP_CONTENT_TYPE_VIDEO"/.test(part.slice(0, 3000)) && /"contentType":"LOCKUP_CONTENT_TYPE_(PLAYLIST|PODCAST)/.test(part.slice(0, 3000))) continue;
    const id = (/"contentId":"([\w-]{11})"/.exec(part) || [])[1];
    const title = (/"lockupMetadataViewModel":\{"title":\{"content":"((?:[^"\\]|\\.)*)"/.exec(part) || [])[1];
    const len = (/"text":"(\d{1,2}:\d{2}(?::\d{2})?)"/.exec(part) || [])[1];
    add(id, title, len);
  }
  return out;
}

/** Tên video -> tên bài để tìm lời: bỏ phần sau dấu | hoặc trong ngoặc, bỏ "Official MV"... */
function tenBaiTuVideo(title) {
  let t = String(title || '').split('|')[0];
  t = t.replace(/[([【].*?[)\]】]/g, ' ').replace(/\b(official|music video|mv|m\/v|lyrics?|audio|visualizer|video)\b/gi, ' ');
  return t.replace(/\s{2,}/g, ' ').replace(/^[\s\-–]+|[\s\-–]+$/g, '').trim().slice(0, 80);
}

/** Tên video có phải bản live / cover / karaoke... (không phải bản gốc) không. */
function khongPhaiBanGoc(title) {
  const tw = words(title);
  return NOT_ORIGINAL.some((ph) => hasPhrase(tw, ph));
}

module.exports = { buLech, caSi, coCaSi, khoaCaSi, videoList, timThongTin, timGoiY, tenBaiTuVideo, khongPhaiBanGoc, timBanCoLoi, timPhuDe, timVideo, timLoi, loiDurations, cleanForLyric, sameSong, cleanLine, parseLrc };
