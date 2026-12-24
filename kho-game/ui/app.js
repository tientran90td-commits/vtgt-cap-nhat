'use strict';
/* GIAO DIỆN APP KHO GAME LIVE: màn hình đầu (danh sách game) + trang riêng từng game. */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let S = null; // trạng thái từ app
let cur = null; // id game đang xem (null = màn hình đầu)
let rem = null;
let lastErr = '';
let zMsg = '';
let busyRemote = false;

const game = (id) => S.games.find((g) => g.id === id);
const runId = () => (S.engine.state !== 'off' ? S.engine.game : null);

// ---------------- màn hình đầu
function renderHome() {
  const box = $('list');
  box.replaceChildren();
  for (const g of S.games) {
    const c = document.createElement('div');
    const isRun = runId() === g.id;
    c.className = 'gcard' + (isRun ? ' run' : '');
    let st;
    if (g.busy) st = `<span class="new">${esc(g.busy.text)}</span>`;
    else if (!g.have) st = `<span class="muted">Chưa tải${g.latest ? ' (bản ' + g.latest + ')' : ''}</span>`;
    else st = `Bản ${g.have}` + (g.update ? ` · <span class="new">có bản mới ${g.latest}</span>` : '') + (isRun ? ' · <span class="run">● đang chạy</span>' : '');
    c.innerHTML = `<div class="top"><div class="ic">${esc(g.icon)}</div><div><h3>${esc(g.name)}</h3><div class="st">${st}</div></div></div><p>${esc(g.desc)}</p><div class="row"></div>${g.busy ? `<div class="prog"><div style="width:${g.busy.pct || 0}%"></div></div>` : ''}`;
    const row = c.querySelector('.row');
    const btn = (text, cls, fn) => {
      const b = document.createElement('button');
      b.textContent = text;
      if (cls) b.className = cls;
      b.disabled = !!g.busy;
      b.onclick = fn;
      row.appendChild(b);
    };
    if (!g.have) btn('⬇ Tải game', 'primary', () => install(g.id));
    else {
      btn(isRun ? '▶ Vào game (đang chạy)' : '▶ Vào game', 'primary', () => openGame(g.id));
      if (g.update) btn('⬆ Cập nhật', '', () => install(g.id));
    }
    box.appendChild(c);
  }
}

async function install(id) {
  const g = game(id);
  const r = await kho.install(id);
  if (r && !r.ok) alert(`${g.name}: ${r.error}`);
  else if (r && r.ok && cur === id) gmsg(r.updated ? `Đã cập nhật lên bản ${r.version}.` : 'Đã tải xong.', true);
}

// ---------------- trang riêng của 1 game
function openGame(id) {
  cur = id;
  const g = game(id);
  $('home').classList.add('hidden');
  $('game').classList.remove('hidden');
  $('back').classList.remove('hidden');
  $('title').textContent = `${g.icon} ${g.name}`;
  $('mode').value = (S.ui.modes && S.ui.modes[id]) || (S.ui.tiktok ? 'tiktok' : 'demo');
  $('tiktok').value = S.ui.tiktok || '';
  $('btnOld').classList.toggle('hidden', !(g.importFiles && g.importFiles.length));
  $('remoteCard').classList.toggle('hidden', !g.remote);
  $('remoteApp').textContent = g.remote ? `(${g.remote})` : '';
  const vs = $('views');
  vs.replaceChildren();
  (g.views || []).forEach((v, i) => {
    const b = document.createElement('button');
    b.textContent = v.label;
    b.dataset.need = '1';
    if (i === 0) b.className = 'primary';
    b.onclick = async () => {
      const r = await kho.openView(i);
      if (r && !r.ok && r.error) msg(r.error);
    };
    vs.appendChild(b);
    if (v.path) {
      // nút chép link cho TikTok LIVE Studio (nguồn "Link")
      const c = document.createElement('button');
      c.textContent = '📋 Link cho TikTok Studio';
      c.title = 'Chép link màn hình này để dán vào TikTok LIVE Studio: + Thêm nguồn → Link';
      c.onclick = async () => {
        const r = await kho.copyViewLink({ id, i });
        if (!r || !r.ok) return msg((r && r.error) || 'Không chép được link.');
        msg(`Đã chép link ${r.url}. Vào TikTok LIVE Studio → + Thêm nguồn → Link → dán link, đặt kích thước ${r.w} × ${r.h}.` + (r.running ? '' : ' Nhớ bấm "Bắt đầu" game trước khi LIVE.'));
      };
      vs.appendChild(c);
    }
  });
  const fs = $('folders');
  fs.replaceChildren();
  for (const f of g.folders || []) {
    const b = document.createElement('button');
    b.textContent = f.label;
    b.onclick = () => kho.openFolder({ id, rel: f.path });
    fs.appendChild(b);
  }
  const web = (g.views || []).some((v) => v.path);
  $('viewNote').textContent = (g.views || []).some((v) => v.exe)
    ? 'Màn hình LIVE là cửa sổ game 3D riêng (chỉ có trên Windows). Phần mềm phát chọn Game Capture cửa sổ đó.'
    : web
      ? S.edge
        ? 'Màn hình LIVE mở bằng Microsoft Edge để có giọng đọc tiếng Việt tự nhiên.'
        : 'Không thấy Microsoft Edge nên màn hình LIVE mở bằng cửa sổ của app (có thể thiếu giọng đọc tiếng Việt tự nhiên).'
      : '';
  $('log').textContent = runId() === id ? S.logs.join('\n') + '\n' : '';
  msg('');
  gmsg('');
  renderGame();
}

