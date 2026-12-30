'use strict';
/*
 * MC ẢO (điều phối chung). Các phần nằm trong thư mục này, mỗi việc 1 file:
 *   giong.js    giọng đọc Edge tiếng Việt
 *   gemini.js   AI Gemini (trò chuyện, bình luận)
 *   nho.js      nhớ người xem
 *   tra-loi.js  soạn câu hỏi / đọc thẻ cảm xúc + dòng "Nhớ:"
 *   ban-co.js   Stockfish chấm nước đi để bình luận
 *   nhan-vat.js danh sách nhân vật Live2D
 *   http.js     đường dẫn /mc-ao/giong (file tiếng), /mc-ao/nv/... (nhân vật tự thêm)
 * Cài đặt lưu ở data/mc-ao.json; khóa Gemini ở data/mc-ao-khoa.txt (không bao giờ gửi ra ngoài).
 * Màn hình LIVE đọc state.mcAo (view()) - xem public/mc-ao/.
 */
const fs = require('fs');
const path = require('path');
const { Giong, VOICES } = require('./giong');
const { Gemini } = require('./gemini');
const { KhongNho } = require('./khong-nho'); // không nhớ người xem nữa (nho.js để lại, không dùng)
const { DEFAULT_PERSONA, OLD_PERSONA, parseReply, gameContext, systemPrompt } = require('./tra-loi');
const { BanCo } = require('./ban-co');
const { listModels } = require('./nhan-vat');
const { VieNeu } = require('./vieneu');
const { TiengCuoi } = require('./cuoi');
const { KhaiCuoc } = require('./khai-cuoc');
const { Hoc } = require('./hoc');
const { asksRules, gameRules, quickAnswer } = require('./luat-game');
const { noGiftAsk } = require('../khong-xin-qua');
const { NhanVatRieng } = require('./nhan-vat-rieng');

const DEFAULTS = {
  on: false,
  readGame: true, // MC ảo đọc lời điều phối / trọng tài (luôn bật khi MC ảo bật: 1 hàng đợi giọng, không đọc đè)
  oneVoice: true, // nhân vật đọc luôn lời trọng tài (1 giọng duy nhất); tắt = trọng tài dùng giọng riêng
  oldVoice: false, // mất giọng Edge thì đọc bằng giọng máy cũ (tắt = chỉ hiện chữ)
  chatOn: true, // trả lời bình luận thường bằng AI
  commentOn: true, // bình luận ván cờ (nước hay / nước hớ / lật thế)
  greetOn: true, // chào người xem quen quay lại
  frame: 'nguc', // nguc | nua | toan
  size: 100, // cỡ nhân vật trên màn LIVE (%): 50..200
  dx: 0, // dịch ngang (% bề ngang màn): -40..40, âm = sang trái
  dy: 0, // dịch dọc (% chiều cao màn): -40..40, âm = lên trên
  model: 'Hiyori',
  credits: {}, // ghi công từng nhân vật (vd "Noya - @IamKyoki")
  hideParts: {}, // ẩn chi tiết có sẵn của nhân vật (vd mặt nạ của Noya): { mãNhânVật: true/false }, mặc định ẩn
  voiceMc: 'vi-VN-HoaiMyNeural',
  voiceRef: 'vi-VN-NamMinhNeural',
  volume: 1,
  chatGapSec: 8, // ít nhất bao nhiêu giây giữa 2 câu AI trả lời bình luận (lúc chờ ván)
  chatGapPlayingSec: 20, // ... khi đang đánh cờ (nói ít hơn)
  commentGapSec: 15, // ít nhất bao nhiêu giây giữa 2 câu bình luận nước đi
  persona: DEFAULT_PERSONA,
  mcName: '', // tên MC; để trống = tên nhân vật đang chọn (vd Noya)
  idleTalk: true, // phòng im lặng lâu: MC tự bắt chuyện (hỏi han, đố, dự đoán ai thắng...)
  idleSec: 60, // im lặng bao nhiêu giây thì tự bắt chuyện
  aiModel: 'gemini-3.8-flash',
  aiUrl: '', // địa chỉ API kiểu OpenAI của bên bán lại khóa; để trống = Google
  modelPicked: false, // người dùng đã tự chọn nhân vật chưa (chưa: tự dùng nhân vật tự thêm, vd Noya, làm mặc định)
  laughDefault: 'tu-dong', // tiếng cười có sẵn khi chưa tự thu: tu-dong (giọng MC nữ -> cười nữ) | nu | tat
};
const BOOL_KEYS = ['on', 'readGame', 'oneVoice', 'oldVoice', 'chatOn', 'commentOn', 'greetOn', 'idleTalk'];
const NUM_KEYS = { volume: [0, 1], chatGapSec: [3, 120], chatGapPlayingSec: [5, 300], commentGapSec: [5, 300], idleSec: [20, 600] };
const ITEM_KEEP = 16;

