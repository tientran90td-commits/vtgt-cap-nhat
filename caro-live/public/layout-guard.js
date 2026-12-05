/*
 * CHỐNG LỆCH KHUNG MÀN HÌNH LIVE.
 * Lỗi "lâu lâu game bị lệch 1 góc": hình bị phóng to + dịch sang 1 phía. Thường do lỡ CHỤM 2 NGÓN trên touchpad,
 * giữ Ctrl + lăn chuột, Ctrl + "+/-", hoặc trang bị cuộn lệch. Kiểu phóng to chụm ngón không đổi kích thước khung
 * nên game không tự biết để canh lại.
 * File này: (1) chặn mọi kiểu phóng to trên màn hình LIVE, (2) mỗi giây kiểm tra: trang bị cuộn lệch -> đưa về 0,
 * kích thước cửa sổ đổi mà chưa canh lại -> canh lại.
 */
export function guardLayout(applyLayout) {
  // chụm ngón trên touchpad = sự kiện lăn chuột có ctrlKey; Ctrl + lăn chuột cũng vậy
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  // Ctrl + "+", "-", "0" (phóng to / thu nhỏ / về 100%)
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && ['+', '=', '-', '_', '0'].includes(e.key)) e.preventDefault();
  });
  // cử chỉ chụm ngón trên màn hình cảm ứng / Safari
  for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });

  let lastW = window.innerWidth;
  let lastH = window.innerHeight;
  setInterval(() => {
    const se = document.scrollingElement || document.documentElement;
    if (window.scrollX || window.scrollY || se.scrollLeft || se.scrollTop || document.body.scrollLeft || document.body.scrollTop) {
      window.scrollTo(0, 0);
      se.scrollLeft = se.scrollTop = 0;
      document.body.scrollLeft = document.body.scrollTop = 0;
    }
    if (window.innerWidth !== lastW || window.innerHeight !== lastH) {
      lastW = window.innerWidth;
      lastH = window.innerHeight;
      applyLayout(); // cửa sổ đổi cỡ mà sự kiện resize bị lỡ (thu nhỏ / chuyển màn hình / đổi độ phân giải)
    }
  }, 1000);
}
