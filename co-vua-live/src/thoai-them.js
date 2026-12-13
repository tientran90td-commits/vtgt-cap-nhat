'use strict';
/*
 * THOẠI ĐIỀU PHỐI THÊM (bản 52): mỗi mục nói nhiều nhất có khoảng 20 cách nói, giọng tự nhiên như người thật,
 * để MC không lặp lại. script.js ghép các dòng này vào sau câu gốc (game luân phiên chọn từng dòng).
 * Ai đã tự sửa lời thoại ở bảng điều khiển thì vẫn giữ lời của mình (bấm "Mặc định" để lấy bộ mới).
 * Chỗ trống: {giay} số giây, {ten} tên, {ten1} {ten2} 2 người chơi, {ds} danh sách người mới vào, {qua} quà, {so} số lượng.
 */

const EXTRA = {
  // bắt đầu vòng mới (sau mỗi ván) - câu bị nghe nhiều nhất
  lobbyStart: [
    'Ván mới tới rồi cả nhà ơi! Hai ghế đang trống, bình luận hay thả tim để giành chỗ nha, còn {giay} giây!',
    'Dọn bàn xong rồi nè! Ai muốn ngồi vào thì tương tác liền, {giay} giây thôi đó!',
    'Ok, vòng mới! Mình đang tìm 2 kỳ thủ, ai nhiệt tình nhất là được lên, còn {giay} giây nha.',
    'Ván trước hay quá trời! Giờ tới lượt ai đây? Bình luận đi nè, còn {giay} giây.',
    'Bàn cờ lại sẵn sàng rồi, hai cái ghế đang chờ chủ nhân, nhanh tay lên nha, {giay} giây!',
    'Nào nào, ai chưa được chơi thì cơ hội tới rồi đó! Tương tác thật nhiều trong {giay} giây nha.',
    'Hít một hơi, vòng mới bắt đầu! {giay} giây để giành suất, ai nhanh người đó thắng nha!',
    'Ủa còn ngồi xem hả? Vào đánh 1 ván cho vui đi, bình luận liền, còn {giay} giây!',
    'Vòng mới mở cửa! Mình đếm ngược {giay} giây, ai tích cực nhất sẽ lên bàn nha.',
    'Hai ghế nóng hổi đang trống nè, ai lên đây? Còn {giay} giây thôi!',
    'Cả nhà sẵn sàng chưa? Vòng mới bắt đầu, bình luận để có tên trên bảng nha, {giay} giây!',
    'Ván sau sẽ là ai đây ta? Mình hồi hộp ghê, cả nhà tương tác đi, còn {giay} giây!',
    'Ok tiếp tục nè! {giay} giây để giành ghế, đừng để người khác giành mất nha!',
    'Bàn cờ đang gọi tên bạn đó! Bình luận hay thả tim liền, còn {giay} giây nha.',
    'Nghỉ xả hơi chút xíu thôi, vòng mới tới rồi! Ai vào chơi thì nhanh nha, {giay} giây.',
    'Xong ván rồi, giờ tới phần hay nhất: chọn kỳ thủ mới! Còn {giay} giây nha cả nhà.',
    'Mình đang ngồi chờ 2 bạn lên đánh nè, ai xung phong? Còn {giay} giây!',
  ],
  farmStart: [
    'Xong ván rồi! Giờ cày điểm nè, {giay} giây, ai nhiều điểm nhất là lên bàn nha!',
    'Cày điểm bắt đầu! Bình luận, thả tim thật đều tay, {giay} giây thôi đó!',
    'Ok mở vòng cày điểm nha cả nhà! Ai đứng đầu bảng sau {giay} giây là được chơi.',
    'Tới giờ đua điểm rồi! {giay} giây, xem ai chăm chỉ nhất nè!',
    'Cày cày cày! {giay} giây để leo bảng, người dẫn đầu sẽ lên bàn đánh cờ nha.',
    'Bảng điểm reset rồi đó, ai cũng có cơ hội! Còn {giay} giây nha.',
    'Vòng cày điểm nè cả nhà, tương tác nhiều là có tên trên bảng liền, {giay} giây!',
    'Mình bấm giờ nha: {giay} giây cày điểm, bắt đầu!',
    'Ai muốn vào ván tới thì cày điểm liền đi nè, còn {giay} giây!',
    'Đua điểm thôi! Hai bạn đứng đầu sau {giay} giây sẽ ngồi vào bàn nha.',
    'Thời gian vàng để leo bảng đây, {giay} giây, chiến thôi cả nhà!',
    'Bảng điểm đang trống trơn, ai lên top trước nè? Còn {giay} giây!',
    'Cày điểm mở rồi nha, mình đang xem ai chăm nhất đó, {giay} giây!',
    'Ok tiếp nè, {giay} giây cày điểm. Người dẫn đầu nhớ giữ chặt vị trí nha!',
    'Chuẩn bị leo bảng nào cả nhà, {giay} giây bắt đầu tính!',
    'Hết ván rồi, đua điểm cho ván sau thôi! Còn {giay} giây nha.',
    'Vòng cày điểm mới, cơ hội cho bạn mới vào luôn đó, {giay} giây!',
  ],
  // giải thích cách chơi (lúc chờ)
  howTo: [
    'Nhắc nhỏ cho bạn mới nè: tới lượt thì bình luận số ô có quân rồi số ô muốn đi, ví dụ năm mươi hai, ba mươi sáu. Dễ ợt!',
    'Bạn mới vào chưa biết chơi hả? Nhìn số ở góc ô cờ, gõ ô đi rồi ô đến là xong nha.',
    'Luật đơn giản lắm: chiếu hết vua đối thủ là thắng. Đi quân thì gõ 2 số, ô đi trước, ô đến sau.',
    'Ai mới xem lần đầu nè: muốn đi quân thì bình luận 2 số, ví dụ năm mươi bốn, ba mươi tám là tốt tiến 2 ô.',
    'Gõ nhầm nước cũng không sao đâu nha, gõ lại là được, game không phạt đâu!',
    'Mẹo cho người mới: khai cuộc đưa mã với tượng ra trước, đừng đi hậu sớm quá nha.',
    'Chơi cờ ở đây dễ lắm: nhìn số ô, gõ 2 số, xong! Ai cũng chơi được hết á.',
    'Hướng dẫn nhanh nè: tới lượt bạn thì có đồng hồ đếm giờ, cứ bình luận nước đi trước khi hết giờ là được.',
    'Muốn nhập thành thì gõ nhập thành ngắn hoặc nhập thành dài nha, nhớ giữ vua an toàn!',
    'Ai đang đánh mà quên số ô thì nhìn góc trên mỗi ô cờ nha, số ghi ở đó đó.',
    'Bạn nào muốn chơi thì cứ bình luận nhiều vào, lên bàn rồi mình chỉ từng bước cho!',
    'Chơi kiểu này hay ở chỗ ai cũng vào được, không cần giỏi, chỉ cần vui là được nha!',
    'Nhắc lại nè: chiếu hết là thắng, hết giờ quá nhiều lần là bị xử thua đó, nhớ để ý đồng hồ nha.',
    'Ai cần thêm thời gian suy nghĩ thì gõ chấm than thêm giờ nha, mình cho thêm liền.',
    'Muốn xem mình đang hạng mấy thì gõ chấm than điểm nha cả nhà.',
    'Mới vào mà ngại hả? Không sao, ván đầu ai cũng run hết á, cứ vào chơi cho vui!',
  ],
  // chào người mới (từng người)
  greet: [
    'Ơ {ten} tới rồi kìa, chào bạn nha!',
    '{ten} ơi, vào đúng lúc lắm, ngồi xem cờ với mình nè!',
    'Hello {ten}! Hôm nay bạn có muốn thử 1 ván không?',
    'Chào {ten} nha, cứ tự nhiên như ở nhà!',
    'A, {ten}! Lâu lắm mới thấy người mới dễ thương vậy, hì hì.',
    '{ten} vừa vào nè, cả nhà chào bạn ấy một tiếng đi!',
    'Chào mừng {ten}! Bạn đánh cờ giỏi không, kể mình nghe với?',
    'Hi {ten}, ở lại chơi lâu lâu nha!',
    '{ten} ơi, hôm nay bạn thế nào? Vào xem cờ thư giãn chút nha.',
    'Ủa {ten} kìa! Chào bạn, mình là MC ở đây nè.',
    'Chào {ten} nha, muốn lên bàn thì bình luận nhiều vào là được đó!',
    'Hế lô {ten}! Bạn đoán thử ván này ai thắng không?',
    '{ten} tới rồi, phòng mình thêm vui rồi nè!',
  ],
  // sắp hết giờ đua tương tác
  lobbyWarn: [
    'Mười giây cuối nha! {ten} đang dẫn đầu đó, ai muốn vượt thì nhanh lên!',
    'Ối còn mười giây thôi! {ten} đang giữ top một, kịch tính ghê!',
    'Sắp chốt rồi nè, mười giây! {ten} đang đứng đầu bảng.',
    'Mười giây cuối cùng, ai còn muốn chen lên thì tranh thủ nha! Đang dẫn là {ten}.',
    '{ten} sắp giành được ghế rồi đó, còn mười giây thôi cả nhà!',
    'Đếm ngược mười giây nè! Top một hiện tại là {ten}, còn ai lật kèo không?',
  ],
  lobbyEmpty: [
    'Ủa chưa ai lên bàn hả? Bình luận 1 câu thôi là có cơ hội rồi đó!',
    'Bàn cờ trống trơn, mình buồn ghê á. Ai vào đánh với nhau 1 ván đi!',
    'Hai ghế vẫn còn đó nha, bình luận hay thả tim là được chọn liền.',
    'Mình chờ hoài mà chưa thấy ai lên, ngại hả? Vào chơi cho vui thôi mà!',
    'Chưa có kỳ thủ nào hết trơn, cả nhà mạnh dạn lên nào!',
    'Bàn cờ đang trống, ai vào trước là được chơi trước nha!',
  ],
  pickedPair: [
    'Chốt rồi nè! {ten1} đấu với {ten2}, hai bạn chuẩn bị tinh thần nha!',
    'Ván này là {ten1} gặp {ten2}! Cả nhà đoán ai thắng đi?',
    'Ồ, {ten1} và {ten2}! Cặp đấu này nghe đã thấy hấp dẫn rồi.',
    'Hai kỳ thủ đã lộ diện: {ten1} và {ten2}! Chúc hai bạn đánh vui nha.',
    '{ten1} đối đầu {ten2}! Mình hóng lắm luôn á.',
    'Xin mời {ten1} và {ten2} lên bàn! Cả nhà cổ vũ đi nè.',
  ],
  confirmAsk: [
    '{ten1} với {ten2} ơi, thả tim để xác nhận vào chơi nha, còn {giay} giây!',
    'Hai bạn {ten1} và {ten2} có đó không? Thả tim một cái để mình biết nha, {giay} giây!',
    'Gọi {ten1} và {ten2} nè! Thả tim xác nhận đi, không là mình mời người khác á, còn {giay} giây.',
    '{ten1}, {ten2} ơi, còn ngồi đó không? Thả tim giúp mình trong {giay} giây nha!',
  ],
  congrats: [
    'Chúc mừng {ten} nha! Đánh hay quá trời!',
    '{ten} thắng rồi! Cả nhà cho bạn ấy một tràng pháo tay đi!',
    'Đỉnh quá {ten} ơi! Ván này xứng đáng lắm.',
    'Ghê chưa, {ten} thắng thuyết phục luôn!',
    'Chúc mừng {ten}! Ván sau giữ phong độ nha.',
  ],
  // nhắc follow / chia sẻ
  remindFollow: [
    'Ai thấy vui thì follow kênh nha, để lần sau mình LIVE là biết liền á!',
    'Cả nhà nhớ follow để không bỏ lỡ ván cờ nào nha, mình LIVE thường xuyên lắm.',
    'Bạn nào mới vào mà thấy thích thì bấm follow giúp mình nha, cảm ơn nhiều!',
    'Follow kênh để hôm sau vào đánh tiếp với mọi người nha!',
    'Thấy vui thì follow, không thì cứ ngồi xem thoải mái, mình vẫn quý á!',
    'Nhắc nhẹ nè: follow kênh để nhận thông báo mỗi lần mình LIVE cờ nha.',
    'Mình sẽ LIVE cờ hoài hoài, ai muốn chơi tiếp thì follow kênh nha.',
    'Đừng quên follow nha cả nhà, có thêm bạn cùng chơi là vui nhất!',
  ],
  remindShare: [
    'Có bạn nào mê cờ thì chia sẻ LIVE cho người ta vào chơi chung nha!',
    'Rủ thêm bạn bè vào đây đánh cờ đi, đông vui hơn nhiều á!',
    'Ai thấy hay thì chia sẻ LIVE giúp mình nha, càng đông càng náo nhiệt!',
    'Chia sẻ cho đứa bạn hay khoe giỏi cờ vào đây thử sức coi, hì hì!',
    'Nhắc nhẹ nè: chia sẻ LIVE để bạn bè cùng vào xem cờ nha.',
    'Phòng mình đang vui lắm, chia sẻ cho bạn bè vào chung nha!',
    'Có ai muốn rủ bạn vào đánh với mình không? Chia sẻ LIVE là được nè.',
    'Càng đông người chơi càng hay, ai tiện thì chia sẻ LIVE giúp mình nha!',
  ],
  followThanks: [
    'Ơ {ten} follow rồi kìa, cảm ơn bạn nhiều nha!',
    'Cảm ơn {ten} đã follow! Lần sau mình LIVE nhớ ghé nha.',
    '{ten} follow rồi, vui ghê! Chào mừng bạn vào hội cờ vua nha.',
    'Yeah, cảm ơn {ten} nha! Từ giờ là người nhà rồi đó.',
  ],
  shareThanks: [
    'Cảm ơn {ten} đã chia sẻ LIVE nha, bạn dễ thương quá!',
    '{ten} chia sẻ LIVE rồi kìa, cảm ơn bạn nhiều nha!',
    'Ui {ten} rủ thêm bạn vào hả, cảm ơn nha, phòng sắp đông rồi!',
  ],
  giftThanks: [
    'Ui cảm ơn {ten} đã tặng {qua} nha, mình vui lắm luôn!',
    '{ten} tặng {qua} kìa, cảm ơn bạn nhiều nha!',
    'Cảm ơn {ten} vì {qua} nha, bạn dễ thương ghê!',
  ],
};

