'use strict';
/* TẢI FILE từ Internet (theo dõi % tải) và đọc file JSON nhỏ (danh sách game, số phiên bản). */
const fs = require('fs');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

async function getJson(url) {
  const r = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/**
 * Tải url về file; onProgress(phần trăm, số MB đã tải, chữ mô tả tốc độ).
 * Tải 8 phần cùng lúc (8 đường) cho nhanh: tải từ GitHub về Việt Nam 1 đường thường chậm.
 * Máy chủ không cho tải từng phần thì tải 1 đường như cũ. Phần nào lỗi thì tự tải tiếp phần còn thiếu (tối đa 5 lần).
 */
async function download(url, file, onProgress) {
  const probe = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(30000) });
  if (probe.status === 404) throw new Error('Chưa có gói tải (gói đang được đóng, thử lại sau vài phút).');
  if (!probe.ok) throw new Error(`Tải lỗi (HTTP ${probe.status})`);
  const range = probe.status === 206 && /\/(\d+)/.exec(probe.headers.get('content-range') || '');
  try {
    await probe.body.cancel();
  } catch (e) {
    /* bỏ qua */
  }
  if (!range) return downloadOne(url, file, onProgress);
  const total = Number(range[1]);
  const direct = probe.url || url; // link thật sau khi chuyển hướng (đỡ 1 bước cho mỗi phần)
  const PARTS = total > 8 * 1048576 ? 8 : 1;
  const size = Math.ceil(total / PARTS);
  const fd = fs.openSync(file, 'w');
  let got = 0;
  let last = 0;
  const t0 = Date.now();
  const tell = (force) => {
    const now = Date.now();
    if (!onProgress || (!force && now - last < 400)) return;
    last = now;
    const sec = Math.max(0.5, (now - t0) / 1000);
    const speed = got / sec; // byte/giây
    const left = speed > 0 ? Math.round((total - got) / speed) : 0;
    const note = `${(speed / 1048576).toFixed(1)} MB/giây · còn khoảng ${left >= 60 ? Math.ceil(left / 60) + ' phút' : left + ' giây'}`;
    onProgress(Math.round((got / total) * 100), Math.round(got / 1048576), note, Math.round(total / 1048576));
  };
  async function part(i) {
    let pos = i * size;
    const end = Math.min(total, pos + size) - 1;
    for (let tries = 0; pos <= end; tries++) {
      if (tries > 5) throw new Error('Mạng chập chờn, tải không xong. Bấm lại để tải.');
      try {
        const link = tries < 2 ? direct : url; // link thật có hạn dùng: lỗi nhiều thì xin lại từ đầu
        const r = await fetch(link, { headers: { Range: `bytes=${pos}-${end}` }, signal: AbortSignal.timeout(20 * 60 * 1000) });
        if (r.status !== 206) throw new Error('HTTP ' + r.status);
        for await (const chunk of Readable.fromWeb(r.body)) {
          fs.writeSync(fd, chunk, 0, chunk.length, pos);
          pos += chunk.length;
          got += chunk.length;
          tell();
        }
      } catch (e) {
        await new Promise((res) => setTimeout(res, 1500));
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: PARTS }, (_, i) => part(i)));
  } finally {
    fs.closeSync(fd);
  }
  if (got < total) throw new Error('Tải bị ngắt giữa chừng, bấm lại để tải.');
  tell(true);
}

/** Tải 1 đường (khi máy chủ không cho tải từng phần). */
async function downloadOne(url, file, onProgress) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!r.ok) throw new Error(`Tải lỗi (HTTP ${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  let got = 0;
  let last = 0;
  const t0 = Date.now();
  const count = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length;
      const now = Date.now();
      if (onProgress && now - last > 400) {
        last = now;
        const speed = got / Math.max(0.5, (now - t0) / 1000);
        onProgress(total ? Math.round((got / total) * 100) : 0, Math.round(got / 1048576), `${(speed / 1048576).toFixed(1)} MB/giây`, Math.round(total / 1048576));
      }
      cb(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(r.body), count, fs.createWriteStream(file));
  if (total && got < total) throw new Error('Tải bị ngắt giữa chừng, bấm lại để tải tiếp.');
}

module.exports = { getJson, download };
