'use strict';
/*
 * ĐỌC TÊN KHAI CUỘC: vài ván (không phải ván nào cũng nói) MC ảo nhận ra thế cờ đầu ván,
 * vd "hình như đây là hệ thống London", "phòng thủ Sicilian"...
 * Dữ liệu: bộ khai cuộc của Lichess (github.com/lichess-org/chess-openings, CC0 - phạm vi công cộng),
 * đổi sẵn thành thế cờ (FEN) -> tên tiếng Anh ở khai-cuoc-du-lieu.json; tên tiếng Việt ở bảng HO bên dưới.
 * Gọi onMove(e) với mỗi nước (e = { seq, fenAfter, ply }); khi đáng nói sẽ gọi onOpening({ vi, en, ply }).
 */
const fs = require('fs');
const path = require('path');

let DATA = null;
function data() {
  if (!DATA) {
    try {
      DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'khai-cuoc-du-lieu.json'), 'utf8'));
    } catch (e) {
      DATA = {};
    }
  }
  return DATA;
}

// Họ khai cuộc phổ biến -> tên tiếng Việt (họ không có ở đây thì không đọc, tránh đọc tên lạ)
const HO = {
  'Sicilian Defense': 'phòng thủ Sicilian',
  'Ruy Lopez': 'khai cuộc Tây Ban Nha',
  'French Defense': 'phòng thủ Pháp',
  "Queen's Gambit Declined": 'gambit Hậu từ chối',
  "Queen's Gambit Accepted": 'gambit Hậu chấp nhận',
  "Queen's Gambit": 'gambit Hậu',
  'Italian Game': 'khai cuộc Ý',
  'English Opening': 'khai cuộc Anh',
  "King's Gambit Accepted": 'gambit Vua chấp nhận',
  "King's Gambit Declined": 'gambit Vua từ chối',
  "King's Gambit": 'gambit Vua',
  "King's Indian Defense": 'phòng thủ Ấn Độ cổ Vua',
  "King's Indian Attack": 'tấn công Ấn Độ cổ Vua',
  'Caro-Kann Defense': 'phòng thủ Caro-Kann',
  'Nimzo-Indian Defense': 'phòng thủ Nimzo-Ấn Độ',
  'Semi-Slav Defense': 'phòng thủ Bán Slav',
  'Slav Defense': 'phòng thủ Slav',
  'Dutch Defense': 'phòng thủ Hà Lan',
  'Benoni Defense': 'phòng thủ Benoni',
  'Grünfeld Defense': 'phòng thủ Grünfeld',
  "Queen's Indian Defense": 'phòng thủ Ấn Độ cổ Hậu',
  'Alekhine Defense': 'phòng thủ Alekhine',
  'Scotch Game': 'khai cuộc Scotland',
  "Petrov's Defense": 'phòng thủ Petrov',
  'Russian Game': 'phòng thủ Petrov',
  'Four Knights Game': 'khai cuộc bốn mã',
  'Three Knights Opening': 'khai cuộc ba mã',
  'Réti Opening': 'khai cuộc Réti',
  'Scandinavian Defense': 'phòng thủ Scandinavia',
  'Philidor Defense': 'phòng thủ Philidor',
  'Nimzowitsch Defense': 'phòng thủ Nimzowitsch',
  "Bishop's Opening": 'khai cuộc Tượng',
  'Vienna Game': 'khai cuộc Vienna',
  'Vienna Gambit': 'gambit Vienna',
  'Modern Defense': 'phòng thủ hiện đại',
  'Catalan Opening': 'khai cuộc Catalan',
  'Bird Opening': 'khai cuộc Bird',
  'Pirc Defense': 'phòng thủ Pirc',
  'Tarrasch Defense': 'phòng thủ Tarrasch',
  'Polish Opening': 'khai cuộc Ba Lan',
  'Bogo-Indian Defense': 'phòng thủ Bogo-Ấn Độ',
  'Grob Opening': 'khai cuộc Grob',
  'Nimzo-Larsen Attack': 'tấn công Nimzo-Larsen',
  'Center Game': 'khai cuộc trung tâm',
  'Blackmar-Diemer Gambit': 'gambit Blackmar-Diemer',
  'Blackmar-Diemer Gambit Accepted': 'gambit Blackmar-Diemer',
  'Latvian Gambit': 'gambit Latvia',
  'Latvian Gambit Accepted': 'gambit Latvia',
  'Ponziani Opening': 'khai cuộc Ponziani',
  'Old Indian Defense': 'phòng thủ Ấn Độ cổ',
  'Trompowsky Attack': 'tấn công Trompowsky',
  'Benko Gambit': 'gambit Benko',
  'Benko Gambit Accepted': 'gambit Benko',
  'Englund Gambit': 'gambit Englund',
  'Owen Defense': 'phòng thủ Owen',
  'Torre Attack': 'tấn công Torre',
  'Danish Gambit': 'gambit Đan Mạch',
  'Danish Gambit Accepted': 'gambit Đan Mạch',
  'Elephant Gambit': 'gambit Voi',
  'London System': 'hệ thống London',
  'Colle System': 'hệ thống Colle',
  'Rapport-Jobava System': 'hệ thống Jobava London',
  'Hippopotamus Defense': 'phòng thủ Hà mã',
  'Rat Defense': 'phòng thủ Chuột',
  'Mieses Opening': 'khai cuộc Mieses',
  'Van Geet Opening': 'khai cuộc Van Geet',
};
// Biến nổi tiếng: nói thêm cho hay
const BIEN = {
  Najdorf: 'biến Najdorf',
  'Accelerated Dragon': 'biến Rồng cấp tốc',
  Dragon: 'biến Rồng',
  Sveshnikov: 'biến Sveshnikov',
  Scheveningen: 'biến Scheveningen',
  Alapin: 'biến Alapin',
  'Smith-Morra Gambit': 'gambit Smith-Morra',
  'Berlin Defense': 'phòng thủ Berlin',
  'Marshall Attack': 'tấn công Marshall',
  'Fried Liver Attack': 'đòn Fried Liver',
  'Evans Gambit': 'gambit Evans',
  'Two Knights Defense': 'phòng thủ hai mã',
  'Giuoco Piano': 'Giuoco Piano',
  Winawer: 'biến Winawer',
  'Advance Variation': 'biến tiến tốt',
  'Exchange Variation': 'biến đổi quân',
  'Panov Attack': 'tấn công Panov',
  'Stafford Gambit': 'gambit Stafford',
  'Traxler Counterattack': 'phản công Traxler',
  'Halloween Gambit': 'gambit Halloween',
  'Botvinnik System': 'hệ thống Botvinnik',
  'Hedgehog Defense': 'thế Nhím',
};

