# Caro Trợ Thủ

> **Bản 2.0:** app có 3 tab — **🎮 Nối game** (nối thẳng vào game Caro LIVE đang chạy: hiện bàn cờ, tên + avatar 2 người chơi, bạn chọn "Tôi là…" rồi tới lượt app tự gợi ý), **⚙ Điều khiển** (bảng điều khiển game ngay trong app) và **✍ Tự nhập** (cách cũ bên dưới).
> Địa chỉ nối: cùng điện thoại (Termux) `127.0.0.1:3000`; máy tính cùng WiFi `192.168.x.x:3000` + mã 6 số (bật "Kết nối qua WiFi" ở bảng điều khiển game); khác WiFi dùng [Tailscale](https://tailscale.com) (miễn phí) rồi nhập địa chỉ `100.x.x.x`.
> App cần quyền INTERNET (chỉ để nối vào game của bạn).

App Android (APK) hỗ trợ chơi cờ caro: bạn nhập nước đi của **đối thủ** (chạm vào bàn cờ), app tự tính và tô sáng ô **bạn** nên đánh.

- Chọn **tôi đi trước** hoặc **đối thủ đi trước**, cỡ bàn (10–20), luật thắng (5 quân liền; hoặc "chặn 2 đầu thì không thắng"), mức nghĩ.
- Chạm ô đối thủ vừa đánh → bấm **Xác nhận** (hoặc chạm lại đúng ô đó) → app hiện **👉 Bạn đánh ô J9**.
- **Gợi ý khác**: xem nước đi thay thế. **Tôi đi ô khác**: nếu bạn đi chỗ khác gợi ý. **Lùi**: sửa khi nhập nhầm.
- Chế độ **Tự nhập** chạy hoàn toàn offline. Chế độ **Nối game** chỉ nói chuyện với game của bạn trong mạng nhà (hoặc Tailscale).

## Tải APK
Vào mục **Releases** của kho này, tải `CaroTroThu.apk` (bản mới nhất), cài trên điện thoại Android.
APK được GitHub tự dựng mỗi khi có thay đổi (xem tab **Actions**).

## Cấu trúc
- `app/src/main/assets/index.html` – giao diện + bộ não (đã gộp 1 file).
- `www/` – mã nguồn gốc: `engine.js` (bộ não), `app.js` (tab Tự nhập), `link.js` (tab Nối game), `tabs.js` (chuyển tab), `style.css`.
- `build/build_html.py` – gộp `www/` thành 1 file `index.html`.
- `test/engine.test.js` – kiểm thử bộ não (`node test/engine.test.js`).
- `.github/workflows/build-apk.yml` – tự dựng APK.

Bộ não: chấm điểm theo các cửa sổ 5 ô, alpha-beta tăng dần độ sâu theo thời gian, tìm chuỗi "liên tiếp tạo 4" (VCF) để thấy sớm đường thắng ép buộc và chặn đường thắng ép buộc của đối thủ. Không có chương trình nào thắng chắc 100%, nhưng bản này mạnh hơn người chơi thông thường.

## Nút Nhây
Khi máy tìm được thế thắng chắc (chuỗi tạo 4 liên tiếp), nút "😜 Nhây" sáng lên. Bấm để đổi gợi ý sang một nước trêu đối thủ
(chặn trước điểm mạnh của họ, hoặc ép họ chặn một nước thừa). Mỗi nước nhây đều được máy kiểm chứng: dù đối thủ đáp thế nào
bạn vẫn thắng. Không có nước nào chắc thắng thì nút tắt. Bấm tiếp để xem nước nhây khác, hết danh sách thì quay về gợi ý gốc.


## Bong bóng nổi (bản 2.1)
Bấm 🫧 "Bong bóng" trong tab Trợ thủ. Lần đầu app mở màn hình cài đặt: bật "Hiển thị trên các ứng dụng khác" cho Caro Trợ Thủ.
Khi bạn chuyển sang TikTok, một nút tròn ♟ nổi trên màn hình; tới lượt bạn thì bật ra tin nhắn "👉 Bạn đánh ô G9" (rung nhẹ).
Kéo nút để đổi chỗ, chạm để mở lại app. Mã: BubbleService.java + cầu nối AndroidBubble trong MainActivity.java.

## Gợi ý không bị dừng khi sang TikTok (bản 2.4)
Khi bong bóng đang bật và app ra nền, WebView được chuyển sang một cửa sổ nổi 1x1 điểm ảnh (vô hình) để Android không làm chậm/đóng băng trang
(trước đây gợi ý chỉ chạy được 2-3 lần rồi dừng). Mở lại app thì WebView về chỗ cũ. Xem MainActivity.moveToOverlay / moveBack.

## Luật "O cấm 1 ô" và luật cấm 3-3 / 4-4 (bản 3.1)
- Khi game bật luật **O cấm 1 ô**, tới lượt bạn (bên O) chọn ô cấm, app hiện **🚫 Bạn CẤM ô …** = ô quân X muốn đi nhất; gõ ô đó vào bình luận, rồi gõ tiếp nước đi của bạn.
- Ô bị cấm vẽ tối trên bàn cờ; app không bao giờ gợi ý đi vào ô cấm (cả 2 bên). Khi game bật luật cấm 3-3/4-4 cho X, app cũng né các ô đó khi gợi ý cho X (ô hiện vòng cấm đỏ).

## Ô cấm là "tường" (bản 3.2)
Bộ não coi ô bị O cấm như một bức tường chặn cả hai bên: dây quân nào đi qua ô cấm là dây chết, app không còn gợi ý chặn 2 đầu một dây đã hết đường 5. Rapfi không biết ô cấm, nên khi bàn có ô cấm app vẫn dùng Rapfi nhưng kiểm tra lại từng gợi ý bằng bộ não nội bộ (hiểu ô cấm): loại gợi ý bỏ lỡ nước thắng/chặn thắng, dựa vào dây đã chết, hoặc để đối thủ ép thắng; khi đó dùng nước của bộ não nội bộ.

## Rapfi và ô cấm (bản 3.3)
Rapfi không biết ô cấm nên hay dựng thế cần nối qua ô đó (rồi thua vì dây đã chết). Từ bản 3.3, khi bàn có ô cấm,
bộ não nội bộ (hiểu ô cấm là tường) tính cùng thế và chấm điểm cả nước Rapfi gợi ý: nước nào kém nước tốt nhất của
bộ não nội bộ quá một mức nhỏ thì bị loại, app đi nước của bộ não nội bộ. Không có ô cấm thì vẫn dùng thẳng Rapfi.

## Bản 4.1: tab Cờ vua có đủ tính năng như Caro
- 😜 Nhây: nước "lì" không thiệt (kém nước tốt nhất ≤ 0,8 tốt), ưu tiên nước chiếu; bấm nhiều lần để đổi, hết vòng quay về nước tốt nhất.
- 🫧 Bong bóng nổi trên TikTok: tới lượt bạn hiện "👉 Bạn đi 53 37" (nhây thì màu tím), tới lượt đối thủ thì thu lại.
- ⚙ Điều khiển: mở bảng điều khiển của game đang nối (Caro hoặc Cờ Vua; nối cả 2 thì theo tab vừa dùng). Cần Cờ Vua LIVE bản 30+.
- 🔄 Nút cập nhật app ngay trong tab Cờ vua.

## Bản 3.7: thêm tab ♞ Cờ vua
- Bộ não: **Stockfish 19** (engine cờ vua mã nguồn mở mạnh nhất, bản WebAssembly "lite" ~1,8 MB nằm trong app, chạy không cần mạng). Nguồn: https://github.com/official-stockfish/Stockfish , https://github.com/nmrugg/stockfish.js (GPL-3, xem app/src/main/assets/stockfish/).
- Nối game Cờ Vua LIVE: tài khoản + mật khẩu (thẻ 3 app Cờ Vua LIVE trên máy tính) hoặc địa chỉ WiFi + mã 6 số. Chọn "Tôi là" -> tới lượt bạn app vẽ mũi tên + ghi cách gõ (vd "53 37", "e2 e4", "mã f3"), "Gợi ý khác" xem 3 nước tốt nhất.
- Tự nhập: chạm bàn cờ nhập nước của đối thủ ở ngoài, chọn mình cầm Trắng/Đen.
- File riêng: www/chess-helper.js (giao diện), www/stockfish-bridge.js (bộ não), www/chess-pieces.js (vẽ quân), www/chess-lib.js (luật cờ, chess.js BSD-2). Phần Caro không đổi.

## Bản 3.6: tự cập nhật ngay trong app
- Tab "Nối game", cuối trang: nút **🔄 Kiểm tra cập nhật**. Có bản mới thì nút đổi thành "⬆ Cập nhật lên X"; bấm một lần, app tự tải + hiện hộp Android hỏi cài đè. App cũng tự hỏi 1 lần sau khi mở.
- Lần đầu Android hỏi quyền "Cho phép từ nguồn này" cho Caro Trợ Thủ: bật rồi bấm cập nhật lại.
- Mã: `Updater.java`, `UpdateReceiver.java`, `www/update.js`. Thông tin bản mới lấy từ `version.json` trên Releases (workflow tự tạo từ `app/build.gradle` + `update-notes.txt`).
- APK giờ ký bằng khoá cố định (`app/signing/caro-debug.keystore`, khoá kiểu debug công khai) để các bản sau cài đè được. Bản 3.5 trở về trước ký khoá khác nên **cài bản 3.6 lần đầu phải gỡ app cũ** (cài lại rồi nhập lại tài khoản); từ 3.6 trở đi cập nhật không mất gì.

## Bản 3.5: gợi ý ghi toạ độ FULL CHỮ giống bàn cờ trên màn hình LIVE (mỗi ô 2 chữ, cột rồi hàng, hàng dưới cùng = A, vd "nn"); bàn mini trong app cũng ghi chữ cả cột lẫn hàng.

## Bản 3.4: sửa lỗi gợi ý "đi linh tinh / hay thua"
- **Lỗi nghiêm trọng đã tìm ra**: bản 3.3 được commit nhưng file `app/src/main/assets/index.html` (file thật sự nằm trong APK) KHÔNG được dựng lại, nên APK vẫn chạy mã của bản 3.2. Từ giờ workflow tự chạy `build/build_html.py` rồi chép `dist/index.html` vào `assets` trước khi dựng APK (không còn lệ thuộc việc nhớ chép tay).
- **Luôn dùng Rapfi (bộ não mạnh)**. Trước đây khi bật luật "O cấm 1 ô", hơn 60% gợi ý bị loại và thay bằng bộ não nội bộ yếu hơn. Giờ ô cấm (và ô cấm 3-3/4-4 của X) được báo cho Rapfi như "quân của đối thủ": Rapfi không đi vào đó và không dựng dây đi qua đó. Nếu gợi ý rơi vào ô mình không được đi thì hỏi Rapfi lại (tối đa 3 lần).
- **Rapfi tự dựng lại** khi điện thoại làm nó "quá giờ" (ví dụ sang TikTok rồi quay lại). Trước đây chỉ một lần quá giờ là Rapfi bị tắt vĩnh viễn đến khi mở lại app.
- Nút **🩺 Kiểm tra bộ não** (tab Nối game): cho Rapfi giải 3 thế cờ có đáp án rõ ràng, báo ✅/⚠/❌ để biết bộ não mạnh có chạy đúng trên điện thoại này không.
- Toạ độ gợi ý luôn full chữ (vd "nn"), giống bàn cờ trên màn hình LIVE.
- Kiểm thử: `test/` (bộ não) và cách đấu thử cả app với máy đối thủ (xem mục kiểm thử trong THIRD_PARTY / commit).

