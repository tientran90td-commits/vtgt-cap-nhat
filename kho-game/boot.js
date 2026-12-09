'use strict';
/*
 * KHỞI ĐỘNG APP: chọn bản mã mới nhất để chạy.
 *  - bản đi kèm file exe (thư mục này)
 *  - bản tải về khi bấm "Cập nhật app" (thư mục app-moi cạnh file exe)
 * Bản nào có số version.json lớn hơn thì chạy bản đó. Nhờ vậy cập nhật app không cần tải lại cả gói exe.
 */
const fs = require('fs');
const path = require('path');

const home = process.env.KHO_HOME || path.dirname(process.execPath);
const ver = (d) => {
  try {
    return Number(JSON.parse(fs.readFileSync(path.join(d, 'version.json'), 'utf8')).version) || 0;
  } catch (e) {
    return 0;
  }
};
const mine = __dirname;
const newer = path.join(home, 'app-moi');
const pick = fs.existsSync(path.join(newer, 'main.js')) && ver(newer) > ver(mine) ? newer : mine;
process.env.KHO_HOME = home;
require(path.join(pick, 'main.js'));
