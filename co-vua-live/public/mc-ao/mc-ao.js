/*
 * MC ẢO TRÊN MÀN HÌNH LIVE (nhân vật Live2D ở góc dưới bên phải).
 *
 *  - Nhân vật chỉ hiện TỪ NGỰC TRỞ LÊN: tự đo hình nhân vật rồi phóng to phần đầu + ngực, đặt sát đáy khung.
 *  - NHÉP MIỆNG theo đúng độ to của giọng đang phát (WebAudio).
 *  - BIỂU CẢM: vui / buồn / ngạc nhiên / ngại / giận - điều khiển mắt, lông mày, khóe miệng, má, nghiêng đầu
 *    (dùng được cả với nhân vật không có sẵn biểu cảm, vd Noya bản miễn phí).
 *  - CHỮ THOẠI: câu đang nói hiện trong bong bóng cạnh nhân vật.
 *  - Hàng đợi lời nói: đọc lần lượt, không đè nhau; câu quá cũ thì bỏ.
 *
 * Thư viện (thư mục lib/): PixiJS 7 (MIT), pixi-live2d-display bản lipsyncpatch (MIT),
 * Live2D Cubism Core (của Live2D Inc., tải bản mới nhất từ trang Live2D, mất mạng thì dùng bản đi kèm).
 */

import { hasLaugh, hasWords, laughWhere } from './cuoi.js';
const LIB = '/mc-ao/lib/';
const CORE_ONLINE = 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';

// Mỗi cảm xúc = cộng thêm vào các thông số chuẩn của Live2D (thông số nào nhân vật không có thì bỏ qua)
const FACES = {
  vui: { ParamEyeLSmile: 1, ParamEyeRSmile: 1, ParamMouthForm: 1, ParamBrowLY: 0.3, ParamBrowRY: 0.3, ParamCheek: 0.6, ParamAngleZ: 6 },
  buon: { ParamMouthForm: -0.9, ParamBrowLY: -0.6, ParamBrowRY: -0.6, ParamBrowLForm: -0.5, ParamBrowRForm: -0.5, ParamEyeLOpen: -0.25, ParamEyeROpen: -0.25, ParamAngleY: -10 },
  ngac_nhien: { ParamEyeLOpen: 0.35, ParamEyeROpen: 0.35, ParamBrowLY: 1, ParamBrowRY: 1, ParamMouthOpenY: 0.25, ParamAngleY: 6 },
  ngai: { ParamCheek: 1, ParamEyeLSmile: 0.5, ParamEyeRSmile: 0.5, ParamMouthForm: 0.4, ParamAngleX: -12, ParamAngleZ: -7, ParamEyeBallX: -0.6 },
  gian: { ParamBrowLForm: -1, ParamBrowRForm: -1, ParamBrowLAngle: -1, ParamBrowRAngle: -1, ParamMouthForm: -1, ParamEyeLOpen: -0.2, ParamEyeROpen: -0.2, ParamAngleZ: -4 },
};
export const FACE_NAMES = Object.keys(FACES);

// Phần hiện của nhân vật (tính từ đỉnh đầu): nguc = đầu + ngực, nua = nửa người, toan = cả người
const FRAMES = { nguc: 0.3, nua: 0.55, toan: 1 };

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      reject(new Error('Không tải được ' + src));
    };
    document.head.appendChild(s);
  });
}

