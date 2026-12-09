'use strict';
/*
 * GIẢI NÉN FILE ZIP bằng Node thuần (không cần chương trình ngoài). Hỗ trợ zip thường (nén deflate hoặc không nén),
 * đủ cho các gói game do GitHub Actions đóng. Giải nén từng file để không tốn nhiều bộ nhớ.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = fs.readSync(fd, b, off, len - off, pos + off);
    if (!n) throw new Error('File zip bị thiếu (tải chưa xong?)');
    off += n;
  }
  return b;
}

/** Giải nén zipFile vào thư mục dest. onProgress(đã xong, tổng số file). */
async function unzip(zipFile, dest, onProgress) {
  const fd = fs.openSync(zipFile, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Không phải file zip hợp lệ');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    const cd = readAt(fd, cdOff, cdSize);
    const root = path.resolve(dest);
    fs.mkdirSync(root, { recursive: true });
    let p = 0;
    for (let k = 0; k < count; k++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('Mục lục zip hỏng');
      const method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commLen = cd.readUInt16LE(p + 32);
      const local = cd.readUInt32LE(p + 42);
      const name = cd.slice(p + 46, p + 46 + nameLen).toString('utf8');
      p += 46 + nameLen + extraLen + commLen;
      const out = path.resolve(root, name);
      if (out !== root && !out.startsWith(root + path.sep)) throw new Error('Tên file trong zip không an toàn: ' + name);
      if (name.endsWith('/')) {
        fs.mkdirSync(out, { recursive: true });
        continue;
      }
      const lh = readAt(fd, local, 30);
      const start = local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      await new Promise((resolve, reject) => {
        const src = csize ? fs.createReadStream(null, { fd, start, end: start + csize - 1, autoClose: false }) : null;
        const dst = fs.createWriteStream(out);
        dst.on('error', reject);
        dst.on('finish', resolve);
        if (!src) return dst.end();
        src.on('error', reject);
        if (method === 8) {
          const inf = zlib.createInflateRaw();
          inf.on('error', reject);
          src.pipe(inf).pipe(dst);
        } else if (method === 0) src.pipe(dst);
        else reject(new Error('Kiểu nén chưa hỗ trợ: ' + method));
      });
      if (onProgress) onProgress(k + 1, count);
    }
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { unzip };
