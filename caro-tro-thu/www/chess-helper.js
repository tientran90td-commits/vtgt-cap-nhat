/*
 * TAB "CỜ VUA": trợ thủ cho game Cờ Vua LIVE, bộ não là Stockfish (stockfish-bridge.js).
 *  - Nối game: nối vào Cờ Vua LIVE trên máy tính (tài khoản + mật khẩu, hoặc địa chỉ WiFi + mã 6 số),
 *    tự hiện bàn cờ, chọn "Tôi là ai" -> tới lượt bạn app tự gợi ý nước đi + cách gõ (vd "53 37" / "e2 e4" / "mã f3").
 *  - Tự nhập: chạm bàn cờ để nhập nước của đối thủ ở ngoài, app gợi ý nước cho bạn.
 * Module độc lập: không đụng tới phần Caro (link.js / app.js). Cần ChessLib (chess-lib.js), ChessPieces, StockfishBridge, CaroAccount.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const KEY = 'chessHelper.v1';
  const NS = 'co-vua-live/v1/'; // hòm thư riêng của Cờ Vua (khác Caro dù cùng tài khoản)
  const LEVELS = { fast: 600, mid: 1500, deep: 4000 };
  const VN = { p: 'tốt', n: 'mã', b: 'tượng', r: 'xe', q: 'hậu', k: 'vua' };
  const PHASE = { lobby: 'Đang chờ người chơi', confirm: 'Đang xác nhận người chơi', coin: 'Tung đồng xu chọn bên cầm Trắng', playing: 'Đang đánh', finished: 'Ván vừa kết thúc' };
  const FILES = 'abcdefgh';

  let cfg = { src: 'link', mode: 'acct', acct: null, addr: '', code: '', level: 'mid', me: null, manualColor: 'w', manualMoves: [], bubble: false };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} };

  let active = false;
  let st = null; // trạng thái game nhận được
  let board = new ChessLib.Chess(); // thế cờ đang hiện
  let lastMove = null;
  let hint = null; // { fen, lines, idx, nhay:{list, idx}, busy, err }
  let panelOpen = ''; // địa chỉ bảng điều khiển Cờ Vua (chỉ khi đang nối được)
  let sel = null; // ô đang chọn (tự nhập)
  let L = null;
  let engineNote = '';

  // ---------------------------------------------------------------- ô cờ
  const sqNum = (sq) => (8 - Number(sq[1])) * 8 + FILES.indexOf(sq[0]) + 1; // a8 = 1 ... h1 = 64 (giống game)
  const flip = () => myColor() === 'b';
  function sqXY(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = Number(sq[1]) - 1;
    return flip() ? { c: 7 - f, row: r } : { c: f, row: 7 - r };
  }
  function xySq(c, row) {
    return flip() ? FILES[7 - c] + (row + 1) : FILES[c] + (8 - row);
  }

  // ---------------------------------------------------------------- ai là tôi
  function myColor() {
    if (cfg.src === 'manual') return cfg.manualColor;
    const m = myMark();
    return m === 'O' ? 'b' : 'w';
  }
  function myMark() {
    if (!cfg.me || !st || !st.players) return null;
    for (const m of ['X', 'O']) if (st.players[m] && st.players[m].id === cfg.me.id) return m;
    return null;
  }
  function fillMe() {
    const s = $('chMe');
    const opts = [['', '— Chưa chọn —']];
    const seen = new Set();
    const add = (u, tag) => { if (u && u.id && !seen.has(u.id)) { seen.add(u.id); opts.push([u.id, (tag ? tag + ' ' : '') + u.name]); } };
    if (st && st.players) { add(st.players.X, '♔ (Trắng)'); add(st.players.O, '♚ (Đen)'); }
    if (st && st.lobby && st.lobby.preview) for (const u of st.lobby.preview) add(u, '');
    if (st && st.top) for (const u of st.top) add(u, '');
    if (cfg.me && !seen.has(cfg.me.id)) add(cfg.me, '(đã chọn)');
    const sig = JSON.stringify(opts) + '|' + (cfg.me ? cfg.me.id : '');
    if (s.dataset.sig === sig) return;
    s.dataset.sig = sig;
    s.innerHTML = '';
    for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); }
    s.value = cfg.me ? cfg.me.id : '';
  }

  // ---------------------------------------------------------------- kết nối máy tính
  const MAILBOX = window.CARO_MAILBOX || 'https://ntfy.sh';
  const URL_OK = window.CARO_MAILBOX ? /^https:\/\/[\w.-]+$/ : /^https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|shares?\.zrok\.io)$/i;
  let ws = null;
  let retry = null;
  let connSeq = 0;
  let everOpen = false;
  let tunnelUrl = '';
  let httpBase = ''; // http(s)://máy-tính để tải ảnh đại diện
  let failCount = 0;
  let netId = 0;
  const netWait = {};
  const prevNetDone = window.__netDone;
  window.__netDone = (id, status, text) => {
    const f = netWait[id];
    if (f) { delete netWait[id]; f({ status, text }); } else if (prevNetDone) prevNetDone(id, status, text);
  };
  function fetchText(url) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('quá thời gian chờ')), 20000);
      const done = (r) => { clearTimeout(timer); resolve(r); };
      // cầu nối Java chỉ nhận số (int); dùng dải số riêng (từ 1000001) để không đụng phần Caro
      if (window.AndroidNet) { const id = 1000000 + ++netId; netWait[id] = done; try { window.AndroidNet.get(id, url); } catch (e) { clearTimeout(timer); reject(e); } return; }
      fetch(url, { cache: 'no-store' }).then(async (r) => done({ status: r.status, text: await r.text() })).catch((e) => { clearTimeout(timer); reject(e); });
    });
  }
  async function resolveTunnel() {
    const a = cfg.acct;
    let r;
    try { r = await fetchText(MAILBOX + '/' + encodeURIComponent(a.topic) + '/json?poll=1&since=all'); } catch (e) { throw new Error('Không vào được dịch vụ trung gian. Kiểm tra điện thoại có mạng không.'); }
    if (r.status !== 200) throw new Error('Dịch vụ trung gian đang bận (mã ' + r.status + '), thử lại sau ít phút.');
    const msgs = [];
    for (const line of String(r.text).split('\n')) { try { const m = JSON.parse(line); if (m.event === 'message') msgs.push(m); } catch (e) {} }
    msgs.sort((x, y) => (x.time || 0) - (y.time || 0));
    const key = await CaroAccount.keyFrom(a.keyB64);
    for (let i = msgs.length - 1; i >= 0; i--) {
      const o = await CaroAccount.open(key, msgs[i].message);
      if (!o) continue;
      if (o.off) throw new Error('Máy tính đã TẮT kết nối. Mở app Cờ Vua LIVE trên máy tính, thẻ 3, bấm "Bật kết nối".');
      if (URL_OK.test(String(o.url || ''))) return o.url;
    }
    throw new Error('Chưa thấy máy tính nào bật kết nối Cờ Vua cho tài khoản này. Kiểm tra: app Cờ Vua LIVE trên máy tính đang chạy, đã bấm "Bật kết nối" ở thẻ 3, đúng tài khoản + mật khẩu.');
  }
  async function target() {
    if (cfg.mode === 'acct') {
      if (!cfg.acct) return null;
      if (!tunnelUrl || failCount >= 2) { tunnelUrl = await resolveTunnel(); failCount = 0; }
      return 'wss://' + tunnelUrl.replace(/^https:\/\//, '') + '/?code=' + cfg.acct.token;
    }
    let a = String(cfg.addr || '').trim().replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
    if (!a) return null;
    if (!/:\d+$/.test(a)) a += ':3000';
    return 'ws://' + a + '/' + (cfg.code ? '?code=' + encodeURIComponent(cfg.code) : '');
  }
  const hasTarget = () => (cfg.mode === 'acct' ? !!cfg.acct : !!cfg.addr);
  const fireLink = () => { try { window.dispatchEvent(new Event('caro-link-state')); } catch (e) {} };
  function disconnect() {
    clearTimeout(retry);
    if (panelOpen) { panelOpen = ''; fireLink(); }
    connSeq++;
    if (ws) { try { ws.onclose = null; ws.close(); } catch (e) {} ws = null; }
  }
  function connect() {
    disconnect();
    if (cfg.src !== 'link') return;
    const seq = connSeq;
    chip('off', cfg.mode === 'acct' ? 'Đang tìm máy tính…' : 'Đang nối…');
    target().then((url) => {
      if (seq !== connSeq) return;
      if (!url) { showConn(true, hasTarget() ? '' : cfg.mode === 'acct' ? 'Nhập tài khoản + mật khẩu giống bên app Cờ Vua LIVE trên máy tính.' : 'Nhập địa chỉ máy đang chạy game.'); return; }
      httpBase = url.replace(/^ws/, 'http').replace(/\/\?.*$|\/$/, '');
      let w;
      try { w = ws = new WebSocket(url); } catch (e) { chip('off', 'Địa chỉ không đúng'); return; }
      w.onopen = () => { everOpen = true; failCount = 0; panelOpen = httpBase + '/' + (url.includes('?code=') ? '?code=' + url.split('?code=')[1] : ''); fireLink(); chip('on', 'Đã nối Cờ Vua LIVE'); showConn(false); };
      w.onmessage = (e) => { if (w !== ws) return; try { st = JSON.parse(e.data); } catch (err) { return; } onState(); };
      w.onclose = () => {
        if (w !== ws) return;
        panelOpen = '';
        fireLink();
        failCount++;
        chip('off', 'Mất kết nối, đang thử lại…');
        if (!everOpen) showConn(true, cfg.mode === 'acct' ? 'Tìm thấy máy tính nhưng chưa nối được. Kiểm tra app Cờ Vua LIVE trên máy tính đang chạy và thẻ 3 báo "đã có thể nối vào". Điện thoại tự thử lại.' : 'Chưa nối được. Kiểm tra: game đang chạy? cùng WiFi? đã bật "kết nối qua WiFi" trong bảng điều khiển Cờ Vua rồi mở lại game? đúng mã 6 số?');
        retry = setTimeout(connect, 2500);
      };
      w.onerror = () => { try { w.close(); } catch (e) {} };
    }).catch((e) => {
      if (seq !== connSeq) return;
      chip('off', 'Chưa nối được');
      if (!everOpen) showConn(true, e.message);
      retry = setTimeout(connect, 8000);
    });
  }
  function chip(kind, text) { const c = $('chChip'); c.className = 'chip ' + kind; c.textContent = text; }
  function showConn(on, msg) {
    $('chConn').classList.toggle('hidden', !on);
    if (msg !== undefined) $('chConnMsg').textContent = msg;
    if (on) {
      $('chAcc').value = cfg.acct ? cfg.acct.name : '';
      $('chAddr').value = cfg.addr || '';
      $('chCode').value = cfg.code || '';
      setModeBtns();
    }
  }
  function setModeBtns() {
    $('chModeAcct').classList.toggle('primary', cfg.mode === 'acct');
    $('chModeLan').classList.toggle('primary', cfg.mode === 'lan');
    $('chAcctBox').classList.toggle('hidden', cfg.mode !== 'acct');
    $('chLanBox').classList.toggle('hidden', cfg.mode !== 'lan');
  }

  // ---------------------------------------------------------------- trạng thái game -> thế cờ
  function onState() {
    fillMe();
    const b = new ChessLib.Chess();
    let lm = null;
    for (const m of (st && st.moves) || []) {
      try { const r = b.move({ from: m.from, to: m.to, promotion: m.promo || undefined }); lm = { from: r.from, to: r.to }; } catch (e) { break; }
    }
    const changed = b.fen() !== board.fen();
    board = b;
    lastMove = lm;
    const p = (st && st.players) || {};
    setPl('chPX', p.X, 'Trắng');
    setPl('chPO', p.O, 'Đen');
    $('chPhase').textContent = (st && PHASE[st.phase]) || '';
    if (changed) hint = null;
    refresh();
  }
  function setPl(id, u, side) {
    const el = $(id);
    el.querySelector('.nm').textContent = u ? u.name : 'Chưa có người';
    el.querySelector('.rk').textContent = side;
    const img = el.querySelector('img');
    const av = u && u.avatar ? (/^\//.test(u.avatar) ? httpBase + u.avatar : u.avatar) : '';
    if (av) { if (img.src !== av) img.src = av; img.style.visibility = ''; } else img.style.visibility = 'hidden';
    el.classList.toggle('turn', !!(st && st.phase === 'playing' && board.turn() === (side === 'Trắng' ? 'w' : 'b')));
  }

  // ---------------------------------------------------------------- gợi ý
  function wantHint() {
    if (board.isGameOver()) return false;
    if (cfg.src === 'manual') return board.turn() === cfg.manualColor;
    if (!st || st.phase !== 'playing') return false;
    const m = myMark();
    return m ? board.turn() === (m === 'X' ? 'w' : 'b') : true; // chưa chọn mình là ai: gợi ý cho bên đang đi
  }
  function refresh() {
    if (!active) return;
    const fen = board.fen();
    if (wantHint()) {
      if (!hint || hint.fen !== fen) {
        hint = { fen, lines: [], idx: 0, nhay: { list: [], idx: -1 }, busy: true };
        const h = hint;
        StockfishBridge.think({ fen, ms: LEVELS[cfg.level] || 1500, multi: 5 }, (err, r) => {
          if (hint !== h) return;
          if (err && err.message === 'bị thay') { hint = null; setTimeout(refresh, 50); return; } // việc bị việc khác chen ngang: hỏi lại
          h.busy = false;
          if (err) h.err = err.message;
          else { h.lines = r.lines.slice(0, 3); h.nhay.list = nhayList(r.lines); }
          draw();
          status();
        });
      }
    } else if (hint && hint.busy) { StockfishBridge.stop(); hint = null; }
    draw();
    status();
  }
  function curLine() {
    if (hint && hint.nhay && hint.nhay.idx >= 0 && hint.nhay.list[hint.nhay.idx]) return hint.nhay.list[hint.nhay.idx];
    return hint && hint.lines.length ? hint.lines[hint.idx % hint.lines.length] : null;
  }
  const isNhay = () => !!(hint && hint.nhay && hint.nhay.idx >= 0);
  /**
   * NƯỚC NHÂY: nước "lì" làm đối thủ khó chịu mà mình KHÔNG thiệt: không phải nước tốt nhất nhưng kém nó không quá 0,8 tốt
   * (đang thắng chiếu hết thì vẫn phải còn chiếu hết). Ưu tiên nước CHIẾU, rồi nước giữ quân (không đổi quân).
   */
  function nhayList(lines) {
    if (!lines || lines.length < 2) return [];
    const val = (l) => (l.mate != null ? (l.mate > 0 ? 100000 - l.mate : -100000 - l.mate) : l.cp);
    const best = val(lines[0]);
    const out = [];
    for (const l of lines.slice(1)) {
      if (l.mate != null && lines[0].mate != null && lines[0].mate > 0 && !(l.mate > 0)) continue;
      if (best - val(l) > 80) continue;
      let mv = null;
      try { mv = new ChessLib.Chess(board.fen()).move({ from: l.move.slice(0, 2), to: l.move.slice(2, 4), promotion: l.move[4] || undefined }); } catch (e) { continue; }
      out.push({ ...l, score: (mv.san.includes('+') ? 2 : 0) + (mv.captured ? 0 : 1) });
    }
    return out.sort((a, b) => b.score - a.score);
  }
  function uciInfo(u) {
    const from = u.slice(0, 2);
    const to = u.slice(2, 4);
    let mv = null;
    try { mv = new ChessLib.Chess(board.fen()).move({ from, to, promotion: u[4] || undefined }); } catch (e) {}
    return { from, to, mv };
  }
  /** Cách gõ nước đi trong bình luận LIVE. */
  function typeText(u) {
    const { from, to, mv } = uciInfo(u);
    const ways = [];
    const nums = cfg.src === 'link' && st && st.settings && st.settings.squareNumbers;
    if (nums) return [sqNum(from) + ' ' + sqNum(to)]; // game dùng số ô: CHỈ hướng dẫn bằng số
    ways.push(from + ' ' + to + (mv && mv.promotion && mv.promotion !== 'q' ? ' ' + VN[mv.promotion] : ''));
    if (mv) {
      if (mv.flags.includes('k')) ways.push('nhập thành ngắn');
      else if (mv.flags.includes('q')) ways.push('nhập thành dài');
      else ways.push(VN[mv.piece] + ' ' + to);
    }
    return ways;
  }
  function evalText(l) {
    if (!l) return '';
    const side = board.turn(); // điểm của Stockfish tính cho bên đang đi
    if (l.mate != null) return l.mate > 0 ? '♛ Chiếu hết sau ' + l.mate + ' nước!' : '⚠ Bị chiếu hết sau ' + -l.mate + ' nước nếu đối thủ đi đúng';
    if (l.cp == null) return '';
    const v = (side === 'w' ? l.cp : -l.cp) / 100;
    const who = Math.abs(v) < 0.3 ? 'Ngang nhau' : (v > 0 ? 'Trắng' : 'Đen') + ' hơn';
    return who + ' (' + (v > 0 ? '+' : '') + v.toFixed(1) + ')';
  }
  function status() {
    setTimeout(afterStatus, 0);
    const big = $('chBig');
    const sub = $('chSub');
    const mine = cfg.src === 'manual' ? true : !!myMark();
    if (engineNote) { big.textContent = engineNote; sub.textContent = ''; return; }
    if (board.isCheckmate()) { big.textContent = '♚ Chiếu hết - ' + (board.turn() === 'w' ? 'Đen' : 'Trắng') + ' thắng'; sub.textContent = ''; return; }
    if (board.isDraw()) { big.textContent = 'Hòa cờ'; sub.textContent = ''; return; }
    if (cfg.src === 'link' && (!st || st.phase !== 'playing')) { big.textContent = st ? PHASE[st.phase] || '' : 'Chưa nối game'; sub.textContent = cfg.me ? '' : 'Chọn "Tôi là" để app gợi ý đúng lượt của bạn.'; return; }
    if (!wantHint()) {
      big.textContent = cfg.src === 'manual' ? 'Chạm bàn cờ: nhập nước đi của đối thủ' : 'Đối thủ đang nghĩ…';
      sub.textContent = cfg.src === 'manual' ? 'Chạm quân rồi chạm ô đến.' : '';
      return;
    }
    if (!hint || hint.busy) { big.textContent = '🧠 Stockfish đang nghĩ…'; sub.textContent = ''; return; }
    if (hint.err) { big.textContent = 'Lỗi bộ não: ' + hint.err; sub.textContent = ''; return; }
    const l = curLine();
    if (!l) { big.textContent = ''; sub.textContent = ''; return; }
    const ways = typeText(l.move);
    big.innerHTML = (isNhay() ? '😜 Nhây: ' : mine ? 'Nên đi: ' : 'Bên đang đi nên đi: ') + '<b>' + ways.map((w) => '<span class="cw">' + w + '</span>').join(' hoặc ') + '</b>';
    sub.textContent = evalText(l) + (isNhay() ? ' · nhây ' + (hint.nhay.idx + 1) + '/' + hint.nhay.list.length : hint.lines.length > 1 ? ' · gợi ý ' + ((hint.idx % hint.lines.length) + 1) + '/' + hint.lines.length : '');
    big.classList.toggle('nhay', isNhay());
  }

  // ---------------------------------------------------------------- nút nhây + BONG BÓNG NỔI (chỉ app Android: AndroidBubble)
  function afterStatus() {
    const ready = hint && !hint.busy && !hint.err && wantHint();
    $('chNhay').disabled = !(ready && hint.nhay.list.length);
    $('chNhay').textContent = isNhay() ? '😜 Nhây ' + (hint.nhay.idx + 1) + '/' + hint.nhay.list.length : '😜 Nhây';
    $('chAlt').disabled = !(ready && hint.lines.length > 1);
    syncBubble();
  }
  let lastBubble = '';
  function bubbleSend(kind, small, big) {
    const nb = window.AndroidBubble;
    if (!nb || !cfg.bubble) return;
    const key = kind + '|' + small + '|' + big;
    if (key === lastBubble) return;
    lastBubble = key;
    try { if (kind === 'idle') nb.idle(); else nb.show(small, big, kind); } catch (e) {}
  }
  function syncBubble() {
    if (!window.AndroidBubble || !cfg.bubble) return;
    const mine = cfg.src === 'manual' || !!myMark();
    if (active && mine && wantHint()) {
      if (!hint || hint.busy) return bubbleSend('info', 'Stockfish đang nghĩ…', '⏳');
      const l = curLine();
      if (l) return bubbleSend(isNhay() ? 'nhay' : 'me', isNhay() ? '😜 Nhây: bạn đi' : '👉 Bạn đi', typeText(l.move)[0]);
    }
    bubbleSend('idle', '', '');
  }
  function toggleBubble() {
    const nb = window.AndroidBubble;
    if (!nb) return;
    if (cfg.bubble) {
      bubbleSend('idle', '', '');
      cfg.bubble = false;
      save();
      try { nb.disable(); } catch (e) {}
    } else {
      let r = 'fail';
      try { r = nb.enable(); } catch (e) {}
      if (r === 'ok') { cfg.bubble = true; lastBubble = ''; save(); }
      else { $('chBig').textContent = 'Cần cấp quyền cho bong bóng'; $('chSub').textContent = 'Màn hình cài đặt vừa mở: bật "Hiển thị trên các ứng dụng khác" cho Caro Trợ Thủ, rồi quay lại bấm 🫧 lần nữa.'; }
    }
    bubbleLabel();
    syncBubble();
  }
  function bubbleLabel() { $('chBubble').textContent = '🫧 Bong bóng: ' + (cfg.bubble ? 'Bật' : 'Tắt'); }

  // ---------------------------------------------------------------- vẽ bàn cờ
  if (window.ChessPieces && ChessPieces.onReady) ChessPieces.onReady(() => { try { draw(); } catch (e) {} }); // ảnh quân cổ điển tải xong: vẽ lại
  function draw() {
    const cv = $('chBoard');
    const wrap = $('chWrap');
    const css = Math.max(120, Math.min(wrap.clientWidth || 320, 640));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = Math.round(css * dpr);
    if (cv.width !== px) { cv.width = px; cv.height = px; cv.style.width = css + 'px'; cv.style.height = css + 'px'; }
    const g = cv.getContext('2d');
    const cell = px / 8;
    L = { css, cell: css / 8 };
    const nums = cfg.src === 'link' && st && st.settings && st.settings.squareNumbers;
    for (let row = 0; row < 8; row++) {
      for (let c = 0; c < 8; c++) {
        const sq = xySq(c, row);
        const dark = (FILES.indexOf(sq[0]) + Number(sq[1])) % 2 === 1;
        g.fillStyle = dark ? '#b58863' : '#f0d9b5';
        if (lastMove && (sq === lastMove.from || sq === lastMove.to)) g.fillStyle = dark ? '#c9a23f' : '#f2dc7a';
        if (sel === sq) g.fillStyle = '#7fc97f';
        g.fillRect(c * cell, row * cell, cell + 0.5, cell + 0.5);
        // nhãn nhỏ ở góc: số ô (nếu game dùng số ô) hoặc ký hiệu ô
        g.font = '800 ' + Math.round(cell * 0.2) + 'px system-ui, sans-serif';
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillStyle = dark ? 'rgba(255,248,230,0.85)' : 'rgba(90,50,20,0.8)';
        g.fillText(nums ? String(sqNum(sq)) : sq, c * cell + cell * 0.05, row * cell + cell * 0.04);
      }
    }
    // ô vua đang bị chiếu
    if (board.inCheck()) {
      for (const r of board.board()) for (const p of r) if (p && p.type === 'k' && p.color === board.turn()) {
        const { c, row } = sqXY(p.square);
        const gr = g.createRadialGradient((c + 0.5) * cell, (row + 0.5) * cell, cell * 0.1, (c + 0.5) * cell, (row + 0.5) * cell, cell * 0.7);
        gr.addColorStop(0, 'rgba(255,30,30,0.85)');
        gr.addColorStop(1, 'rgba(255,30,30,0)');
        g.fillStyle = gr;
        g.fillRect(c * cell, row * cell, cell, cell);
      }
    }
    for (const r of board.board()) for (const p of r) if (p) {
      const { c, row } = sqXY(p.square);
      ChessPieces.drawPiece(g, p.type, p.color, (c + 0.5) * cell, (row + 0.52) * cell, cell * 0.95);
    }
    // ô đi được của quân đang chọn
    if (sel) {
      for (const m of board.moves({ square: sel, verbose: true })) {
        const { c, row } = sqXY(m.to);
        g.fillStyle = 'rgba(20,90,30,0.55)';
        g.beginPath();
        g.arc((c + 0.5) * cell, (row + 0.5) * cell, cell * (m.captured ? 0.42 : 0.15), 0, Math.PI * 2);
        if (m.captured) { g.lineWidth = cell * 0.08; g.strokeStyle = g.fillStyle; g.stroke(); } else g.fill();
      }
    }
    // mũi tên gợi ý
    const l = hint && !hint.busy && wantHint() ? curLine() : null;
    if (l) arrow(g, cell, l.move.slice(0, 2), l.move.slice(2, 4));
  }
  function arrow(g, cell, from, to) {
    const a = sqXY(from);
    const b = sqXY(to);
    const x1 = (a.c + 0.5) * cell, y1 = (a.row + 0.5) * cell, x2 = (b.c + 0.5) * cell, y2 = (b.row + 0.5) * cell;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const head = cell * 0.42;
    const ex = x2 - Math.cos(ang) * head * 0.8, ey = y2 - Math.sin(ang) * head * 0.8;
    g.save();
    g.globalAlpha = 0.85;
    g.strokeStyle = '#1e9cff';
    g.fillStyle = '#1e9cff';
    g.lineWidth = cell * 0.17;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(ex, ey); g.stroke();
    g.beginPath();
    g.moveTo(x2, y2);
    g.lineTo(x2 - Math.cos(ang - 0.5) * head, y2 - Math.sin(ang - 0.5) * head);
    g.lineTo(x2 - Math.cos(ang + 0.5) * head, y2 - Math.sin(ang + 0.5) * head);
    g.closePath(); g.fill();
    g.lineWidth = cell * 0.07; g.strokeStyle = '#fff'; g.globalAlpha = 0.9;
    g.beginPath(); g.arc(x1, y1, cell * 0.44, 0, Math.PI * 2); g.stroke();
    g.restore();
  }

  // ---------------------------------------------------------------- tự nhập
  function manualBoard() {
    const b = new ChessLib.Chess();
    lastMove = null;
    for (const u of cfg.manualMoves) {
      try { const r = b.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }); lastMove = { from: r.from, to: r.to }; } catch (e) { break; }
    }
    board = b;
    hint = null;
    sel = null;
  }
  function tap(ev) {
    if (cfg.src !== 'manual' || !L) return;
    const r = $('chBoard').getBoundingClientRect();
    const c = Math.floor((ev.clientX - r.left) / L.cell);
    const row = Math.floor((ev.clientY - r.top) / L.cell);
    if (c < 0 || c > 7 || row < 0 || row > 7) return;
    const sq = xySq(c, row);
    const p = board.get(sq);
    if (sel) {
      const legal = board.moves({ square: sel, verbose: true }).filter((m) => m.to === sq);
      if (legal.length) {
        const m = legal.find((x) => !x.promotion || x.promotion === ($('chPromo').value || 'q')) || legal[0];
        cfg.manualMoves.push(m.from + m.to + (m.promotion || ''));
        save();
        manualBoard();
        refresh();
        return;
      }
    }
    sel = p && p.color === board.turn() ? (sel === sq ? null : sq) : null;
    draw();
  }

  // ---------------------------------------------------------------- chuyển chế độ / nút bấm
  function setSrc(src) {
    cfg.src = src;
    save();
    $('chSrcLink').classList.toggle('primary', src === 'link');
    $('chSrcMan').classList.toggle('primary', src === 'manual');
    $('chLinkBar').classList.toggle('hidden', src !== 'link');
    $('chManBar').classList.toggle('hidden', src !== 'manual');
    $('chUndo').classList.toggle('hidden', src !== 'manual');
    $('chNew').classList.toggle('hidden', src !== 'manual');
    hint = null;
    sel = null;
    if (src === 'manual') { disconnect(); chip('off', 'Tự nhập (không cần nối)'); manualBoard(); $('chColor').value = cfg.manualColor; }
    else { board = new ChessLib.Chess(); lastMove = null; st = null; connect(); }
    refresh();
  }
  function activate() {
    if (active) return;
    active = true;
    StockfishBridge.init((s, note) => {
      engineNote = s === 'loading' ? '🧠 Đang nạp Stockfish…' : s === 'off' ? 'Không chạy được Stockfish: ' + note : '';
      $('chEngine').textContent = s === 'ready' ? 'Bộ não: Stockfish 19' : s === 'loading' ? 'Đang nạp Stockfish…' : 'Stockfish lỗi: ' + note;
      if (s === 'ready') hint = null;
      refresh();
    });
    setSrc(cfg.src === 'manual' ? 'manual' : 'link');
  }

  $('chSrcLink').addEventListener('click', () => setSrc('link'));
  $('chSrcMan').addEventListener('click', () => setSrc('manual'));
  $('chSettings').addEventListener('click', () => showConn(true, ''));
  $('chConnClose').addEventListener('click', () => showConn(false));
  $('chModeAcct').addEventListener('click', () => { cfg.mode = 'acct'; setModeBtns(); });
  $('chModeLan').addEventListener('click', () => { cfg.mode = 'lan'; setModeBtns(); });
  $('chLevel').value = cfg.level;
  $('chLevel').addEventListener('change', () => { cfg.level = $('chLevel').value; save(); hint = null; refresh(); });
  $('chGo').addEventListener('click', async () => {
    const msg = $('chConnMsg');
    if (cfg.mode === 'acct') {
      const acc = $('chAcc').value;
      const pw = $('chPw').value;
      const bad = CaroAccount.check(acc, pw);
      if (bad) { msg.textContent = bad; return; }
      msg.textContent = 'Đang tạo khóa…';
      try {
        const d = await CaroAccount.derive(acc, pw, NS);
        cfg.acct = { name: CaroAccount.normAccount(acc), token: d.token, topic: d.topic, keyB64: d.keyB64 };
      } catch (e) { msg.textContent = e.message; return; }
      $('chPw').value = '';
    } else {
      cfg.addr = $('chAddr').value.trim();
      cfg.code = $('chCode').value.trim();
      if (!cfg.addr) { msg.textContent = 'Nhập địa chỉ game, ví dụ 192.168.1.5:3000'; return; }
    }
    save();
    tunnelUrl = '';
    everOpen = false;
    msg.textContent = 'Đang nối…';
    connect();
  });
  $('chMe').addEventListener('change', () => {
    const id = $('chMe').value;
    const opt = $('chMe').selectedOptions[0];
    cfg.me = id ? { id, name: opt ? opt.textContent.replace(/^[♔♚] \((Trắng|Đen)\) /, '') : id } : null;
    save();
    hint = null;
    draw();
    refresh();
  });
  $('chAlt').addEventListener('click', () => { if (hint && hint.lines.length > 1) { if (hint.nhay) hint.nhay.idx = -1; hint.idx++; draw(); status(); } });
  $('chNhay').addEventListener('click', () => {
    if (!hint || hint.busy || !hint.nhay.list.length) return;
    hint.nhay.idx++;
    if (hint.nhay.idx >= hint.nhay.list.length) hint.nhay.idx = -1; // bấm hết vòng: quay về nước tốt nhất
    draw();
    status();
  });
  if (window.AndroidBubble) {
    $('chBubble').classList.remove('hidden');
    if (cfg.bubble) { let r = 'fail'; try { r = window.AndroidBubble.enable(); } catch (e) {} if (r !== 'ok') cfg.bubble = false; }
    bubbleLabel();
  }
  $('chBubble').addEventListener('click', toggleBubble);
  // nút cập nhật: dùng chung bộ cập nhật của app (update.js, nút ở tab Nối game)
  $('chUpdate').addEventListener('click', () => { const b = $('lkUpdate'); if (b && !b.disabled) b.click(); });
  const mirrorUpd = () => { const b = $('lkUpdate'); const o = $('upOut'); if (b) $('chUpdate').textContent = b.textContent; if (o) $('chUpOut').textContent = o.textContent; };
  try { new MutationObserver(mirrorUpd).observe(document.getElementById('upRow').parentNode, { subtree: true, childList: true, characterData: true }); } catch (e) {}
  setTimeout(mirrorUpd, 2500);
  $('chColor').addEventListener('change', () => { cfg.manualColor = $('chColor').value; save(); hint = null; sel = null; refresh(); });
  $('chUndo').addEventListener('click', () => { cfg.manualMoves.pop(); save(); manualBoard(); refresh(); });
  $('chNew').addEventListener('click', () => { cfg.manualMoves = []; save(); manualBoard(); refresh(); });
  $('chBoard').addEventListener('click', tap);
  window.addEventListener('resize', () => { if (active) draw(); });
  const tabBtn = document.querySelector('#tabs button[data-tab="viewChess"]');
  if (tabBtn) tabBtn.addEventListener('click', () => setTimeout(() => { activate(); draw(); }, 40));

  // cho kiểm tra tự động
  window.ChessHelper = { activate, state: () => ({ fen: board.fen(), hint, cfg, st }), setSrc, panelUrl: () => panelOpen, hasTarget: () => cfg.src === 'link' && hasTarget() };
})();
