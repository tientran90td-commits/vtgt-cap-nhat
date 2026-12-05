/*
 * CẦU NỐI TỚI STOCKFISH 19 (engine cờ vua mã nguồn mở mạnh nhất, giấy phép GPL-3).
 * https://github.com/official-stockfish/Stockfish  -  bản WebAssembly: https://github.com/nmrugg/stockfish.js
 * File nằm trong app: assets/stockfish/sf.js + sf.wasm (bản "lite single-threaded", khoảng 1,8 MB).
 * Module này chỉ lo nói chuyện với Stockfish (giao thức UCI). Không đụng tới phần Caro.
 *
 * Dùng:
 *   StockfishBridge.init((state, note) => ...)          state: 'loading' | 'ready' | 'off'
 *   StockfishBridge.think({ fen, ms, multi }, (err, r) => ...)
 *       r = { best:'e2e4', lines:[{ move:'e2e4', cp:35, mate:null, pv:['e2e4','e7e5',...] }, ...], depth }
 *   StockfishBridge.stop()
 */
(function (root) {
  const B = { state: 'idle', note: '' };
  let worker = null;
  let onState = () => {};
  let job = null; // { cb, lines:{}, depth, timer }
  let queue = null; // việc chờ (chỉ giữ việc mới nhất)
  let readyWait = null;

  function setState(s, note) { B.state = s; B.note = note || ''; try { onState(s, B.note); } catch (e) {} }

  B.supported = () => typeof Worker === 'function' && typeof WebAssembly === 'object';

  B.init = function (cb) {
    if (cb) onState = cb;
    if (B.state !== 'idle') { onState(B.state, B.note); return; }
    if (!B.supported()) { setState('off', 'máy không hỗ trợ WebAssembly'); return; }
    setState('loading');
    const guard = setTimeout(() => { if (B.state === 'loading') kill('tải quá lâu'); }, 60000);
    // Tải file ở luồng chính (chắc chắn đi qua app), đưa cho worker dạng blob.
    // sf.js tìm file .wasm theo phần sau dấu # của địa chỉ worker.
    const base = root.location.origin + '/stockfish/';
    Promise.all(['sf.js', 'sf.wasm'].map((f) => root.fetch(base + f).then((r) => { if (!r.ok) throw new Error(f + ' ' + r.status); return r.blob(); })))
      .then(([js, wasm]) => {
        if (B.state !== 'loading') return;
        const jsUrl = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
        const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
        worker = new Worker(jsUrl + '#' + encodeURIComponent(wasmUrl));
        worker.onmessage = (e) => onLine(String(e.data));
        worker.onerror = (e) => kill('lỗi: ' + (e.message || 'không rõ'));
        readyWait = () => { clearTimeout(guard); setState('ready'); if (queue) { const q = queue; queue = null; B.think(q.opts, q.cb); } };
        send('uci');
        send('setoption name Hash value 32');
        send('isready');
      })
      .catch((e) => { clearTimeout(guard); kill('không tải được (' + e.message + ')'); });
  };

  function send(c) { try { worker.postMessage(c); } catch (e) {} }

  function kill(note) {
    try { if (worker) worker.terminate(); } catch (e) {}
    worker = null;
    if (job) { const j = job; job = null; clearTimeout(j.timer); j.cb(new Error(note)); }
    setState('off', note);
  }

  function onLine(line) {
    if (line === 'readyok') { if (readyWait) { const f = readyWait; readyWait = null; f(); } return; }
    if (!job) return;
    if (line.startsWith('info ') && / pv /.test(line)) {
      const g = (re) => { const m = line.match(re); return m ? m[1] : null; };
      const k = Number(g(/ multipv (\d+)/) || 1);
      const cp = g(/ score cp (-?\d+)/);
      const mate = g(/ score mate (-?\d+)/);
      const pv = (g(/ pv (.+)$/) || '').trim().split(/\s+/);
      job.depth = Number(g(/ depth (\d+)/) || job.depth);
      job.lines[k] = { move: pv[0], cp: cp == null ? null : Number(cp), mate: mate == null ? null : Number(mate), pv };
      return;
    }
    if (line.startsWith('bestmove')) {
      const j = job;
      job = null;
      clearTimeout(j.timer);
      const best = line.split(/\s+/)[1];
      const lines = Object.keys(j.lines).sort((a, b) => a - b).map((k) => j.lines[k]).filter((l) => l.move);
      if (!best || best === '(none)') return j.cb(new Error('không còn nước đi'));
      j.cb(null, { best, lines: lines.length ? lines : [{ move: best, cp: null, mate: null, pv: [best] }], depth: j.depth });
      if (queue) { const q = queue; queue = null; B.think(q.opts, q.cb); }
    }
  }

  /** Nghĩ nước đi cho thế cờ FEN. Đang nghĩ dở thì dừng việc cũ (trả lỗi 'bị thay') rồi làm việc mới. */
  B.think = function (opts, cb) {
    if (B.state === 'off') return cb(new Error(B.note || 'Stockfish không chạy'));
    if (B.state !== 'ready') { queue = { opts, cb }; if (B.state === 'idle') B.init(); return; }
    if (job) {
      queue = { opts, cb };
      const old = job;
      old.cb(new Error('bị thay'));
      old.cb = () => {};
      send('stop');
      return;
    }
    const ms = Math.max(200, Math.min(20000, Number(opts.ms) || 1500));
    job = { cb, lines: {}, depth: 0, timer: setTimeout(() => send('stop'), ms + 4000) };
    send('setoption name MultiPV value ' + Math.max(1, Math.min(4, opts.multi || 3)));
    send('position fen ' + opts.fen);
    send('go movetime ' + ms);
  };

  B.stop = function () { if (job) send('stop'); queue = null; };

  root.StockfishBridge = B;
})(typeof self !== 'undefined' ? self : this);