function backHome() {
  cur = null;
  $('game').classList.add('hidden');
  $('home').classList.remove('hidden');
  $('back').classList.add('hidden');
  $('title').textContent = '🎮 Kho Game LIVE';
  renderHome();
}

function renderGame() {
  if (!cur) return;
  const g = game(cur);
  const mine = runId() === cur;
  const st = mine ? S.engine.state : 'off';
  const run = st === 'on' || st === 'starting';
  $('btnStart').disabled = run || !g.have || !!g.busy;
  $('btnStop').disabled = !run;
  $('mode').disabled = run;
  $('tiktok').disabled = run;
  $('idRow').style.display = $('mode').value === 'demo' ? 'none' : '';
  const ready = mine && st === 'on';
  for (const b of $('views').children) b.disabled = !ready;
  $('panel').disabled = !ready;
  $('rOn').disabled = !ready || busyRemote;
  $('rOff').disabled = !ready || !(rem && rem.enabled);
  const other = runId() && runId() !== cur ? game(runId()) : null;
  $('otherRun').classList.toggle('hidden', !other);
  if (other) $('otherRun').textContent = `⚠️ Đang chạy ${other.name}. Bấm "Bắt đầu" ở đây sẽ tự tắt ${other.name} (các game dùng chung đường truyền).`;
  $('gVer').innerHTML = g.busy
    ? esc(g.busy.text)
    : g.have
      ? `Bản đang có: <b>${g.have}</b>${g.latest ? ` · mới nhất: <b>${g.latest}</b>` : ''}${g.update ? ' <span style="color:#ffd37a">(có bản mới)</span>' : g.latest ? ' ✅' : ''}`
      : 'Chưa tải game này.';
  $('gUpd').textContent = g.have ? '⬆ Cập nhật game này' : '⬇ Tải game';
  $('gUpd').disabled = !!g.busy || (g.have && !g.update) || run;
  $('gProg').classList.toggle('hidden', !g.busy);
  if (g.busy) $('gProg').firstElementChild.style.width = (g.busy.pct || 0) + '%';
  renderRemote();
}

function renderRemote() {
  const el = $('rStat');
  if (lastErr) el.innerHTML = `<span style="color:#ff9a9a">${esc(lastErr)}</span>`;
  else if (!rem) el.innerHTML = '<span class="muted">Chạy game xong mới bật kết nối được.</span>';
  else if (!rem.enabled) el.innerHTML = '<span class="muted">Chưa bật. Nhập tài khoản + mật khẩu rồi bấm "Bật kết nối".</span>';
  else {
    const T = { downloading: `Đang tải thành phần kết nối lần đầu (${rem.progress || 0}%)…`, starting: 'Đang mở đường truyền Internet…', online: 'Đường truyền đã mở', error: 'Đường truyền lỗi, đang thử lại…', off: 'Đã tắt' };
    let h = `Tài khoản: <b>${esc(rem.account)}</b><br>${T[rem.tunnel] || esc(rem.tunnel)}${rem.tunnel === 'online' ? (rem.via === 'zrok' ? ' (qua zrok)' : ' (qua Cloudflare)') : ''}`;
    if (rem.tunnel === 'online') h += rem.published ? '<br>✅ Điện thoại đã có thể nối vào.' : '<br>Đang báo địa chỉ cho điện thoại…';
    if (rem.phones) h += `<br>📱 Đang có <b>${rem.phones}</b> điện thoại kết nối`;
    if (rem.error) h += `<br><span style="color:#ff9a9a">${esc(rem.error)}</span>`;
    el.innerHTML = h;
  }
  $('zStat').innerHTML = zMsg || (rem && rem.zrokSet ? 'Đã có mã zrok: zrok là đường chính, Cloudflare dự phòng.' : 'Chưa có mã zrok.');
}

