/*
 * GẮN MC ẢO VÀO MÀN HÌNH LIVE (live.js gọi).
 *  - Bật MC ảo ở bảng điều khiển: nhân vật hiện ở góc dưới bên phải, chữ thoại hiện trong bong bóng.
 *  - Lời của game (điều phối / trọng tài) được MC ảo đọc bằng giọng tiếng Việt của Edge thay cho giọng máy cũ.
 *    Không lấy được giọng Edge (mất mạng...) thì tự dùng lại giọng máy cũ.
 *  - Câu MC ảo tự nói (trả lời bình luận, bình luận ván cờ) lấy từ state.mcAo.items.
 */
import { McAo } from './mc-ao.js';
import { makePicker } from './cuoi.js';

// Nét mặt + giọng (nhanh/chậm, cao/thấp) theo từng loại lời của game
const CUE_FACE = {
  welcome: 'vui', lobbyStart: 'vui', farmStart: 'vui', greet: 'vui', greetFollow: 'vui', greetShare: 'vui', pickedPair: 'vui', pickedChamp: 'vui',
  congrats: 'vui', streak: 'vui', rankUp: 'vui', winGame: 'vui', winForfeit: 'vui', giftThanks: 'vui', giftBig: 'ngac_nhien',
  followThanks: 'vui', shareThanks: 'vui', remindFollow: 'vui', remindShare: 'vui', tourChampion: 'vui', confirmOk: 'vui',
  rankDown: 'buon', loseComfort: 'buon', confirmFail: 'buon', confirmFailNone: 'buon',
  lobbyWarn: 'ngac_nhien', confirmWarn: 'ngac_nhien', warn10: 'ngac_nhien', timeoutAuto: 'ngac_nhien', lobbyEmpty: 'ngai',
};

