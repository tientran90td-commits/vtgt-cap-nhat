'use strict';
/*
 * DANH SÁCH GAME + TẢI / CẬP NHẬT GAME.
 * Danh sách lấy từ kho GitHub (kho-game/games.json): làm game mới chỉ cần thêm 1 mục vào file đó là app hiện game mới để tải.
 * Mỗi game cài vào thư mục games/<id> cạnh app. Cập nhật = tải gói mới, chép lại dữ liệu cần giữ (bảng xếp hạng, cài đặt, ID TikTok...).
 */
const fs = require('fs');
const path = require('path');
const { getJson, download } = require('./download');
const { unzip } = require('./unzip');

const REPO = process.env.KHO_REPO || 'tientran90td-commits/vtgt-cap-nhat';
const RAW = process.env.KHO_RAW || `https://raw.githubusercontent.com/${REPO}/main`;
const REL = process.env.KHO_REL || `https://github.com/${REPO}/releases/download/kho-game`;

class Games {
  constructor(home, bundledCatalog) {
    this.home = home; // thư mục app (chứa games/, data/)
    this.dir = path.join(home, 'games');
    this.cacheFile = path.join(home, 'data', 'danh-sach-game.json');
    this.bundled = bundledCatalog;
    this.catalog = this.readCache() || bundledCatalog;
    this.latest = {}; // id -> số phiên bản mới nhất trên kho
    this.busy = {}; // id -> { text, pct } khi đang tải
  }

  readCache() {
    try {
      const c = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
      return Array.isArray(c.games) ? c : null;
    } catch (e) {
      return null;
    }
  }

  /** Lấy danh sách game + số phiên bản mới nhất từ kho (không có mạng thì dùng bản đã lưu). */
  async refresh() {
    try {
      const c = await getJson(`${RAW}/kho-game/games.json`);
      if (Array.isArray(c.games) && c.games.length) {
        this.catalog = c;
        fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
        fs.writeFileSync(this.cacheFile, JSON.stringify(c));
      }
    } catch (e) {
      /* không có mạng: dùng danh sách cũ */
    }
    await Promise.all(
      this.catalog.games.map(async (g) => {
        try {
          this.latest[g.id] = Number((await getJson(`${RAW}/${g.folder}/version.json`)).version) || 0;
        } catch (e) {
          /* bỏ qua */
        }
      })
    );
  }

  get(id) {
    return this.catalog.games.find((g) => g.id === id);
  }

  gameDir(id) {
    return path.join(this.dir, id);
  }

  installed(id) {
    try {
      return Number(JSON.parse(fs.readFileSync(path.join(this.gameDir(id), 'version.json'), 'utf8')).version) || 0;
    } catch (e) {
      return 0;
    }
  }

  list() {
    return this.catalog.games.map((g) => {
      const have = this.installed(g.id);
      const latest = this.latest[g.id] || 0;
      return { ...g, have, latest, update: have > 0 && latest > have, busy: this.busy[g.id] || null };
    });
  }

  /** Tải (lần đầu) hoặc cập nhật game. onStep({text, pct}) để hiện tiến độ. */
  async install(id, onStep) {
    const g = this.get(id);
    if (!g) throw new Error('Không có game này');
    if (this.busy[id]) throw new Error('Đang tải game này rồi');
    const step = (text, pct) => {
      this.busy[id] = { text, pct };
      onStep(this.busy[id]);
    };
    const tmp = path.join(this.dir, '_tai-ve');
    fs.mkdirSync(tmp, { recursive: true });
    const zip = path.join(tmp, g.zip);
    const fresh = path.join(this.dir, id + '.moi');
    try {
      step('Đang tải gói game…', 0);
      await download(`${REL}/${g.zip}`, zip, (pct, mb, note, all) => step(`Đang tải… ${mb}${all ? '/' + all : ''} MB${note ? ' · ' + note : ''}`, pct));
      step('Đang giải nén…', 0);
      fs.rmSync(fresh, { recursive: true, force: true });
      await unzip(zip, fresh, (k, n) => k % 25 === 0 && step(`Đang giải nén… (${k}/${n} file)`, Math.round((k / n) * 100)));
      const newVer = (() => {
        try {
          return Number(JSON.parse(fs.readFileSync(path.join(fresh, 'version.json'), 'utf8')).version) || 0;
        } catch (e) {
          return 0;
        }
      })();
      const old = this.gameDir(id);
      const had = fs.existsSync(old);
      if (had && newVer && newVer < this.installed(id)) throw new Error('Gói trên kho cũ hơn bản đang có (bản mới đang được đóng gói). Đợi 3-5 phút rồi bấm lại.');
      // giữ lại dữ liệu của bạn
      if (had) {
        step('Đang chép lại dữ liệu của bạn…', 100);
        for (const k of g.keep || []) {
          const from = path.join(old, k);
          if (fs.existsSync(from)) fs.cpSync(from, path.join(fresh, k), { recursive: true, force: true });
        }
      }
      const trash = path.join(this.dir, id + '.cu');
      fs.rmSync(trash, { recursive: true, force: true });
      if (had) fs.renameSync(old, trash);
      fs.renameSync(fresh, old);
      fs.rmSync(trash, { recursive: true, force: true });
      return { ok: true, version: newVer, updated: had };
    } finally {
      delete this.busy[id];
      fs.rmSync(zip, { force: true });
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  }

  /** Lấy bảng xếp hạng + cài đặt từ app cũ (chọn thư mục app/game cũ). */
  importOld(id, pick) {
    const g = this.get(id);
    const files = (g && g.importFiles) || [];
    if (!files.length) return { ok: false, error: 'Game này không có dữ liệu cũ để lấy.' };
    const cands = [path.join(pick, 'data'), path.join(pick, 'resources', 'app', 'data'), pick];
    const src = cands.find((d) => files.some((f) => fs.existsSync(path.join(d, f))));
    if (!src) return { ok: false, error: `Không thấy dữ liệu cũ (${files.join(', ')}) trong thư mục đó. Hãy chọn đúng thư mục app/game cũ.` };
    const dst = path.join(this.gameDir(id), 'data');
    fs.mkdirSync(dst, { recursive: true });
    const done = [];
    for (const f of files) {
      const from = path.join(src, f);
      if (!fs.existsSync(from)) continue;
      const to = path.join(dst, f);
      if (fs.existsSync(to)) fs.copyFileSync(to, to + '.truoc-khi-lay-du-lieu-cu');
      fs.copyFileSync(from, to);
      done.push(f);
    }
    for (const f of ['ten-tiktok.txt', 'euler-api-key.txt', 'ai-api-key.txt']) {
      for (const d of [pick, path.join(pick, 'resources', 'app')]) {
        const from = path.join(d, f);
        const to = path.join(this.gameDir(id), f);
        if (fs.existsSync(from) && !fs.existsSync(to)) {
          fs.copyFileSync(from, to);
          done.push(f);
          break;
        }
      }
    }
    return { ok: true, done };
  }
}

module.exports = { Games, RAW, REL };
