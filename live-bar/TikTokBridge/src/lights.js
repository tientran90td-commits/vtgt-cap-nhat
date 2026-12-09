'use strict';
/*
 * ĐÈN NHÁY THEO NHẠC (module riêng, server.js chỉ gọi vài chỗ).
 *  - Trang nghe-nhac.html (app Kho Game LIVE tự mở ẩn) nghe MỌI âm thanh trên máy (nhạc nền game, nhạc mở trên trình duyệt...),
 *    tìm nhịp, gửi { type:'music', level, bass, beat } lên đây (vai trò "listener").
 *  - Máy chủ chuyển cho trang den-nhay.html (vai trò "lights") = lớp đèn phủ, thêm vào phần mềm phát làm nguồn Trình duyệt.
 *  - Cài đặt đèn (bật/tắt, độ mạnh, chớp trắng, bảng màu) lưu ở config/lights.json, chỉnh ở bảng điều khiển.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'config', 'lights.json');
const DEFAULTS = { enabled: true, strength: 70, strobe: true, palette: 'cau-vong' };
const PALETTES = ['cau-vong', 'neon', 'am', 'lanh'];
const ROLES = ['lights', 'listener'];

function sanitize(c = {}) {
    return {
        enabled: c.enabled !== false,
        strength: Math.max(10, Math.min(100, Math.round(Number(c.strength) || DEFAULTS.strength))),
        strobe: c.strobe !== false,
        palette: PALETTES.includes(c.palette) ? c.palette : DEFAULTS.palette,
    };
}

function load() {
    try {
        return sanitize(JSON.parse(fs.readFileSync(FILE, 'utf8')));
    } catch {
        return { ...DEFAULTS };
    }
}

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

function createLights({ wss, WebSocket, send }) {
    let cfg = load();
    let lastMusicAt = 0;
    let lastListening = false;

    const listening = () => Date.now() - lastMusicAt < 3000;
    const status = () => ({ type: 'lights_config', lights: cfg, listening: listening() });
    const toRoles = (roles, data) => {
        const payload = JSON.stringify(data);
        for (const c of wss.clients) if (c.readyState === WebSocket.OPEN && roles.includes(c.role) && c.bufferedAmount < 256 * 1024) c.send(payload);
    };

    // báo bảng điều khiển khi app bắt đầu / thôi nghe nhạc
    setInterval(() => {
        const l = listening();
        if (l !== lastListening) {
            lastListening = l;
            toRoles(['control', 'lights'], status());
        }
    }, 1000).unref();

    return {
        ROLES,
        /** Số tin tối đa mỗi 5 giây cho từng vai trò (trang nghe nhạc gửi ~20 tin/giây). */
        rateLimit(ws) {
            return ws.role === 'listener' ? 200 : undefined;
        },
        onRegister(ws) {
            if (ws.role === 'lights' || ws.role === 'control') send(ws, status());
        },
        /** Trả về true nếu tin này là của đèn (đã xử lý). */
        handle(ws, message) {
            if (message.type === 'music') {
                if (ws.role !== 'listener') return true;
                lastMusicAt = Date.now();
                if (!cfg.enabled) return true;
                toRoles(['lights'], { type: 'music', level: clamp01(message.level), bass: clamp01(message.bass), beat: message.beat === true });
                return true;
            }
            if (message.type === 'lights_save') {
                if (ws.role !== 'control') {
                    send(ws, { type: 'error', message: 'Lệnh này chỉ dành cho bảng điều khiển.' });
                    return true;
                }
                cfg = sanitize(message.lights);
                fs.writeFile(FILE, JSON.stringify(cfg, null, 2) + '\n', () => {});
                toRoles(['control', 'lights'], status());
                return true;
            }
            return false;
        },
    };
}

module.exports = { createLights, sanitize, DEFAULTS };
