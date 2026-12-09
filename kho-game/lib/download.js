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

/** Tải url về file; onProgress(phần trăm, số MB đã tải). */
async function download(url, file, onProgress) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!r.ok) throw new Error(r.status === 404 ? 'Chưa có gói tải (gói đang được đóng, thử lại sau vài phút).' : `Tải lỗi (HTTP ${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  let got = 0;
  let last = 0;
  const count = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length;
      const now = Date.now();
      if (onProgress && now - last > 300) {
        last = now;
        onProgress(total ? Math.round((got / total) * 100) : 0, Math.round(got / 1048576));
      }
      cb(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(r.body), count, fs.createWriteStream(file));
  if (total && got < total) throw new Error('Tải bị ngắt giữa chừng, bấm lại để tải tiếp.');
  if (onProgress) onProgress(100, Math.round(got / 1048576));
}

module.exports = { getJson, download };