export function setupMcAo({ sceneWrap, voice }) {
  let mc = null;
  let on = false;
  let readGame = true;
  let oneVoice = true;
  let oldVoice = false;
  let laughs = [];
  const pickLaugh = makePicker();
  let voiceMc = '';
  let muted = false;
  const seen = new Set();
  let firstState = true;

  function fallbackSpeak(it) {
    // giọng máy cũ (Web Speech) - chỉ khi bật "mất giọng Edge thì dùng giọng máy cũ"; tắt thì chỉ hiện chữ
    if (!oldVoice) return new Promise((resolve) => setTimeout(resolve, Math.min(9000, 1200 + String(it.text || '').length * 70)));
    return new Promise((resolve) => {
      try {
        voice.speak({ role: it.role === 'ref' ? 'ref' : 'mc', text: it.text, prio: 3, at: Date.now(), noCaption: true }, true);
      } catch (e) {
        resolve();
        return;
      }
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (!voice.current || Date.now() - t0 > 30000) {
          clearInterval(iv);
          resolve();
        }
      }, 150);
    });
  }

  // BỐ CỤC KHI BẬT MC ẢO
  //  - màn dọc: nhân vật TO, chiếm 40% bên phải khung cảnh, cao hết khung; cột bảng (BẢNG CẢNH GIỚI + TOP TẶNG QUÀ + QUÀ VÁN NÀY)
  //    dời sang ngay bên trái nhân vật; "Cần biết" + logo ở bên trái cùng (mc-ao.css)
  //  - màn ngang: như cũ (QUÀ VÁN NÀY lên dưới TOP TẶNG QUÀ, nhân vật dưới BẢNG CẢNH GIỚI)
  //  Tắt MC ảo: mọi bảng về chỗ cũ.
  let mid = null;
  let home = null; // chỗ cũ của TOP TẶNG QUÀ / QUÀ VÁN NÀY
  let arranged = '';
  const layoutNow = () => (document.getElementById('stage') || document.body).dataset.layout || 'portrait';
  function restore() {
    const gt = document.getElementById('giftTop');
    const gr = document.getElementById('giftRound');
    if (home) {
      if (gt && home.gt) home.gt.parent.insertBefore(gt, home.gt.next && home.gt.next.parentNode === home.gt.parent ? home.gt.next : null);
      if (gr && home.gr) home.gr.parent.insertBefore(gr, home.gr.next && home.gr.next.parentNode === home.gr.parent ? home.gr.next : null);
    }
    if (mid) {
      mid.remove();
      mid = null;
    }
  }
  function arrange(onNow) {
    const want = onNow ? layoutNow() : '';
    if (want === arranged) return;
    const gt = document.getElementById('giftTop');
    const gr = document.getElementById('giftRound');
    const rc = document.getElementById('rightCol');
    if (!home && gt && gr) home = { gt: { parent: gt.parentNode, next: gt.nextSibling }, gr: { parent: gr.parentNode, next: gr.nextSibling } };
    restore();
    if (want === 'portrait' && rc) {
      // cột bảng bên trái nhân vật: cảnh giới, top tặng quà, quà ván này
      if (gt) rc.appendChild(gt);
      if (gr) rc.appendChild(gr);
    } else if (want) {
      mid = document.createElement('div');
      mid.id = 'mcaoMid';
      sceneWrap.appendChild(mid);
      if (gt) mid.appendChild(gt);
      if (gr) mid.appendChild(gr);
    }
    arranged = want;
    window.dispatchEvent(new Event('resize')); // dời cảnh 3D (scene3d.js) + vẽ lại
  }

  // màn ngang: đỉnh khung nhân vật = ngay dưới BẢNG CẢNH GIỚI; màn dọc: nhân vật cao hết khung cảnh
  function fitTop() {
    if (!mc) return;
    let px = '';
    if (layoutNow() !== 'portrait') {
      const rc = document.getElementById('rightCol');
      const wr = sceneWrap.getBoundingClientRect();
      let top = wr.height * 0.25;
      if (rc && rc.offsetParent !== null) {
        const r = rc.getBoundingClientRect();
        if (r.height > 0) top = r.bottom - wr.top + 4;
      }
      top = Math.max(0, Math.min(top, wr.height * 0.55));
      px = Math.round(top) + 'px';
    }
    if (mc.mount.style.top !== px) mc.mount.style.top = px;
  }

  function ensure() {
    if (mc) return mc;
    const el = document.createElement('div');
    el.id = 'mcAo';
    sceneWrap.appendChild(el);
    mc = new McAo(el, {
      fallbackSpeak,
      log: (...a) => console.warn(...a),
      get fakeTalkOnFallback() {
        return oldVoice; // không có tiếng thì miệng không mấp máy
      },
      laughClip: () => pickLaugh(laughs), // file tiếng cười thật (cuoi.js)
    });
    mc.setMuted(muted);
    return mc;
  }

  function audioUrl(role, text, voiceName, face) {
    const q = new URLSearchParams({ r: role === 'ref' ? 'ref' : 'mc', t: text });
    if (voiceName) q.set('v', voiceName);
    if (face) q.set('c', face); // giọng đổi theo cảm xúc
    return '/mc-ao/giong?' + q.toString();
  }

  return {
    active: () => on,

    /** Gọi mỗi lần có trạng thái mới từ máy chủ. */
    update(s) {
      const v = s && s.mcAo;
      const want = !!(v && v.on);
      if (want !== on) {
        on = want;
        document.body.classList.toggle('mcao-on', on);
        if (!on && mc) {
          mc.destroy();
          mc.mount.remove();
          mc = null;
        }
        arrange(on);
      }
      if (!on) return;
      arrange(true); // đổi màn dọc / ngang thì xếp lại
      const m = ensure();
      fitTop();
      readGame = v.readGame !== false;
      oneVoice = v.oneVoice !== false;
      oldVoice = !!v.oldVoice;
      laughs = v.laughs || [];
      voiceMc = v.voiceMc || '';
      m.setFrame(v.frame || 'nguc');
      // cỡ + vị trí nhân vật chỉnh từ bảng điều khiển (không cần bấm/kéo trên màn LIVE)
      const box = document.getElementById('mcAo');
      if (box) {
        const sc = (v.size || 100) / 100;
        box.style.transformOrigin = '100% 100%';
        const st = (box.parentElement || document.body).getBoundingClientRect();
        const tx = ((v.dx || 0) * st.width) / 100;
        const ty = ((v.dy || 0) * st.height) / 100;
        box.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${sc})`;
      }
      m.setVolume(v.volume == null ? 1 : v.volume);
      if (v.model && v.model.url) m.setModel(v.model.url, v.model.credit || '').catch((e) => console.warn('MC ảo: không tải được nhân vật', e));
      m.setHidden((v.model && v.model.hide) || []);
      for (const it of v.items || []) {
        if (seen.has(it.id)) continue;
        seen.add(it.id);
        if (firstState) continue; // mở trang giữa chừng: không đọc lại câu cũ
        m.say({ ...it, audio: it.tts === false ? '' : audioUrl(it.role, it.text, it.voice, it.face) });
      }
      firstState = false;
      if (seen.size > 400) {
        const keep = Array.from(seen).slice(-200);
        seen.clear();
        keep.forEach((x) => seen.add(x));
      }
    },

    /** Lời của game (cue). Trả về true nếu MC ảo nhận đọc (live.js không cần đọc bằng giọng cũ nữa). */
    routeCue(c) {
      // MC ảo bật: MỌI lời của game đi qua MC (1 hàng đợi -> không bao giờ 2 giọng đọc đè nhau)
      if (!on) return false;
      if (!mc) ensure();
      const key = c.re && c.re.key;
      const face = CUE_FACE[key] || null;
      // 1 giọng: nhân vật đọc cả lời trọng tài, bằng giọng của chính nhân vật
      const role = oneVoice ? 'mc' : c.role;
      mc.say({ id: 'cue' + c.id, text: c.text, role, face, prio: c.prio || 2, audio: audioUrl(role, c.text, role === 'mc' ? voiceMc : '', face) });
      return true;
    },

    speaking: () => !!(mc && mc.busy()),

    setMuted(x) {
      muted = !!x;
      if (mc) {
        mc.setMuted(muted);
        if (muted) mc.stop();
      }
    },

    unlock() {
      if (mc) mc.unlock();
    },
  };
}