const FALLBACK_LINES = {
  ho: ['Ối, {name} vừa đi {move}, nước này hớ rồi!', 'Chết rồi, {move} của {name} để lộ sơ hở lớn!', 'Ấy ấy, {move} hả {name}? Đối thủ đang cười thầm đó!', 'Trời ơi {name}, nước {move} này tặng quà cho đối thủ rồi.', 'Ui, {name} đi {move}, mình thót tim luôn á.', '{move}... {name} ơi, nhìn lại bàn cờ chút đi!'],
  sai: ['{name} đi {move}, hơi đáng tiếc đó nha.', 'Nước {move} chưa phải tốt nhất đâu {name} ơi.', 'Hmm, {move} của {name} hơi phí, còn nước hay hơn đó.', '{name} chọn {move}, chưa tối ưu lắm nhưng vẫn còn cửa.', 'Nước {move} này máy chấm không khen lắm đâu {name}.'],
  hay: ['Nước {move} này quá cao tay, {name} bên {color} đọc cờ sâu thật!', 'Hay quá! {name} tìm ra {move}!', 'Nước {move} của {name} rất tinh tế!', 'Ồ, {move}! {name} đọc cờ sâu ghê.', 'Đỉnh thật sự, {name} đi {move} chuẩn bài luôn!', 'Vỗ tay cho {name} nào, {move} là nước rất đẹp!'],
  tot: ['{name} bên {color} đi {move}, chuẩn như sách luôn!', 'Nước {move} rất chắc tay đó {name}!', 'Đẹp! {move} của bên {color} đúng ý máy chấm luôn.', '{name} đi {move}, cao tay ghê nha!', 'Ồ, {move}! Bên {color} chơi càng lúc càng hay.'],
  lat: ['Thế cờ đảo chiều rồi cả nhà ơi!', 'Bất ngờ chưa, ván cờ lật ngược thế rồi!', 'Ơ kìa, gió đổi chiều rồi nha!', 'Đúng là cờ chưa hết thì chưa biết ai thắng, lật thế rồi!', 'Kịch tính quá, thế cờ vừa xoay chuyển!'],
};
const OPENING_LINES = [
  'Ồ, hình như đây là {ten} đó cả nhà!',
  'Thế cờ này quen ghê, {ten} chứ còn gì nữa.',
  'Mình đoán không nhầm thì đây là {ten} nha.',
  'Khai cuộc này là {ten} đó mọi người, xem ai hiểu bài hơn nào!',
  'À, {ten}! Ván này có vẻ bài bản đây.',
  'Nhìn mấy nước đầu là biết rồi, {ten} đó cả nhà.',
];
const CALL_LINES = [
  '{mc} nghe nè {ten} ơi!',
  'Dạ {mc} đây, {ten} gọi gì đó?',
  'Hihi, cảm ơn {ten} đã nhắc tới {mc} nha!',
  '{ten} ơi, {mc} đang theo dõi ván cờ cùng mọi người nè!',
  'Có {mc} đây, {ten} cứ bình luận tiếp nha!',
];
const FACE_OF = { ho: 'ngac_nhien', sai: 'buon', hay: 'vui', lat: 'ngac_nhien', tot: 'vui' };
const MOOD_WORD = { vui: 'vui vẻ, hào hứng', buon: 'hơi buồn', ngac_nhien: 'bất ngờ', ngai: 'ngại ngùng', gian: 'hơi dỗi' };
// Tự bắt chuyện khi không có khóa AI (câu mẫu)
const IDLE_LINES = {
  lobby: [
    'Phòng im re vậy cả nhà, mọi người hôm nay thế nào rồi?',
    'Đố cả nhà biết quân nào duy nhất đi được hình chữ L? Hì hì, dễ quá phải không!',
    'Mẹo nhỏ nè: khai cuộc nhớ đưa mã với tượng ra sớm, đừng đi hậu vội nha!',
    'Cả nhà thích khai cuộc nào nhất? Mình thì mê hệ thống London, chắc mà gọn.',
    'Mẹo nè: nhập thành sớm cho vua an toàn, nhiều ván thua chỉ vì vua đứng giữa bàn.',
    'Ai đang rảnh vào đánh một ván cho vui đi, mình bình luận nhiệt tình luôn!',
    'Đố vui: một ván cờ có thể chiếu hết nhanh nhất sau mấy nước? Đáp án là hai nước đó!',
    'Mẹo nhỏ: trước khi đi, nhìn xem đối thủ vừa dọa ăn quân nào của mình nha.',
    'Hôm nay mọi người ở đâu xem LIVE vậy? Bình luận cho mình biết với!',
  ],
  playing: [
    'Cả nhà đoán ván này ai thắng? Bình luận tên người bạn ủng hộ đi!',
    'Hai kỳ thủ suy nghĩ căng ghê, mình nín thở luôn á.',
    'Ai thấy nước nào hay thì bình luận gợi ý cho vui nha, hì hì.',
    'Ván này hai bên đều chắc tay quá, khó đoán ghê.',
    'Đồng hồ đang chạy đó nha, nghĩ nhanh mà chắc nè!',
    'Cả nhà thấy bên nào đang nắm thế trận hơn?',
    'Ván cờ đang vào đoạn hay rồi, đừng rời mắt nha mọi người.',
  ],
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const estSec = (t) => 1.2 + String(t || '').length * 0.075; // thời gian đọc ước lượng (giây), kể cả nghỉ giữa câu
const bareText = (t) =>
  String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, '').replace(/\s+/g, ' ').trim();
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => (o[k] != null ? o[k] : ''));

