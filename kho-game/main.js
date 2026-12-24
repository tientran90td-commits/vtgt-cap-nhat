'use strict';
/*
 * APP WINDOWS "KHO GAME LIVE": 1 app chứa mọi game LIVE (Caro, Cờ Vua, Tarot, Live Bar, game mới sau này).
 *  - Màn hình đầu: mỗi game 1 mục riêng (tải game / cập nhật / vào game).
 *  - Vào 1 game: chọn cách kết nối TikTok, Bắt đầu, mở màn hình LIVE + bảng điều khiển, nối app điện thoại.
 *  - Nút "Cập nhật app": tải mã app mới (thư mục app-moi), mở lại app.
 * Mọi đường dẫn dữ liệu nằm cạnh file exe (thư mục games/ và data/).
 */
const { app, BrowserWindow, ipcMain, shell, dialog, Menu, session, desktopCapturer, clipboard } = require('electron');

// CHỐNG ĐỨNG HÌNH KHI MỞ GAME TOÀN MÀN HÌNH: Windows báo cửa sổ bị che -> trình duyệt ngừng vẽ -> OBS/TikTok Studio
// ghi được hình đứng yên. Tắt việc "ngừng vẽ khi bị che / chạy nền" cho mọi cửa sổ của app.
for (const sw of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) app.commandLine.appendSwitch(sw);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { Engine } = require('./lib/engine');
const { Games, RAW, REL } = require('./lib/games');
const { getJson, download } = require('./lib/download');
const { unzip } = require('./lib/unzip');

const HOME = process.env.KHO_HOME || path.dirname(process.execPath);
const UI_FILE = path.join(HOME, 'data', 'app-ui.json');
const bundled = JSON.parse(fs.readFileSync(path.join(__dirname, 'games.json'), 'utf8'));
const games = new Games(HOME, bundled);
const engine = new Engine(process.execPath, !!process.versions.electron);
let win = null;
let remoteStatus = null;
let appLatest = 0;
let appBusy = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

const loadUi = () => {
  try {
    return JSON.parse(fs.readFileSync(UI_FILE, 'utf8'));
  } catch (e) {
    return {};
  }
};
const saveUi = (o) => {
  fs.mkdirSync(path.dirname(UI_FILE), { recursive: true });
  fs.writeFileSync(UI_FILE, JSON.stringify({ ...loadUi(), ...o }));
};

const appVersion = () => {
  try {
    return Number(JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8')).version) || 0;
  } catch (e) {
    return 0;
  }
};

function send(ch, data) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}

const running = () => (engine.game ? games.get(engine.game.id) || engine.game : null);
const origin = (g) => `http://${g.host || 'localhost'}:${g.port || 3000}`;

function fullState() {
  return {
    app: { version: appVersion(), latest: appLatest, busy: appBusy, home: HOME },
    games: games.list(),
    engine: engine.info(),
    logs: engine.logs.slice(-150),
    remote: remoteStatus,
    ui: loadUi(),
    edge: !!findEdge(),
    win: process.platform === 'win32',
  };
}
const pushGames = () => send('games', games.list());

function findEdge() {
  if (process.platform !== 'win32') return '';
  const dirs = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const d of dirs) {
    const f = path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (fs.existsSync(f)) return f;
  }
  return '';
}

/** Màn hình LIVE: ưu tiên Microsoft Edge (có giọng đọc tiếng Việt tự nhiên HoaiMy/NamMinh). */
function openInEdge(url, title, size) {
  const edge = findEdge();
  if (edge) {
    const prof = path.join(HOME, 'data', 'edge-profile');
    const p = cp.spawn(edge, ['--app=' + url, '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--autoplay-policy=no-user-gesture-required', '--user-data-dir=' + prof, '--no-first-run', '--disable-pinch', '--window-size=' + size.join(',')], { detached: true, stdio: 'ignore' });
    p.on('error', () => openElectron(url, title, size));
    p.unref();
    return 'edge';
  }
  openElectron(url, title, size);
  return 'electron';
}

