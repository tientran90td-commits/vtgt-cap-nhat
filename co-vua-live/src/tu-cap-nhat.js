'use strict';
/*
 * TỰ CẬP NHẬT (module riêng): không cần bấm nút "Cập nhật" nữa.
 *  - 2 phút kiểm tra 1 lần xem trên GitHub có bản mới không.
 *  - Có bản mới: tự tải và thay file (data/ giữ nguyên). Chỉ đổi giao diện thì màn hình LIVE tự làm mới.
 *  - Đổi phần máy chủ thì phải mở lại game: chờ lúc không có ván đang đánh dở (tối đa 10 phút) rồi tự mở lại;
 *    ván đang chơi (resume.js) và hàng chờ nhạc (order-nhac) được giữ nguyên.
 *  - Tắt tự cập nhật: tạo file data/tat-tu-cap-nhat.txt (xóa file đó để bật lại).
 */
const fs = require('fs');
const path = require('path');
const updater = require('./updater');

const OFF_FILE = path.join(__dirname, '..', 'data', 'tat-tu-cap-nhat.txt');
const EVERY = 2 * 60 * 1000;
const MAX_WAIT = 10 * 60 * 1000;

function start(hub, log = () => {}) {
  let waitingSince = 0;
  async function tick() {
    if (fs.existsSync(OFF_FILE)) return;
    let r;
    try {
      r = await updater.check();
    } catch (e) {
      return; // mất mạng / GitHub lỗi: lần sau thử lại
    }
    if (!r || !r.hasNew) {
      waitingSince = 0;
      return;
    }
    const playing = hub && hub.match && hub.match.phase === 'playing';
    if (playing) {
      if (!waitingSince) {
        waitingSince = Date.now();
        log(`Có bản mới ${r.latest}: chờ hết ván đang đánh rồi tự cập nhật…`);
      }
      if (Date.now() - waitingSince < MAX_WAIT) return;
    }
    waitingSince = 0;
    try {
      await updater.applyAuto(log);
    } catch (e) {
      log('Tự cập nhật lỗi: ' + e.message);
    }
  }
  setTimeout(tick, 30 * 1000);
  setInterval(tick, EVERY);
  // đang chờ hết ván: kiểm tra thường xuyên hơn để cập nhật ngay khi ván xong
  setInterval(() => {
    if (waitingSince && hub && hub.match && hub.match.phase !== 'playing') tick();
  }, 15 * 1000);
}

module.exports = { start };