function renderTop() {
  const a = S.app;
  $('ver').textContent = 'app bản ' + a.version;
  $('appUpd').classList.toggle('hidden', !(a.latest > a.version) || !!a.busy);
  $('appUpd').textContent = `⬆ Cập nhật app (bản ${a.latest})`;
  $('appBusy').classList.toggle('hidden', !a.busy);
  $('appBusy').textContent = a.busy || '';
  const p = $('pill');
  const r = runId() && game(runId());
  const map = { off: ['off', 'Chưa chạy game'], starting: ['wait', 'Đang mở…'], on: ['on', 'Đang chạy'], crashed: ['bad', 'Game bị lỗi, đã dừng'] };
  const [cls, txt] = map[S.engine.state] || map.off;
  p.className = 'pill ' + cls;
  p.textContent = r ? `${r.icon} ${r.name}: ${txt}` : txt;
}

function render() {
  renderTop();
  if (cur) renderGame();
  else renderHome();
}

function msg(t, ok) {
  $('msg').textContent = t || '';
  $('msg').className = 'msg' + (ok ? ' ok' : '');
}
function gmsg(t, ok) {
  $('gMsg').textContent = t || '';
  $('gMsg').className = 'msg' + (ok ? ' ok' : '');
}
function addLog(l) {
  if (!cur || runId() !== cur) return;
  const box = $('log');
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
  box.textContent += l + '\n';
  if (box.textContent.length > 40000) box.textContent = box.textContent.slice(-30000);
  if (stick) box.scrollTop = box.scrollHeight;
}

// ---------------- nút bấm
$('back').onclick = backHome;
$('check').onclick = async () => {
  $('check').disabled = true;
  S = await kho.refresh();
  $('check').disabled = false;
  render();
};
$('appUpd').onclick = async () => {
  const r = await kho.updateApp();
  if (r && !r.ok) alert(r.error);
};
$('homeFolder').onclick = () => kho.openFolder({});
$('mode').onchange = renderGame;
$('btnStart').onclick = async () => {
  msg('');
  $('log').textContent = '';
  const r = await kho.start({ id: cur, mode: $('mode').value, tiktok: $('tiktok').value });
  if (!r.ok) msg(r.error);
  else {
    S.ui.tiktok = $('tiktok').value.trim().replace(/^@/, '') || S.ui.tiktok;
    S.ui.modes = { ...(S.ui.modes || {}), [cur]: $('mode').value };
  }
};
$('btnStop').onclick = () => kho.stop();
$('panel').onclick = () => kho.openPanel();
$('gFolder').onclick = () => kho.openFolder({ id: cur, rel: '' });
$('gUpd').onclick = () => install(cur);
$('btnOld').onclick = async () => {
  const r = await kho.importOld(cur);
  if (r.ok) msg('Đã lấy: ' + r.done.join(', ') + '. Bấm "Bắt đầu" để dùng.', true);
  else if (r.error) msg(r.error);
};
$('rOn').onclick = async () => {
  busyRemote = true;
  lastErr = '';
  renderGame();
  const r = await kho.remoteConfig({ account: $('acc').value, password: $('pw').value, enabled: true });
  busyRemote = false;
  if (!r.ok) lastErr = r.error || 'Không bật được';
  else {
    $('pw').value = '';
    rem = r;
  }
  renderGame();
};
$('rOff').onclick = async () => {
  lastErr = '';
  const r = await kho.remoteConfig({ enabled: false });
  if (r && r.ok) rem = r;
  renderGame();
};
$('zSave').onclick = async () => {
  const r = await kho.remoteConfig({ zrokToken: $('zt').value });
  if (r && r.ok) {
    $('zt').value = '';
    rem = r;
    zMsg = '';
  } else zMsg = `<span style="color:#ff9a9a">${esc((r && r.error) || 'Không lưu được mã')}</span>`;
  renderGame();
};
$('zDel').onclick = async () => {
  const r = await kho.remoteConfig({ zrokToken: '' });
  zMsg = '';
  if (r && r.ok) rem = r;
  renderGame();
};

// ---------------- tin từ app
kho.on('log', (l) => {
  S.logs.push(l);
  if (S.logs.length > 150) S.logs.shift();
  addLog(l);
});
kho.on('engine', (e) => {
  S.engine = e;
  if (e.state === 'off') rem = null;
  render();
});
kho.on('games', (list) => {
  S.games = list;
  render();
});
kho.on('progress', () => {});
kho.on('remote', (r) => {
  rem = r;
  if (cur) renderRemote();
});
kho.on('app', (a) => {
  S.app = a;
  renderTop();
});

(async () => {
  S = await kho.state();
  rem = S.remote;
  render();
})();
