/* TỰ CẬP NHẬT: hỏi GitHub xem có bản mới không; có thì tải + cài đè ngay trong app (Java: Updater.java). Chỉ sửa mục cập nhật thì chỉ sửa file này. */
(function () {
  const $ = (id) => document.getElementById(id);
  const BASE = 'https://github.com/tientran90td-commits/vtgt-cap-nhat/releases/download/caro-tro-thu-apk/';
  const hasApp = !!window.AndroidUpdate;
  let remote = null; // {versionCode, versionName, notes} khi có bản mới
  let busy = false;

  // lấy chữ qua cầu nối Java (không bị CORS); dùng dãy số riêng để không đụng cầu nối của tab Nối game
  const waits = {};
  let uid = 900000;
  if (window.AndroidNet) {
    const prev = window.__netDone;
    window.__netDone = (id, status, text) => {
      const f = waits[id];
      if (f) { delete waits[id]; f({ status, text }); } else if (prev) prev(id, status, text);
    };
  }
  function getText(url) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('quá thời gian chờ')), 20000);
      const done = (r) => { clearTimeout(timer); resolve(r); };
      if (window.AndroidNet) { const id = ++uid; waits[id] = done; try { window.AndroidNet.get(id, url); } catch (e) { clearTimeout(timer); reject(e); } return; }
      fetch(url, { cache: 'no-store' }).then(async (r) => done({ status: r.status, text: await r.text() })).catch((e) => { clearTimeout(timer); reject(e); });
    });
  }

  const say = (t) => { $('upOut').textContent = t; };
  const label = () => {
    const mine = hasApp ? AndroidUpdate.versionName() : '';
    $('lkUpdate').textContent = remote ? '⬆ Cập nhật lên ' + remote.versionName : '🔄 Kiểm tra cập nhật' + (mine ? ' (đang ' + mine + ')' : '');
    $('lkUpdate').classList.toggle('primary', !!remote);
  };

  async function check(quiet) {
    if (!hasApp) { if (!quiet) say('Chỉ cập nhật được khi dùng trong app Caro Trợ Thủ trên điện thoại.'); return; }
    if (!quiet) say('Đang kiểm tra…');
    try {
      const r = await getText(BASE + 'version.json');
      if (r.status !== 200) throw new Error('mã ' + r.status);
      const v = JSON.parse(r.text);
      if (v.versionCode > AndroidUpdate.versionCode()) {
        remote = v;
        say('Có bản mới ' + v.versionName + (v.notes ? ': ' + v.notes : '') + '. Bấm nút để cập nhật.');
      } else {
        remote = null;
        if (!quiet) say('Bạn đang dùng bản mới nhất (' + AndroidUpdate.versionName() + ').');
      }
    } catch (e) {
      if (!quiet) say('Không kiểm tra được bản mới (' + e.message + '). Kiểm tra điện thoại có mạng không.');
    }
    label();
  }

  function install() {
    if (busy) return;
    if (AndroidUpdate.canInstall() !== 'ok') {
      say('Android cần bạn bật "Cho phép từ nguồn này" cho app Caro Trợ Thủ. Bật xong quay lại app, bấm nút cập nhật lần nữa.');
      return;
    }
    busy = true;
    $('lkUpdate').disabled = true;
    say('Đang tải bản ' + remote.versionName + '… 0%');
    AndroidUpdate.start(BASE + 'CaroTroThu.apk');
  }

  window.__updEvt = (kind, val) => {
    if (kind === 'prog') say('Đang tải bản ' + (remote ? remote.versionName : 'mới') + '… ' + val + '%');
    else if (kind === 'installing') say('Tải xong, đang chuẩn bị cài…');
    else if (kind === 'confirm') say('Android hỏi xác nhận: bấm "Cập nhật" / "Cài đặt". Xong app tự mở lại bản mới.');
    else if (kind === 'done') say('Cập nhật xong.');
    else if (kind === 'err') { busy = false; $('lkUpdate').disabled = false; say('Lỗi: ' + val); }
    if (kind === 'confirm' || kind === 'done') { busy = false; $('lkUpdate').disabled = false; }
  };

  function bind() {
    $('lkUpdate').onclick = () => { if (remote) install(); else check(false); };
    label();
    // tự hỏi 1 lần sau khi mở app (nhẹ, im lặng nếu không có gì mới)
    setTimeout(() => check(true), 4000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();
})();