// họ chung chung ("ván tốt Hậu"...): tìm tên hệ thống cụ thể ở phần sau, vd "Queen's Pawn Game: London System"
const CHUNG = new Set(["Queen's Pawn Game", "King's Pawn Game", 'Indian Defense', 'Zukertort Opening', "King's Knight Opening", "Queen's Pawn Opening", "King's Pawn Opening"]);

function nameVi(en) {
  const [fam0, rest = ''] = String(en).split(':');
  const fam = fam0.trim();
  let ho = HO[fam] || HO[fam.split(',')[0].trim()];
  if (CHUNG.has(fam)) {
    const k = Object.keys(HO).find((x) => rest.includes(x));
    ho = k ? HO[k] : null;
  }
  if (!ho) return null;
  const bien = Object.keys(BIEN).find((k) => rest.includes(k));
  return { vi: bien ? `${ho}, ${BIEN[bien]}` : ho, ho };
}

class KhaiCuoc {
  constructor({ chance = 0.6 } = {}) {
    this.chance = chance; // khoảng 6/10 ván thì đọc tên khai cuộc
    this.seq = null;
    this.want = false;
    this.done = false;
    this.last = null; // khai cuộc dài nhất đã gặp trong ván
    this.recentHo = []; // họ khai cuộc vừa đọc mấy ván gần đây (không đọc lại liền)
    this.onOpening = () => {};
  }

  onMove(e) {
    if (!e || !e.fenAfter) return;
    if (this.seq !== e.seq) {
      this.seq = e.seq;
      this.want = Math.random() < this.chance;
      this.done = false;
      this.last = null;
    }
    const ply = Number(e.ply) || 0;
    const epd = String(e.fenAfter).split(' ').slice(0, 4).join(' ');
    const en = ply <= 30 ? data()[epd] : null;
    if (en) {
      const v = nameVi(en);
      if (v) this.last = { en, ...v, ply }; // luôn nhớ khai cuộc (để trả lời khi người xem hỏi "thế cờ gì")
    }
    if (!this.want || this.done) return;
    // nói khi vừa ra khỏi "sách" khai cuộc (từ nước thứ 3 của mỗi bên), hoặc tới nước thứ 5 của mỗi bên; quá nước 8 mà chưa rõ thì thôi
    if (this.last && ((!en && ply >= 6) || ply >= 10)) {
      this.done = true;
      if (this.recentHo.includes(this.last.ho)) return;
      this.recentHo.push(this.last.ho);
      if (this.recentHo.length > 3) this.recentHo.shift();
      this.onOpening(this.last);
    } else if (ply > 16) this.done = true;
  }
}

module.exports = { KhaiCuoc, nameVi };