class McAo {
  constructor(hub, dataDir, log) {
    this.hub = hub;
    this.dataDir = dataDir;
    this.log = log || ((t) => console.log(t));
    this.file = path.join(dataDir, 'mc-ao.json');
    this.s = { ...DEFAULTS };
    try {
      Object.assign(this.s, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (e) {
      /* chưa có cài đặt */
    }
    this.userDir = path.join(dataDir, 'nhan-vat');
    try {
      fs.mkdirSync(this.userDir, { recursive: true });
    } catch (e) {
      /* bỏ qua */
    }
    this.giong = new Giong(this.log);
    this.vieneu = new VieNeu(this.log); // giọng chạy trên máy, clone được (gói GiongMC-VieNeu)
    this.giong.vn = this.vieneu;
    this.cuoi = new TiengCuoi(path.join(dataDir, 'tieng-cuoi'), this.log);
    this.giong.hasLaughClips = () => this.laughPack().urls.length > 0;
    this.prefetched = new Set();
    this.ai = new Gemini(path.join(dataDir, 'mc-ao-khoa.txt'), this.log);
    this.nho = new KhongNho(path.join(dataDir, 'nho-nguoi-xem.json'), this.log);
    this.banCo = new BanCo(this.log);
    this.banCo.onMoment = (m) => this.onMoment(m);
    this.items = [];
    this.seq = 0;
    this.lastChatAt = 0;
    this.lastCommentAt = 0;
    this.chatQueue = []; // bình luận đang chờ AI trả lời (giữ vài câu mới nhất)
    this.thinking = false;
    this.models = [];
    this.modelsAt = 0;
    this.lastPhase = null;
    this.said = []; // mấy câu MC vừa nói (gửi AI để không lặp lại)
    this.recent = []; // nhiều câu đã nói gần đây (không nói lại y hệt, chọn câu mẫu chưa nói)
    this.khaiCuoc = new KhaiCuoc();
    this.hoc = new Hoc(path.join(dataDir, 'mc-ao-hoc'), this.log); // MC học dần (hoc.js)
    this.khaiCuoc.onOpening = (o) => this.onOpening(o);
    this.room = []; // mấy bình luận gần nhất của khán giả (để AI hiểu không khí phòng)
    this.mood = null;
    this.lastSpokeAt = Date.now();
    if (this.s.persona === OLD_PERSONA) this.s.persona = DEFAULT_PERSONA; // nâng tính cách cũ lên bản "người thật"
    // Tính cách + tên riêng từng nhân vật (nhan-vat-rieng.js)
    this.rieng = new NhanVatRieng(path.join(dataDir, 'mc-ao-nhan-vat.json'), this.log);
    if (this.rieng.has(this.s.model)) this.loadChar(this.s.model);
    else this.rieng.set(this.s.model, { persona: this.s.persona, mcName: this.s.mcName });
    this.applyOn();
  }

  // ------------------------------------------------------------------ cài đặt
  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.s, null, 1));
    } catch (e) {
      this.log('MC ảo: không lưu được cài đặt: ' + e.message);
    }
  }

  /** Dùng tính cách + tên riêng của nhân vật; chưa có thì tính cách mặc định, tên = tên nhân vật. */
  loadChar(model) {
    const r = this.rieng.get(model);
    this.s.persona = (r && r.persona) || DEFAULT_PERSONA;
    this.s.mcName = (r && r.mcName) || '';
  }

  applyOn() {
    this.banCo.setOn(this.s.on && this.s.commentOn);
  }

  patch(p) {
    if (!p || typeof p !== 'object') return;
    for (const k of BOOL_KEYS) if (p[k] !== undefined) this.s[k] = !!p[k];
    for (const [k, [lo, hi]] of Object.entries(NUM_KEYS))
      if (p[k] !== undefined && Number.isFinite(Number(p[k]))) this.s[k] = Math.min(hi, Math.max(lo, Number(p[k])));
    if (['nguc', 'nua', 'toan'].includes(p.frame)) this.s.frame = p.frame;
    // cỡ + vị trí nhân vật (bảng điều khiển: thanh kéo) -> dùng được cả khi phát bằng nguồn Link
    if (Number.isFinite(+p.size) && p.size !== '' && p.size !== null) this.s.size = Math.max(50, Math.min(200, Math.round(+p.size)));
    if (Number.isFinite(+p.dx) && p.dx !== '' && p.dx !== null) this.s.dx = Math.max(-40, Math.min(40, Math.round(+p.dx)));
    if (Number.isFinite(+p.dy) && p.dy !== '' && p.dy !== null) this.s.dy = Math.max(-40, Math.min(40, Math.round(+p.dy)));
    if (['tu-dong', 'nu', 'tat'].includes(p.laughDefault)) this.s.laughDefault = p.laughDefault;
    if (typeof p.model === 'string' && p.model.length < 80) {
      if (p.model !== this.s.model) {
        this.rieng.set(this.s.model, { persona: this.s.persona, mcName: this.s.mcName }); // cất tính cách nhân vật cũ
        this.s.model = p.model;
        this.loadChar(p.model); // lấy tính cách + tên của nhân vật mới
        this.said = [];
        this.recent = [];
      }
      this.s.modelPicked = true;
    }
    const okVoice = (v) => typeof v === 'string' && (VOICES[v] || /^vn:.{1,60}$/.test(v));
    if (okVoice(p.voiceMc)) this.s.voiceMc = p.voiceMc;
    if (okVoice(p.voiceRef)) this.s.voiceRef = p.voiceRef;
    if (typeof p.persona === 'string') this.s.persona = p.persona.trim().slice(0, 1500) || DEFAULT_PERSONA;
    if (typeof p.mcName === 'string') this.s.mcName = p.mcName.trim().slice(0, 30);
    if (typeof p.persona === 'string' || typeof p.mcName === 'string') this.rieng.set(this.s.model, { persona: this.s.persona, mcName: this.s.mcName });
    if (typeof p.aiModel === 'string' && /^[\w.:\/\-]{3,80}$/.test(p.aiModel.trim())) this.s.aiModel = p.aiModel.trim();
    if (typeof p.aiUrl === 'string') {
      const u = p.aiUrl.trim();
      if (!u || /^https?:\/\/[^\s]{3,200}$/i.test(u)) this.s.aiUrl = u;
    }
    if (p.credit && typeof p.credit === 'object' && typeof p.credit.model === 'string') {
      const t = String(p.credit.text || '').trim().slice(0, 60);
      this.s.credits = { ...this.s.credits };
      if (t) this.s.credits[p.credit.model] = t;
      else delete this.s.credits[p.credit.model];
    }
    if (p.hideParts && typeof p.hideParts === 'object' && typeof p.hideParts.model === 'string') {
      this.s.hideParts = { ...this.s.hideParts, [p.hideParts.model]: !!p.hideParts.on };
    }
    this.save();
    this.applyOn();
  }

  command(msg) {
    const act = msg && msg.act;
    if (act === 'set') this.patch(msg.patch);
    else if (act === 'key') {
      try {
        this.ai.setKey(msg.key);
        this.applyOn();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    } else if (act === 'test') this.test(msg.text);
    else if (act === 'forget') this.nho.clear();
    else if (act === 'hoc') {
      // bảng điều khiển: dạy MC / xoá điều đã dạy / chấm câu trả lời / mở thư mục dữ liệu
      if (msg.op === 'day') this.hoc.addFact(msg.text);
      else if (msg.op === 'xoa') this.hoc.removeFact(msg.i);
      else if (msg.op === 'cham') this.hoc.rate(msg.id, msg.v);
      else if (msg.op === 'thuMuc') this.openFolder(this.hoc.dir);
    }
    else if (act === 'resetUsage') this.ai.resetUsage();
    else if (act === 'openFolder') this.openFolder();
    else if (act === 'openLaughFolder') this.openFolder(this.cuoi.dir);
    else if (act === 'refreshModels') this.modelsAt = 0;
    return { ok: true };
  }

  /** Tiếng cười đang dùng: tự thu (nếu có), không thì bộ có sẵn nữ / nam theo giọng MC. */
  laughPack() {
    return this.cuoi.pack(this.s.laughDefault, this.s.voiceMc);
  }

  openFolder(dir = this.userDir) {
    if (process.platform !== 'win32') return;
    try {
      require('fs').mkdirSync(dir, { recursive: true });
      require('child_process').spawn('explorer', [dir], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) {
      /* bỏ qua */
    }
  }

  // ------------------------------------------------------------------ nói
  /** Thêm 1 câu cho MC ảo nói (màn hình LIVE lấy từ view().items). */
  say(text, { face = null, role = 'mc', prio = 2, kind = 'chat' } = {}) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (kind !== 'gift') text = noGiftAsk(text); // MC không kêu gọi tặng quà (khong-xin-qua.js)
    if (!text || !this.s.on) return null;
    const n = norm(text);
    if (kind !== 'test' && this.recent.includes(n)) return null; // đã nói y hệt câu này gần đây: không nói lại
    this.recent.push(n);
    if (this.recent.length > 80) this.recent.shift();
    // ước lượng MC còn nói tới lúc nào (hàng đợi trên màn hình đọc lần lượt): câu tự nói sau phải chờ
    this.talkUntil = Math.max(this.talkUntil || 0, Date.now()) + estSec(text) * 1000;
    const voice = role === 'ref' ? this.s.voiceRef : this.s.voiceMc;
    const it = { id: 'm' + Date.now().toString(36) + (++this.seq), text, face, role, prio, kind, voice, at: Date.now() };
    this.items.push(it);
    if (this.items.length > ITEM_KEEP) this.items.splice(0, this.items.length - ITEM_KEEP);
    this.giong.doc(text, voice, face).catch(() => {}); // tải giọng trước cho màn hình phát ngay
    this.lastSpokeAt = Date.now();
    if (role === 'mc') {
      this.said.push(text.slice(0, 90));
      if (this.said.length > 6) this.said.shift();
      if (face) this.mood = face;
    }
    return it;
  }

  /** Chọn câu mẫu chưa nói gần đây (hết câu mới thì mới lặp). */
  pickFresh(list, vars = null) {
    const make = (t) => (vars ? fill(t, vars) : t);
    const fresh = list.filter((t) => !this.recent.includes(norm(make(t))));
    return make(pick(fresh.length ? fresh : list));
  }

  test(text) {
    if (text) return this.say(text, { face: 'vui', prio: 3, kind: 'test' });
    if (!this.ai.ready()) return this.say('Xin chào cả nhà! Mình là MC ảo của kênh, hôm nay mình bình luận cờ vua cùng mọi người nha!', { face: 'vui', prio: 3, kind: 'test' });
    this.ask([{ role: 'user', content: 'Hãy chào khán giả đang xem LIVE cờ vua, giới thiệu ngắn bạn là MC ảo.' }], { prio: 3, kind: 'test' });
  }

  async ask(userMsgs, { prio = 2, kind = 'chat', who = null, maxTokens = 200 } = {}) {
    const sys = systemPrompt({ persona: this.s.persona, name: this.mcName(), mood: MOOD_WORD[this.mood] || '', said: this.said, room: this.room, ctx: gameContext(this.hub.match), facts: this.hoc.factLine() });
    const out = await this.ai.chat([{ role: 'system', content: sys }, ...userMsgs], { model: this.s.aiModel, maxTokens, baseUrl: this.s.aiUrl }).catch((e) => {
      this.log('MC ảo: ' + e.message);
      return null;
    });
    if (!out) return null;
    const r = parseReply(out);
    if (/^\[?\s*(bỏ qua|bo qua|skip)\s*\]?\.?$/i.test(r.text) || /\[\s*bỏ qua\s*\]/i.test(r.text)) return null; // AI thấy không cần trả lời
    if (r.note && who && !this.demo()) this.nho.note(who, r.note);
    return r.text ? this.say(r.text, { face: r.face, prio, kind }) : null;
  }

  // ------------------------------------------------------------------ sự kiện từ game (hub.js gọi)
  /** Bình luận thường (không phải nước cờ / lệnh game). */
  /** Chế độ thử (khán giả ảo): không ghi vào sổ nhớ người xem thật. */
  demo() {
    return !!(this.hub.demo || (this.hub.cfg && this.hub.cfg.demo));
  }

  mcName() {
    if (this.s.mcName) return this.s.mcName;
    const m = this.modelList().find((x) => x.id === this.s.model);
    return m ? m.name : 'MC';
  }

  onChat(user, text, now = Date.now()) {
    if (!user || !user.id) return;
    if (!this.demo()) {
      this.nho.chat(user, text, now);
      this.hoc.followUp(user.id, now); // vừa được MC trả lời mà nói tiếp: câu trả lời đó "trúng"
    }
    this.room.push({ name: String(user.name || '?').slice(0, 24), text: String(text || '').trim().slice(0, 80) });
    if (this.room.length > 5) this.room.shift();
    const t = String(text || '').trim();
    if (this.s.on && this.s.chatOn && !this.ai.ready() && this.callsMc(t) && this.quiet(now, 1500) && this.notRepeat(user, norm(t), now)) {
      // chưa có AI mà được gọi tên: đáp câu mẫu cho khỏi lơ người xem
      return void this.say(this.pickFresh(CALL_LINES, { ten: String(user.name || 'bạn').slice(0, 24), mc: this.mcName() }), { face: 'vui', prio: 2, kind: 'chat' });
    }
    if (this.s.on && this.s.chatOn && !this.ai.ready() && asksRules(t) && this.quiet(now, 1500) && now - (this.lastRuleAt || 0) > 30000) {
      // chưa có AI mà có người hỏi cách vào chơi: trả lời câu mẫu theo đúng cơ chế game
      this.lastRuleAt = now;
      return void this.say(quickAnswer(this.hub.cfg || {}, String(user.name || 'bạn').slice(0, 24)), { face: 'vui', prio: 2, kind: 'chat' });
    }
    if (!this.s.on || !this.s.chatOn || !this.ai.hasKey()) return;
    if (!this.worthReply(user, t, now)) return;
    const called = this.callsMc(t);
    this.chatQueue.push({ user: { id: user.id, name: user.name }, text: t.slice(0, 200), at: now, called, ask: called || asksRules(t) || /\?|\b(ad|admin)\b|ơi/i.test(t) });
    if (this.chatQueue.length > 6) this.chatQueue.shift();
  }

  /**
   * Bình luận có đáng trả lời không (lọc trước, đỡ tốn token): bỏ câu chỉ có số / ký hiệu / biểu tượng,
   * câu chào suông ("hi", "chào"), câu 1-2 chữ, câu lặp lại của cùng người, câu gọi người khác (@tên), link.
   * Câu còn lại AI tự quyết: không cần trả lời thì AI trả "[bỏ qua]".
   */
  /** Bình luận có gọi tên MC không (vd "noya ơi", "yêu Noya", "mc", tên MC tự đặt). Không phân biệt hoa thường / dấu. */
  callsMc(t) {
    if (/\b(mc|bot)\b/i.test(t)) return true;
    const b = bareText(t);
    const names = [this.mcName(), this.s.mcName, (this.modelList().find((x) => x.id === this.s.model) || {}).name]
      .filter(Boolean)
      .map((x) => bareText(x))
      .filter((x) => x.length >= 2);
    return names.some((nm) => new RegExp(`(^|\\s)${nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(b));
  }

  worthReply(user, t, now) {
    const n = norm(t);
    const callsMc = this.callsMc(t) || /\b(ad|admin)\b/i.test(t);
    if (this.callsMc(t)) return this.notRepeat(user, n, now); // gọi đúng tên MC: luôn trả lời (trừ khi lặp lại y hệt)
    if (t.length < 2 || !/\p{L}/u.test(t)) return false; // "1", "??", chỉ biểu tượng
    if (/https?:\/\/|www\./i.test(t)) return false;
    if (/@\S+/.test(t) && !callsMc) return false; // có @tên: người xem đang trả lời nhau
    // bàn về nước đi / nhắc nước cho người chơi: "đi 34 56 là ngon", "53 37", "e4", "mã f3" -> để người chơi tự xử lý
    const SQ = '(?:[1-9]|[1-5]\\d|6[0-4])';
    if (new RegExp(`(?:^|\\D)${SQ}\\s*[-,.>\\s]\\s*${SQ}(?:\\D|$)`).test(t)) return false;
    if (/(?:^|[^a-z])[a-h][1-8](?:[^a-z0-9]|$)/i.test(t) || /\b[KQRBN]x?[a-h][1-8]\b/.test(t)) return false;
    if (/\b(đi|nước|ăn|chiếu|nhập thành|phong hậu)\b.*\d/i.test(t) && !callsMc) return false;
    if (!callsMc && /^(hi+|hello+|helo|alo+|chào|chao|xin chào|hey|yo|ok+|oke|uk|ừ|ờ|vâng|dạ|haha+|hihi+|kk+|=+\)+)( (cả nhà|mọi người|mn|ae|all|shop|bạn|ad))?$/i.test(n)) return false;
    if (!callsMc && n.split(' ').length < 2 && !/\?/.test(t)) return false; // 1 chữ, không hỏi
    return this.notRepeat(user, n, now);
  }

  /** Hỏi về ván cờ (thế cờ gì, khai cuộc, ai thắng...): đưa thông tin thật cho AI, khỏi đoán bừa. */
  chessFacts(text) {
    const b = bareText(text);
    if (!/(the co|khai cuoc|the nao|ai (dang )?(thang|hon|loi)|ben nao|tran nay|van nay|nuoc (nay|vua)|danh gia|uu the)/.test(b)) return '';
    const m = this.hub.match;
    if (!m || m.phase !== 'playing') return 'Hiện chưa có ván nào đang đánh.\n';
    const P = m.players || {};
    const names = { X: (P.X && P.X.name) || 'bên trắng', O: (P.O && P.O.name) || 'bên đen' };
    const parts = [];
    const op = this.khaiCuoc.last;
    parts.push(op ? `Khai cuộc ván này: ${op.vi} (tiếng Anh: ${op.en}).` : 'Ván này chưa theo khai cuộc nào có tên quen thuộc.');
    parts.push(`Máy chấm Stockfish: ${this.banCo.standing(names)}.`);
    return 'Thông tin thật về ván cờ (dùng đúng, đừng bịa): ' + parts.join(' ') + '\n';
  }

  notRepeat(user, n, now) {
    this.lastByUser = this.lastByUser || new Map();
    const prev = this.lastByUser.get(user.id);
    this.lastByUser.set(user.id, { n, at: now });
    if (this.lastByUser.size > 500) this.lastByUser.clear();
    return !(prev && prev.n === n && now - prev.at < 120000); // lặp lại y hệt trong 2 phút: bỏ
  }

  onJoin(user, now = Date.now()) {
    if (!user || !user.id || this.demo()) return;
    const { newVisit } = this.nho.seen(user, now);
    if (!newVisit || !this.s.on || !this.s.greetOn) return;
    const line = this.nho.welcomeBack(user, now);
    if (line && this.quiet(now, 1500)) this.say(line, { face: 'vui', prio: 1, kind: 'greet' });
  }

  onGift(user, gift) {
    if (!user || !user.id || !gift || this.demo()) return;
    this.nho.gift(user, gift.name, (Number(gift.diamonds) || 0) * (Number(gift.count) || 1));
  }

  onMove(e) {
    if (!this.s.on || !this.s.commentOn) return;
    this.banCo.onMove(e);
    this.khaiCuoc.onMove(e);
  }

  /** Vài ván: nhận ra khai cuộc đầu ván (khai-cuoc.js) và nói tên. */
  onOpening(o, tries = 0) {
    const match = this.hub.match;
    if (!this.s.on || !this.s.commentOn || !match || match.phase !== 'playing') return;
    if (!this.quiet(Date.now(), 2000)) {
      if (tries < 10) setTimeout(() => this.onOpening(o, tries + 1), 2000); // chờ yên rồi mới nói
      return;
    }
    this.lastCommentAt = Date.now();
    if (this.ai.ready()) {
      const q = `Ván cờ đang theo khai cuộc: ${o.vi} (tên tiếng Anh: ${o.en}). Nói 1 câu ngắn (dưới 30 chữ) kiểu "hình như đây là ${o.ho} đó cả nhà", kèm 1 ý rất ngắn về đặc điểm khai cuộc này. Gọi đúng tên tiếng Việt.`;
      this.ask([{ role: 'user', content: q }], { prio: 2, kind: 'comment', maxTokens: 120 });
    } else {
      this.say(this.pickFresh(OPENING_LINES, { ten: o.vi }), { face: 'vui', prio: 2, kind: 'comment' });
    }
  }

  onGameOver() {
    /* kết quả do game tự đọc (lời trọng tài); MC ảo bình luận thêm ở tick() khi sang pha finished */
  }

  onMoment(m) {
    if (!this.s.on || !this.s.commentOn) return;
    const match = this.hub.match;
    if (!match || match.phase !== 'playing' || (match.gameSeq || 0) !== m.seq) return;
    const now = Date.now();
    const gap = (this.s.commentGapSec || 15) * 1000 * (m.weight >= 3 ? 0.5 : 1);
    if (now - this.lastCommentAt < gap) return;
    if (!this.quiet(now, m.weight >= 3 ? 800 : 2000)) return; // đang có người nói: bỏ, không đọc dồn
    this.lastCommentAt = now;
    const names = { X: (match.players.X && match.players.X.name) || 'bên trắng', O: (match.players.O && match.players.O.name) || 'bên đen' };
    if (m.kind === 'tot' && Math.random() < 0.5) return; // nước tốt: nói thưa thôi
    const label = { ho: 'nước hớ nặng', sai: 'nước sai lầm', hay: 'nước rất hay (gần như nước duy nhất tốt)', lat: 'nước làm lật thế cờ', tot: 'nước tốt, đúng nước máy chọn' }[m.kind];
    if (this.ai.ready()) {
      const q =
        `Bình luận 1 câu thật ngắn (dưới 25 chữ) như bình luận viên bóng đá về nước vừa đi: ${m.name} (bên ${m.color}) đi ${m.move}. ` +
        'Giữ NGUYÊN cách ghi nước đi như trên (số ô của bàn cờ), không đổi sang kiểu e4 / f3. ' +
        'Dùng từ sống động hợp với loại nước đi (vd nước hay: "quá cao tay", "đọc cờ sâu"; nước hớ: "toang rồi", "tặng quà cho đối thủ"), gọi tên hoặc bên trắng/đen. ' +
        `Máy chấm: đây là ${label}${m.best && m.kind !== 'hay' ? `, nước tốt hơn là ${m.best}` : ''}. Hiện tại ${this.banCo.standing(names)}.`;
      this.ask([{ role: 'user', content: q }], { prio: 2, kind: 'comment', maxTokens: 120 });
    } else {
      this.say(this.pickFresh(FALLBACK_LINES[m.kind], m), { face: FACE_OF[m.kind], prio: 2, kind: 'comment' });
    }
  }

  /** Gọi đều đặn (hub.tick). */
  tick(now = Date.now()) {
    if (!this.s.on) return;
    const match = this.hub.match;
    const phase = match ? match.phase : 'lobby';
    if (phase !== this.lastPhase) {
      const prev = this.lastPhase;
      this.lastPhase = phase;
      if (phase === 'playing' && prev !== 'playing') this.onGameStart(match);
      if (phase === 'finished' && prev === 'playing') setTimeout(() => this.onGameEnd(match), 5000);
    }
    this.pumpChat(now, phase);
    this.idleTalk(now, phase);
    this.prefetchCues();
  }

  /** Giọng VieNeu chạy bằng CPU (mỗi câu 1-2 giây): đọc trước lời của game ngay khi có, để màn hình LIVE phát được liền. */
  prefetchCues() {
    const usesVn = String(this.s.voiceMc).startsWith('vn:') || String(this.s.voiceRef).startsWith('vn:');
    this.vieneu.wanted = (this.s.on && usesVn) || Date.now() < this.vieneu.manualUntil; // manualUntil: người dùng vừa bấm bật / thu giọng
    if (!this.vieneu.wanted) return;
    this.vieneu.poll();
    if (!this.vieneu.st.ready) return;
    const cues = (this.hub.match && this.hub.match.voice && this.hub.match.voice.cues) || [];
    for (const c of cues) {
      if (this.prefetched.has(c.id)) continue;
      this.prefetched.add(c.id);
      if (Date.now() - (c.at || 0) > 15000) continue;
      const voice = this.s.oneVoice || c.role !== 'ref' ? this.s.voiceMc : this.s.voiceRef;
      if (String(voice).startsWith('vn:')) this.giong.doc(c.text, voice, null).catch(() => {});
    }
    if (this.prefetched.size > 500) this.prefetched = new Set(Array.from(this.prefetched).slice(-100));
  }

  /** Phòng im lặng lâu: MC tự bắt chuyện (học theo yoki: không để LIVE "chết"). */
  idleTalk(now, phase) {
    if (!this.s.idleTalk || this.thinking) return;
    if (!['lobby', 'playing'].includes(phase)) return;
    const quiet = now - Math.max(this.lastSpokeAt, this.lastChatAt, this.lastCueAt());
    if (quiet < this.s.idleSec * 1000 || !this.quiet(now, 4000)) return;
    this.lastSpokeAt = now; // không hỏi dồn
    const names = (() => {
      const P = (this.hub.match && this.hub.match.players) || {};
      return { X: (P.X && P.X.name) || 'bên trắng', O: (P.O && P.O.name) || 'bên đen' };
    })();
    if (!this.ai.ready()) {
      this.say(this.pickFresh(IDLE_LINES[phase]), { face: 'vui', prio: 1, kind: 'idle' });
      return;
    }
    const q =
      phase === 'playing'
        ? `Phòng đang im lặng. Ván cờ đang diễn ra (${this.banCo.standing(names)}). Hãy tự bắt chuyện cho vui: hỏi khán giả đoán ai thắng, trêu nhẹ người đang suy nghĩ lâu, hoặc kể 1 mẹo cờ vua ngắn. 1-2 câu.`
        : 'Phòng đang im lặng, đang chờ ván mới. Hãy tự bắt chuyện cho vui: hỏi han khán giả, đố 1 câu về cờ vua, hoặc kể 1 chuyện vui ngắn về cờ. Không nhắc tới quà, tim, follow. 1-2 câu.';
    this.thinking = true;
    this.ask([{ role: 'user', content: q }], { prio: 1, kind: 'idle', maxTokens: 140 }).finally(() => (this.thinking = false));
  }

  /** Lúc game vừa đọc lời điều phối / trọng tài gần nhất. */
  /**
   * Phòng đang yên (không ai đang nói): dùng trước mọi câu MC TỰ nói (trả lời bình luận, bình luận nước, bắt chuyện, khai cuộc)
   * để không đọc dồn dập. Tính cả lời game (cue) đang chờ đọc. gapMs = khoảng nghỉ tối thiểu sau câu trước.
   */
  quiet(now = Date.now(), gapMs = 2500) {
    let until = this.talkUntil || 0;
    const cues = (this.hub.match && this.hub.match.voice && this.hub.match.voice.cues) || [];
    let t = 0;
    for (const c of cues.slice(-12)) {
      if (!c || !c.at) continue;
      t = Math.max(t, c.at) + estSec(c.text) * 1000; // cue đọc nối tiếp nhau
    }
    until = Math.max(until, t);
    return now >= until + gapMs;
  }

  lastCueAt() {
    const c = this.hub.match && this.hub.match.voice && this.hub.match.voice.cues;
    return c && c.length ? Number(c[c.length - 1].at) || 0 : 0;
  }

  onGameStart(match) {
    if (!this.ai.ready() || !this.s.commentOn) return;
    const st = this.hub.stats;
    const line = (k) => {
      const p = match.players[k];
      if (!p) return '';
      const rec = st && st.record ? st.record(p.id) : null;
      const mem = this.nho.lineFor(p, rec);
      return `${p.name} cầm quân ${k === 'X' ? 'trắng' : 'đen'}` + (rec ? ` (Elo ${rec.elo || 1200}${rec.streak > 1 ? `, chuỗi thắng ${rec.streak}` : ''})` : '') + (mem ? `. ${mem}` : '');
    };
    const q = `Ván cờ mới bắt đầu. ${line('X')}. ${line('O')}. Giới thiệu 2 kỳ thủ thật ngắn (1-2 câu), tạo không khí hào hứng.`;
    this.ask([{ role: 'user', content: q }], { prio: 2, kind: 'start', maxTokens: 160 });
  }

  onGameEnd(match) {
    if (!this.ai.ready() || !this.s.commentOn || !match.result) return;
    const r = match.result;
    const q = `Ván cờ vừa kết thúc: ${r.text || ''}${r.note ? ' (' + r.note + ')' : ''}. Nói 1 câu ngắn chúc mừng người thắng và động viên người thua (nếu hòa thì khen cả hai).`;
    this.ask([{ role: 'user', content: q }], { prio: 2, kind: 'end', maxTokens: 120 });
  }

  pumpChat(now, phase) {
    if (this.thinking || !this.chatQueue.length || !this.ai.ready()) return;
    if (!this.quiet(now, 3000)) return; // đang có người nói: chờ
    // gọi đúng tên MC: trả lời nhanh hơn (chỉ cần cách câu trước 4 giây)
    const called = this.chatQueue.some((c) => c.called);
    const gap = called ? 4000 : (phase === 'playing' ? this.s.chatGapPlayingSec : this.s.chatGapSec) * 1000;
    if (now - this.lastChatAt < gap) return;
    // gọi tên MC > câu hỏi > câu mới nhất; bỏ câu quá cũ
    this.chatQueue = this.chatQueue.filter((c) => now - c.at < (c.called ? 45000 : 25000));
    if (!this.chatQueue.length) return;
    let i = this.chatQueue.map((c) => c.called).lastIndexOf(true);
    if (i < 0) i = this.chatQueue.map((c) => c.ask).lastIndexOf(true);
    const c = this.chatQueue.splice(i >= 0 ? i : this.chatQueue.length - 1, 1)[0];
    this.chatQueue.length = 0;
    this.lastChatAt = now;
    this.thinking = true;
    const st = this.hub.stats;
    const rec = st && st.record ? st.record(c.user.id) : null;
    const mem = this.nho.lineFor(c.user, rec);
    const ex = this.hoc.examples(c.text); // hỏi đáp cũ giống câu này, đã trả lời "trúng"
    const exLine = ex.length ? 'Lần trước có người hỏi giống vậy, câu trả lời được khen (học cách trả lời, đừng chép nguyên văn): ' + ex.map((r) => `"${r.hoi}" -> "${r.dap}"`).join(' | ') + '\n' : '';
    const q =
      (mem ? mem + '\n' : '') +
      exLine +
      (asksRules(c.text) ? gameRules(this.hub.cfg || {}, this.hub.match) + '\n' : '') +
      this.chessFacts(c.text) +
      `Người xem ${c.user.name} bình luận: "${c.text}". Trả lời họ. ` +
      (c.called
        ? 'Họ đang gọi đúng tên bạn: LUÔN trả lời, thân thiện, gọi tên họ (nếu được khen / tỏ tình thì đáp lại dễ thương, lém lỉnh nhưng lịch sự).'
        : 'Nếu bình luận không cần MC trả lời (spam, vô nghĩa, người xem đang trả lời nhau, bàn hoặc nhắc nước đi cho người chơi, chửi bới, nhạy cảm, đã trả lời rồi) thì chỉ viết đúng [bỏ qua].');
    this.ask([{ role: 'user', content: q }], { prio: 2, kind: 'chat', who: c.user })
      .then((it) => {
        if (it && !this.demo()) this.hoc.record(c.user, c.text, it.text, { phase: this.hub.match ? this.hub.match.phase : '' });
      })
      .finally(() => (this.thinking = false));
  }

  // ------------------------------------------------------------------ cho màn hình LIVE + bảng điều khiển
  modelList() {
    const now = Date.now();
    if (now - this.modelsAt > 15000) {
      this.models = listModels(path.join(__dirname, '..', '..', 'public', 'mc-ao', 'nhan-vat'), this.userDir);
      this.modelsAt = now;
      // nhân vật mặc định: nhân vật tự thêm (vd Noya) nếu có, cho tới khi người dùng tự chọn nhân vật khác
      const own = (this.models || []).find((x) => String(x.id).startsWith('nv:'));
      if (own && !this.s.modelPicked && this.s.model !== own.id) {
        this.s.model = own.id;
        this.save();
      }
    }
    return this.models;
  }

  view() {
    const models = this.modelList();
    const m = models.find((x) => x.id === this.s.model) || models[0] || null;
    const credit = m ? this.s.credits[m.id] || m.credit || '' : '';
    const hideOn = !!(m && m.preset && (this.s.hideParts || {})[m.id] !== false);
    return {
      on: this.s.on,
      readGame: this.s.readGame,
      oneVoice: this.s.oneVoice,
      oldVoice: this.s.oldVoice,
      chatOn: this.s.chatOn,
      commentOn: this.s.commentOn,
      greetOn: this.s.greetOn,
      frame: this.s.frame,
      size: this.s.size || 100,
      dx: this.s.dx || 0,
      dy: this.s.dy || 0,
      volume: this.s.volume,
      voiceMc: this.s.voiceMc,
      voiceRef: this.s.voiceRef,
      voices: VOICES,
      vieneu: this.vieneu.view(),
      laughs: this.laughPack().urls, // tiếng cười thật màn hình LIVE phát (cuoi.js)
      laughKind: this.laughPack().kind,
      laughOwn: this.cuoi.list(), // tiếng cười tự thu (data/tieng-cuoi)
      laughDefault: this.s.laughDefault,
      chatGapSec: this.s.chatGapSec,
      chatGapPlayingSec: this.s.chatGapPlayingSec,
      commentGapSec: this.s.commentGapSec,
      persona: this.s.persona,
      personaFor: this.s.model,
      mcName: this.s.mcName,
      mcNameShown: this.mcName(),
      idleTalk: this.s.idleTalk,
      idleSec: this.s.idleSec,
      aiModel: this.s.aiModel,
      aiUrl: this.s.aiUrl,
      model: m ? { id: m.id, url: m.url, credit, hide: hideOn ? m.preset.an : [], preset: m.preset ? m.preset.label : '', hideOn } : null,
      models: models.map((x) => ({ id: x.id, name: x.name, user: x.user, credit: this.s.credits[x.id] || x.credit || '' })),
      items: this.s.on ? this.items.slice(-8) : [],
      ai: this.ai.status(),
      giong: this.giong.status(),
      remembered: this.nho.count(),
      hoc: this.hoc.view(),
      folder: this.userDir,
    };
  }
}

module.exports = { McAo };
