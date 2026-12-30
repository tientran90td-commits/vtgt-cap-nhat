'use strict';
/*
 * KHÔNG NHỚ NGƯỜI XEM (chủ phòng tắt "nhớ người quen" từ bản 118).
 * Thay cho nho.js: cùng tên hàm nhưng không ghi gì, không chào kiểu "khách quen quay lại".
 * Chào người mới vào phòng vẫn do commentator.js làm như cũ (chào cả nhóm, không cần nhớ).
 * Lần đầu chạy: xóa sổ nhớ cũ data/nho-nguoi-xem.json.
 */
const fs = require('fs');

class KhongNho {
  constructor(file, log = () => {}) {
    try {
      if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
        log('MC ảo: đã xóa sổ nhớ người xem cũ (' + file + ')');
      }
    } catch (e) {
      /* bỏ qua */
    }
  }
  seen() {
    return { newVisit: false };
  }
  welcomeBack() {
    return null;
  }
  chat() {}
  gift() {}
  note() {}
  lineFor() {
    return '';
  }
  count() {
    return 0;
  }
  clear() {}
}

module.exports = { KhongNho };