// MỤC MỚI: chào cả nhóm người mới vào + nhắc follow / chia sẻ (đọc mỗi lần đến giờ nhắc, nếu có người mới)
const NEW_ITEMS = [
  { key: 'greetFollow', group: 'Nhắc nhở', role: 'mc', label: 'Chào nhóm người mới vào + nhắc follow', vars: ['ds'],
    text: [
      'Chào {ds} mới vào nha! Thấy vui thì follow kênh để lần sau mình LIVE là biết liền nha.',
      'Ơ có {ds} mới ghé nè, chào cả nhà! Nhớ follow để không lỡ ván cờ nào nha.',
      'Hello {ds}! Ngồi xem cờ với mình nha, thích thì follow kênh luôn nè.',
      'Chào mừng {ds} đã vào phòng! Ai thấy hay thì bấm follow giúp mình nha.',
      'Mình chào {ds} nha! Muốn vào đánh thì bình luận, muốn xem tiếp lần sau thì follow nha.',
      '{ds} vừa tới, chào các bạn nha! Follow kênh để hôm sau vào chơi tiếp nè.',
    ].join('\n') },
  { key: 'greetShare', group: 'Nhắc nhở', role: 'mc', label: 'Chào nhóm người mới vào + nhắc chia sẻ', vars: ['ds'],
    text: [
      'Chào {ds} mới vào nha! Có bạn nào mê cờ thì chia sẻ LIVE rủ vào chơi chung nè.',
      'Ơ {ds} tới rồi, chào cả nhà! Ai thấy vui thì chia sẻ LIVE cho bạn bè nha.',
      'Hello {ds}! Phòng đang vui lắm, chia sẻ cho bạn bè vào cùng nha.',
      'Chào mừng {ds}! Rủ thêm bạn vào đây đánh cờ cho đông vui nha.',
      'Mình chào {ds} nha! Có đứa bạn nào hay khoe giỏi cờ thì chia sẻ LIVE cho vào thử sức đi, hì hì.',
      '{ds} vừa ghé, chào các bạn! Chia sẻ LIVE giúp mình để thêm người chơi nha.',
    ].join('\n') },
];

/** Ghép thêm vào danh sách câu gốc của script.js (gọi 1 lần lúc khởi động). */
function addTo(defaults) {
  for (const d of defaults) {
    const more = EXTRA[d.key];
    if (more && more.length) d.text = d.text + '\n' + more.join('\n');
  }
  for (const it of NEW_ITEMS) if (!defaults.some((d) => d.key === it.key)) defaults.push({ ...it });
  return defaults;
}

/** "An", "An và Bình", "An, Bình và 3 bạn nữa" */
function nameList(names, max = 3) {
  const n = names.filter(Boolean);
  if (!n.length) return '';
  if (n.length === 1) return n[0];
  if (n.length <= max) return n.slice(0, -1).join(', ') + ' và ' + n[n.length - 1];
  return n.slice(0, max).join(', ') + ` và ${n.length - max} bạn nữa`;
}

module.exports = { addTo, nameList, EXTRA, NEW_ITEMS };
