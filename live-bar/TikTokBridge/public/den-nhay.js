'use strict';
/*
 * LỚP ĐÈN NHÁY THEO NHẠC (nền trong suốt): thêm vào phần mềm phát làm nguồn Trình duyệt, đặt TRÊN cửa sổ game.
 * Đèn quét từ trên xuống, viền màu dưới sàn sáng theo tiếng trầm, đổi màu theo nhịp, chớp trắng nhẹ ở nhịp mạnh.
 * Chớp trắng tối đa 3 lần/giây (giới hạn an toàn cho người nhạy cảm với ánh sáng nháy).
 * Thử không cần nhạc: thêm ?thu=1 vào địa chỉ.
 */
const cv = document.getElementById('c');
const g = cv.getContext('2d');
const demo = new URLSearchParams(location.search).has('thu');
let cfg = { enabled: true, strength: 70, strobe: true, palette: 'cau-vong' };
let lastData = 0;
let bass = 0;
let level = 0;
let flash = 0;
let lastFlash = 0;
let hue = 0;
let kick = 0;

const PAL = {
    'cau-vong': null, // chạy đủ màu
    neon: [320, 190, 275, 160],
    am: [0, 25, 45, 340],
    lanh: [200, 230, 175, 260],
};
function colorAt(i) {
    const p = PAL[cfg.palette];
    if (!p) return (hue + i * 55) % 360;
    return p[(Math.floor(hue / 90) + i) % p.length];
}

function onBeat(strong) {
    hue = (hue + 47) % 360;
    kick = 1;
    const now = performance.now();
    if (cfg.strobe && strong && now - lastFlash >= 340) {
        flash = 1;
        lastFlash = now;
    }
}

function connect() {
    if (demo) return;
    const ws = new WebSocket(`ws://${location.host}/`);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'register', role: 'lights' }));
    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === 'lights_config') cfg = m.lights;
        if (m.type === 'music') {
            lastData = performance.now();
            bass = Math.max(bass * 0.6, m.bass);
            level = level * 0.6 + m.level * 0.4;
            if (m.beat) onBeat(m.bass > 0.75);
        }
    };
    ws.onclose = () => setTimeout(connect, 1500);
}
connect();

function resize() {
    const r = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(innerWidth * r);
    cv.height = Math.round(innerHeight * r);
}
addEventListener('resize', resize);
resize();

let lastT = performance.now();
let demoBeat = 0;
function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (t - lastT) / 1000);
    lastT = t;
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    if (demo) {
        // nhịp giả 124 nhịp/phút để xem thử
        demoBeat += dt * (124 / 60);
        if (demoBeat >= 1) {
            demoBeat -= 1;
            onBeat(Math.random() < 0.4);
            bass = 0.9;
        }
        bass *= 0.9;
        level = 0.5 + 0.3 * Math.sin(t / 900);
        lastData = t;
    }
    if (!cfg.enabled) return;
    const live = t - lastData < 2500;
    bass *= Math.pow(0.08, dt); // tắt dần giữa các nhịp
    kick *= Math.pow(0.01, dt);
    flash *= Math.pow(0.0005, dt);
    const k = cfg.strength / 100;
    const energy = live ? Math.min(1, bass * 0.8 + level * 0.35) : 0.12; // không có nhạc: đèn quét mờ
    g.globalCompositeOperation = 'lighter';

    // 1) đèn quét từ trần
    const N = 6;
    const sec = t / 1000;
    for (let i = 0; i < N; i++) {
        const x = W * (0.08 + (0.84 * i) / (N - 1));
        const swing = Math.sin(sec * (0.55 + i * 0.07) + i * 1.7) * 0.55 + kick * 0.15 * (i % 2 ? 1 : -1);
        const len = H * 1.15;
        const spread = 0.09 + 0.05 * energy;
        const a = (0.16 + 0.6 * energy) * k;
        const h = colorAt(i);
        g.save();
        g.translate(x, -H * 0.02);
        g.rotate(swing);
        const grad = g.createLinearGradient(0, 0, 0, len);
        grad.addColorStop(0, `hsla(${h},100%,62%,${a})`);
        grad.addColorStop(0.7, `hsla(${h},100%,52%,${a * 0.45})`);
        grad.addColorStop(1, `hsla(${h},100%,50%,0)`);
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(-W * 0.006, 0);
        g.lineTo(W * 0.006, 0);
        g.lineTo(Math.tan(spread) * len, len);
        g.lineTo(-Math.tan(spread) * len, len);
        g.closePath();
        g.fill();
        g.restore();
        // bóng đèn trên trần
        g.fillStyle = `hsla(${h},100%,80%,${(0.25 + 0.6 * energy) * k})`;
        g.beginPath();
        g.arc(x, H * 0.008, W * 0.016, 0, Math.PI * 2);
        g.fill();
    }

    // 2) viền màu dưới sàn + hai bên, sáng theo tiếng trầm
    const wash = (0.1 + 0.5 * energy) * k;
    for (const [cx, i] of [[0, 1], [W, 3], [W / 2, 2]]) {
        const r = W * (0.55 + 0.25 * kick);
        const rg = g.createRadialGradient(cx, H, 0, cx, H, r);
        rg.addColorStop(0, `hsla(${colorAt(i)},100%,55%,${wash})`);
        rg.addColorStop(1, `hsla(${colorAt(i)},100%,50%,0)`);
        g.fillStyle = rg;
        g.fillRect(0, 0, W, H);
    }

    // 3) chớp trắng nhẹ ở nhịp mạnh (tối đa 3 lần/giây)
    if (flash > 0.02) {
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = `rgba(255,255,255,${flash * 0.22 * k})`;
        g.fillRect(0, 0, W, H);
    }
    g.globalCompositeOperation = 'source-over';
}
requestAnimationFrame(frame);