let libsPromise = null;
function loadLibs() {
  if (libsPromise) return libsPromise;
  libsPromise = (async () => {
    if (!window.Live2DCubismCore) {
      try {
        await loadScript(CORE_ONLINE);
      } catch (e) {
        /* mất mạng / bị chặn: dùng bản đi kèm */
      }
      if (!window.Live2DCubismCore) await loadScript(LIB + 'live2dcubismcore.min.js');
    }
    if (!window.PIXI) await loadScript(LIB + 'pixi.min.js');
    if (!(window.PIXI && window.PIXI.live2d)) await loadScript(LIB + 'cubism4.min.js');
  })();
  libsPromise.catch(() => (libsPromise = null));
  return libsPromise;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class McAo {
  /**
   * @param {HTMLElement} mount  khung chứa nhân vật (CSS đặt vị trí, kích thước)
   * @param {object} opts { fallbackSpeak(item) -> Promise (giọng dự phòng khi không có file tiếng), log }
   */
  constructor(mount, opts = {}) {
    this.mount = mount;
    this.opts = opts;
    this.app = null;
    this.model = null;
    this.modelUrl = '';
    this.frame = 'nguc';
    this.muted = false;
    this.volume = 1;
    this.queue = [];
    this.current = null;
    this.mouth = 0;
    this.fakeTalk = false;
    this.face = { name: null, weight: 0, target: 0, until: 0 };
    this.params = null; // { ids, values, min, max, index: Map }
    this.loadSeq = 0;
    this.hideIds = []; // mã các mảnh hình (ArtMesh) cần ẩn, vd mặt nạ của Noya
    this.hideIdx = [];

    this.stageEl = document.createElement('div');
    this.stageEl.className = 'mcao-stage';
    this.bubble = document.createElement('div');
    this.bubble.className = 'mcao-bubble hidden';
    this.credit = document.createElement('div');
    this.credit.className = 'mcao-credit';
    mount.append(this.stageEl, this.bubble, this.credit);

    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.actx = null;
    this.analyser = null;
    this.buf = null;
    this.bubbleTimer = null;
    this.ro = new ResizeObserver(() => this.reframe());
    this.ro.observe(mount);
  }

  // ------------------------------------------------------------------ nhân vật
  async setModel(url, credit = '') {
    this.credit.textContent = credit || '';
    if (!url || url === this.modelUrl) return;
    this.modelUrl = url;
    const seq = ++this.loadSeq;
    await loadLibs();
    if (!this.app) {
      this.app = new PIXI.Application({ backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1), resizeTo: this.stageEl });
      this.stageEl.appendChild(this.app.view);
    }
    const model = await PIXI.live2d.Live2DModel.from(url, { autoInteract: false, autoUpdate: true });
    if (seq !== this.loadSeq) {
      model.destroy();
      return;
    }
    if (this.model) {
      this.app.stage.removeChild(this.model);
      this.model.destroy();
    }
    this.model = model;
    this.app.stage.addChild(model);
    const core = model.internalModel.coreModel;
    const p = core && core._model && core._model.parameters;
    this.params = p ? { ids: p.ids, values: p.values, min: p.minimumValues, max: p.maximumValues, index: new Map(Array.from(p.ids).map((id, i) => [id, i])) } : null;
    model.internalModel.on('beforeModelUpdate', () => this.applyParams());
    // ẩn mảnh hình: sau khi tính xong hình mỗi khung, đặt độ đậm các mảnh đó = 0
    const D = core && core._model && core._model.drawables;
    if (D && typeof core.update === 'function') {
      const orig = core.update.bind(core);
      core.update = () => {
        orig();
        for (const i of this.hideIdx) D.opacities[i] = 0;
      };
      this.drawableIds = Array.from(D.ids);
    }
    this.setHidden(this.hideIds, true);
    this.box = null;
    // chờ 1 nhịp để nhân vật vẽ xong tư thế đầu tiên rồi mới đo
    setTimeout(() => this.measure(), 250);
  }

  /** Ẩn các mảnh hình theo mã (ArtMesh...) - dùng cho chi tiết như mặt nạ. */
  setHidden(ids, force = false) {
    ids = Array.isArray(ids) ? ids : [];
    if (!force && ids.join() === this.hideIds.join()) return;
    this.hideIds = ids;
    const all = this.drawableIds || [];
    this.hideIdx = ids.map((id) => all.indexOf(id)).filter((i) => i >= 0);
  }

  setFrame(frame) {
    if (!FRAMES[frame] || frame === this.frame) return;
    this.frame = frame;
    this.reframe();
  }

  /** Đo phần có hình của nhân vật (bỏ phần trong suốt), trên 1 ảnh chụp thu nhỏ (cao ~600 điểm ảnh). */
  measure() {
    const m = this.model;
    if (!m || !this.app) return;
    let rt = null;
    try {
      const lb = m.getLocalBounds();
      const r = Math.min(1, 600 / Math.max(1, lb.height));
      rt = this.app.renderer.generateTexture(m, { resolution: r, region: lb });
      const px = this.app.renderer.extract.pixels(rt);
      const total = px.length / 4;
      const w = Math.max(1, Math.round(Math.sqrt((total * lb.width) / lb.height)));
      const h = Math.round(total / w);
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (px[(y * w + x) * 4 + 3] > 24) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
      if (x1 < 0) {
        this.measureTries = (this.measureTries || 0) + 1;
        if (this.measureTries < 20) setTimeout(() => this.measure(), 500); // chưa vẽ xong
        return;
      }
      // đường giữa của phần đầu (trọng tâm phần có hình trong 20% trên cùng): tóc dài / áo choàng lệch không kéo lệch khung
      const band = y0 + (y1 - y0) * 0.2;
      let sx = 0, n = 0;
      for (let y = y0; y < band; y++)
        for (let x = x0; x <= x1; x++)
          if (px[(y * w + x) * 4 + 3] > 24) {
            sx += x;
            n++;
          }
      const cx = n ? sx / n : (x0 + x1) / 2;
      const kx = lb.width / w, ky = lb.height / h; // điểm ảnh ảnh chụp -> toạ độ riêng của nhân vật
      this.box = {
        x0: lb.x + x0 * kx, x1: lb.x + x1 * kx, y0: lb.y + y0 * ky, y1: lb.y + y1 * ky, cx: lb.x + cx * kx,
        full: (y1 - y0) / Math.max(1, x1 - x0) > 1.7,
      };
      this.reframe();
    } catch (e) {
      (this.opts.log || console.warn)('MC ảo: không đo được nhân vật', e);
    } finally {
      if (rt) rt.destroy(true);
    }
  }

  reframe() {
    const m = this.model, B = this.box;
    if (!m || !B || !this.app) return;
    const W = this.stageEl.clientWidth, H = this.stageEl.clientHeight;
    if (!W || !H) return;
    // nhân vật vốn chỉ có nửa người (nhiều mẫu VTube Studio): "ngực trở lên" = khoảng 60% hình
    const k = this.frame === 'toan' ? 1 : B.full ? FRAMES[this.frame] : Math.min(1, FRAMES[this.frame] * 2);
    const regionH = (B.y1 - B.y0) * k;
    const regionW = (B.x1 - B.x0) * (B.full && this.frame !== 'toan' ? 0.6 : 1);
    const f = Math.min((H * 0.96) / regionH, (W * 0.98) / Math.max(1, regionW));
    m.scale.set(f);
    m.position.set(W / 2 - B.cx * f, H - (B.y0 + regionH) * f);
  }

  // ------------------------------------------------------------------ thông số mỗi khung hình
  applyParams() {
    const P = this.params;
    if (!P) return;
    const add = (id, d) => {
      const i = P.index.get(id);
      if (i === undefined) return;
      P.values[i] = clamp(P.values[i] + d, P.min[i], P.max[i]);
    };
    // miệng
    let mouthTarget = 0;
    if (this.analyser && this.current && !this.audio.paused) {
      this.analyser.getFloatTimeDomainData(this.buf);
      let s = 0;
      for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
      const rms = Math.sqrt(s / this.buf.length);
      mouthTarget = clamp((rms - 0.012) * 9, 0, 1);
    } else if (this.fakeTalk) {
      const t = performance.now() / 1000;
      mouthTarget = clamp(0.45 + 0.4 * Math.sin(t * 17) * Math.sin(t * 5.3), 0, 0.9);
    }
    this.mouth += (mouthTarget - this.mouth) * (mouthTarget > this.mouth ? 0.6 : 0.35);
    if (this.mouth > 0.02) {
      add('ParamMouthOpenY', this.mouth);
      add('ParamMouthForm', 0.15 * Math.sin(performance.now() / 160) * this.mouth);
    }
    // biểu cảm (mờ dần vào / ra)
    const F = this.face;
    const now = performance.now();
    if (F.until && now > F.until) {
      F.target = 0;
      F.until = 0;
    }
    F.weight += (F.target - F.weight) * 0.08;
    if (F.name && F.weight > 0.01) for (const [id, d] of Object.entries(FACES[F.name] || {})) add(id, d * F.weight);
    // hơi nhìn sang trái (về phía bàn cờ) cho tự nhiên
    add('ParamAngleX', -6);
    add('ParamEyeBallX', -0.25);
    // ĐANG NÓI: gật gù theo nhịp giọng, người hơi đung đưa - nhìn như người thật đang nói chuyện
    const t = now / 1000;
    const talk = this.talkLevel || 0;
    const speaking = !!this.current && (this.mouth > 0.02 || this.fakeTalk);
    this.talkLevel = talk + ((speaking ? 1 : 0) - talk) * 0.05;
    if (this.talkLevel > 0.01) {
      const k = this.talkLevel;
      add('ParamAngleY', k * (3 * Math.sin(t * 5.2) + 6 * this.mouth));
      add('ParamAngleX', k * 4 * Math.sin(t * 1.3));
      add('ParamAngleZ', k * 2.5 * Math.sin(t * 0.9));
      add('ParamBodyAngleX', k * 2 * Math.sin(t * 1.1));
    }
    // CƯỜI (câu có "haha", "hì hì"...): mắt cười, rung vai, đầu lắc nhẹ.
    // Có file tiếng cười thật: chỉ rung lúc đang phát tiếng cười; không có: rung suốt câu như cũ.
    if (this.current && this.current.laugh && (this.laughing || (speaking && !this.current.laughClip))) {
      add('ParamEyeLSmile', 0.8);
      add('ParamEyeRSmile', 0.8);
      add('ParamMouthForm', 0.6);
      add('ParamAngleZ', 3 * Math.sin(t * 13));
      add('ParamBodyAngleY', 3 * Math.abs(Math.sin(t * 13)));
    }
  }

  setFace(name, ms = 6000) {
    if (!FACES[name]) {
      this.face.target = 0;
      return;
    }
    this.face.name = name;
    this.face.target = 1;
    this.face.until = performance.now() + ms;
  }

  // ------------------------------------------------------------------ lời nói
  setMuted(m) {
    this.muted = !!m;
    this.audio.muted = this.muted;
  }

  setVolume(v) {
    this.volume = clamp(Number(v) || 0, 0, 1);
    this.audio.volume = this.volume;
  }

  /** item = { id, text, face, audio (đường dẫn file tiếng hoặc ''), prio, at (giờ máy), maxAge } */
  say(item) {
    if (!item || !item.text) return;
    this.queue.push({ ...item, laugh: hasLaugh(item.text), queuedAt: Date.now() });
    this.queue.sort((a, b) => (b.prio || 2) - (a.prio || 2) || a.queuedAt - b.queuedAt);
    if (this.queue.length > 12) this.queue.length = 12;
    if (!this.current) this.next();
  }

  stop() {
    this.queue.length = 0;
    try {
      this.audio.pause();
    } catch (e) {}
    this.current = null;
    this.fakeTalk = false;
  }

  busy() {
    return !!this.current || this.queue.length > 0;
  }

  ensureAudioGraph() {
    if (this.analyser) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.actx = new AC();
      const src = this.actx.createMediaElementSource(this.audio);
      this.analyser = this.actx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.buf = new Float32Array(this.analyser.fftSize);
      src.connect(this.analyser);
      this.analyser.connect(this.actx.destination);
    } catch (e) {
      this.analyser = null;
    }
  }

  /** Gọi khi người dùng bấm vào trang (trình duyệt chỉ cho phát tiếng sau 1 lần bấm). */
  unlock() {
    this.ensureAudioGraph();
    if (this.actx && this.actx.state === 'suspended') this.actx.resume().catch(() => {});
  }

  async next() {
    const now = Date.now();
    while (this.queue.length) {
      const it = this.queue.shift();
      const age = now - it.queuedAt;
      if (age > (it.maxAge || (it.prio >= 3 ? 60000 : 20000))) continue;
      if ((it.prio || 2) <= 1 && this.queue.length >= 2) continue; // đang dồn: bỏ câu phụ (bắt chuyện, chào)
      this.current = it;
      break;
    }
    const it = this.current;
    if (!it) return;
    if (it.face) this.setFace(it.face, 4000 + it.text.length * 90);
    this.showBubble(it.text, it.role);
    // tiếng cười thật (file trong data/tieng-cuoi) trước hoặc sau câu
    it.laughClip = it.laugh && !this.muted && this.opts.laughClip ? this.opts.laughClip(it) : null;
    const where = it.laughClip ? laughWhere(it.text) : null;
    if (where === 'truoc') await this.playLaugh(it.laughClip);
    if (hasWords(it.text) || !it.laughClip) {
      try {
        if (it.audio && !this.muted) await this.playAudio(it.audio);
        else if (!this.muted) await this.playFallback(it);
      } catch (e) {
        try {
          if (!this.muted) await this.playFallback(it);
        } catch (e2) {}
      }
    }
    if (where === 'sau') await this.playLaugh(it.laughClip);
    this.hideBubbleSoon();
    this.current = null;
    setTimeout(() => this.next(), 700); // nghỉ một nhịp giữa 2 câu, không đọc dồn
  }

  playAudio(url) {
    this.ensureAudioGraph();
    if (this.actx && this.actx.state === 'suspended') this.actx.resume().catch(() => {});
    return new Promise((resolve, reject) => {
      const a = this.audio;
      let done = false;
      const end = (ok) => {
        if (done) return;
        done = true;
        a.onended = a.onerror = null;
        clearTimeout(guard);
        ok ? resolve() : reject(new Error('audio'));
      };
      a.onended = () => end(true);
      a.onerror = () => end(false);
      const guard = setTimeout(() => end(true), 45000);
      a.src = url;
      a.volume = this.volume;
      a.play().catch(() => end(false));
    });
  }

  async playLaugh(url) {
    this.laughing = true;
    try {
      await this.playAudio(url);
    } catch (e) {
      /* file hỏng: bỏ qua */
    } finally {
      this.laughing = false;
    }
  }

  async playFallback(it) {
    if (!this.opts.fallbackSpeak) return;
    this.fakeTalk = it.role !== 'ref' && this.opts.fakeTalkOnFallback !== false;
    try {
      await this.opts.fallbackSpeak(it);
    } finally {
      this.fakeTalk = false;
    }
  }

  showBubble(text, role) {
    clearTimeout(this.bubbleTimer);
    this.bubble.textContent = text;
    this.bubble.classList.toggle('ref', role === 'ref');
    this.bubble.classList.remove('hidden');
  }

  hideBubbleSoon() {
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => this.bubble.classList.add('hidden'), 2500);
  }

  destroy() {
    this.stop();
    this.ro.disconnect();
    if (this.app) this.app.destroy(true, { children: true });
    this.app = null;
    this.model = null;
    this.mount.innerHTML = '';
  }
}