function openElectron(url, title, size) {
  const w = new BrowserWindow({ width: size[0], height: size[1], title, autoHideMenuBar: true, webPreferences: { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  w.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  w.webContents.on('zoom-changed', () => w.webContents.setZoomFactor(1));
  w.loadURL(url);
  return w;
}

async function api(g, pathname, body) {
  const r = await fetch(origin(g) + pathname, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  return r.json();
}

setInterval(async () => {
  const g = running();
  if (!g || !g.remote || engine.state !== 'on') {
    if (remoteStatus) send('remote', (remoteStatus = null));
    return;
  }
  try {
    remoteStatus = await api(g, '/remote');
  } catch (e) {
    remoteStatus = null;
  }
  send('remote', remoteStatus);
}, 1500);

async function checkAll() {
  await games.refresh();
  try {
    appLatest = Number((await getJson(`${RAW}/kho-game/version.json`)).version) || 0;
  } catch (e) {
    /* không có mạng */
  }
  pushGames();
  send('app', { version: appVersion(), latest: appLatest, busy: appBusy, home: HOME });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1040,
    height: 780,
    minWidth: 780,
    minHeight: 580,
    title: 'Kho Game LIVE',
    backgroundColor: '#12151f',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.on('close', (e) => {
    if (engine.state === 'off' || win.forceClose) return;
    const g = running();
    const c = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Tắt game và thoát', 'Ở lại'], defaultId: 1, cancelId: 1, title: 'Kho Game LIVE', message: `${g ? g.name : 'Game'} đang chạy. Thoát app sẽ tắt game.` });
    if (c === 1) e.preventDefault();
  });
  win.on('closed', () => (win = null));
}

ipcMain.handle('state', () => fullState());
ipcMain.handle('refresh', async () => {
  await checkAll();
  return fullState();
});

ipcMain.handle('install', async (_e, id) => {
  if (engine.game && engine.game.id === id && engine.state !== 'off') return { ok: false, error: 'Hãy bấm "Dừng" game này trước rồi mới cập nhật.' };
  try {
    const r = await games.install(id, (p) => {
      send('progress', { id, ...p });
      pushGames();
    });
    pushGames();
    return r;
  } catch (e) {
    pushGames();
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('start', async (_e, { id, mode, tiktok }) => {
  const g = games.get(id);
  if (!g) return { ok: false, error: 'Không có game này.' };
  if (!games.installed(id)) return { ok: false, error: 'Chưa tải game này. Bấm "Tải game" trước.' };
  const tk = String(tiktok || '').trim().replace(/^@/, '').replace(/[^\w.]/g, '');
  if (mode !== 'demo' && !tk) return { ok: false, error: 'Hãy nhập ID TikTok của bạn (không có dấu @).' };
  if (engine.state !== 'off') {
    if (engine.game && engine.game.id === id) return { ok: false, error: 'Game này đang chạy rồi.' };
    await engine.stopAndWait(); // các game dùng chung cổng: tắt game cũ trước
  }
  const modes = { ...(loadUi().modes || {}), [id]: mode };
  saveUi({ tiktok: tk || loadUi().tiktok || '', modes, last: id });
  engine.start(g, games.gameDir(id), mode, tk);
  return { ok: true };
});
ipcMain.handle('stop', async () => {
  await engine.stopAndWait();
  return { ok: true };
});

ipcMain.handle('openView', (_e, i) => {
  const g = running();
  if (!g || engine.state !== 'on') return { ok: false, error: 'Bấm "Bắt đầu" trước.' };
  const v = (g.views || [])[i];
  if (!v) return { ok: false };
  if (v.exe) return engine.openExe(v.exe);
  return { ok: true, by: openInEdge(origin(g) + v.path, `${g.name} - màn hình phát`, v.size || [540, 960]) };
});
// Chép link màn hình phát để dán vào TikTok LIVE Studio (+ Thêm nguồn → Link): game vẽ ngay trong Studio,
// không cần mở cửa sổ Edge, không cần OBS, chơi game khác toàn màn hình cũng không đứng hình.
ipcMain.handle('copyViewLink', (_e, a) => {
  const i = a && a.i;
  const g = games.list().find((x) => x.id === (a && a.id));
  const v = g && (g.views || [])[i];
  if (!g || !v || !v.path) return { ok: false, error: 'Màn hình này không có link.' };
  const url = origin(g) + v.path;
  clipboard.writeText(url);
  const [w, h] = v.size && v.size[0] > v.size[1] ? [1920, 1080] : [1080, 1920];
  return { ok: true, url, w, h, running: !!running() && running().id === g.id && engine.state === 'on' };
});
ipcMain.handle('openPanel', () => {
  const g = running();
  if (!g || engine.state !== 'on') return { ok: false, error: 'Bấm "Bắt đầu" trước.' };
  openElectron(origin(g) + (g.panel || '/'), `${g.name} - bảng điều khiển`, [1200, 820]);
  return { ok: true };
});
ipcMain.handle('openFolder', (_e, { id, rel }) => {
  const d = id ? path.join(games.gameDir(id), rel || '') : HOME;
  fs.mkdirSync(d, { recursive: true });
  return shell.openPath(d);
});
ipcMain.handle('importOld', async (_e, id) => {
  if (engine.game && engine.game.id === id && engine.state !== 'off') return { ok: false, error: 'Hãy bấm "Dừng" game trước rồi mới lấy dữ liệu cũ.' };
  const g = games.get(id);
  const r = await dialog.showOpenDialog(win, { title: `Chọn thư mục app/game ${g ? g.name : ''} cũ`, properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, error: '' };
  try {
    return games.importOld(id, r.filePaths[0]);
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('remoteConfig', async (_e, b) => {
  const g = running();
  if (!g || engine.state !== 'on') return { ok: false, error: 'Hãy bấm "Bắt đầu" để chạy game trước.' };
  try {
    return await api(g, '/remote/config', b);
  } catch (e) {
    return { ok: false, error: 'Game chưa sẵn sàng, đợi vài giây rồi thử lại.' };
  }
});

/** Cập nhật mã app: tải kho-game-app.zip -> thư mục app-moi -> mở lại app. */
ipcMain.handle('updateApp', async () => {
  if (appBusy) return { ok: false, error: 'Đang cập nhật rồi.' };
  const tmp = path.join(HOME, 'data', 'app-tai-ve.zip');
  const fresh = path.join(HOME, 'app-moi.tam');
  const dst = path.join(HOME, 'app-moi');
  const step = (text) => send('app', { version: appVersion(), latest: appLatest, busy: (appBusy = text), home: HOME });
  try {
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    step('Đang tải bản app mới…');
    await download(`${REL}/kho-game-app.zip`, tmp, (pct) => step(`Đang tải bản app mới… ${pct}%`));
    step('Đang giải nén…');
    fs.rmSync(fresh, { recursive: true, force: true });
    await unzip(tmp, fresh);
    const v = Number(JSON.parse(fs.readFileSync(path.join(fresh, 'version.json'), 'utf8')).version) || 0;
    if (v <= appVersion()) throw new Error('Bản app mới đang được đóng gói, đợi 3-5 phút rồi bấm lại.');
    fs.rmSync(dst, { recursive: true, force: true });
    fs.renameSync(fresh, dst);
    step('Xong, đang mở lại app…');
    await engine.stopAndWait();
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 800);
    return { ok: true };
  } catch (e) {
    appBusy = null;
    step(null);
    return { ok: false, error: e.message };
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(fresh, { recursive: true, force: true });
  }
});

/*
 * ĐÈN NHÁY THEO NHẠC (game có mục "listen", vd Live Bar): khi game chạy, mở ẩn trang nghe nhạc của game,
 * cho trang đó nghe MỌI âm thanh của máy (loopback: nhạc nền game, nhạc mở trên trình duyệt...) mà không hỏi chọn màn hình.
 */
let listenWin = null;
function closeListener() {
  if (listenWin && !listenWin.isDestroyed()) listenWin.destroy();
  listenWin = null;
}
function openListener(g) {
  closeListener();
  const ses = session.fromPartition('nghe-nhac');
  ses.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((s) => cb(s[0] ? { video: s[0], audio: 'loopback' } : {}))
      .catch(() => cb({}));
  });
  listenWin = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { partition: 'nghe-nhac', backgroundThrottling: false } });
  listenWin.webContents.on('did-finish-load', () => {
    if (!listenWin) return;
    listenWin.webContents
      .executeJavaScript('window.startListen ? window.startListen() : false', true)
      .then((ok) => engine.log(ok ? '🎧 Đèn nháy theo nhạc: đang nghe âm thanh của máy.' : '🎧 Đèn nháy theo nhạc: chưa nghe được âm thanh của máy.'))
      .catch(() => engine.log('🎧 Đèn nháy theo nhạc: chưa nghe được âm thanh của máy.'));
  });
  listenWin.loadURL(origin(g) + g.listen);
}

engine.on('log', (l) => send('log', l));
engine.on('state', (s) => {
  send('engine', s);
  const g = running();
  if (s.state === 'on' && g && g.listen) openListener(g);
  else if (s.state !== 'on') closeListener();
});

app.whenReady().then(() => {
  createWindow();
  checkAll();
  setInterval(checkAll, 30 * 60 * 1000); // 30 phút xem có game / bản mới không
});
app.on('before-quit', () => {
  if (win) win.forceClose = true;
  engine.stop();
});
app.on('window-all-closed', () => app.quit());
