'use strict';
/*
 * NGHE ÂM THANH CỦA MÁY (mọi chương trình: nhạc nền game, nhạc mở trên trình duyệt...) và tìm nhịp nhạc,
 * gửi về máy chủ Live Bar 20 lần/giây để lớp đèn (den-nhay.html) nháy theo.
 * Nhịp = tiếng trầm (bass) bỗng mạnh hơn hẳn mức trung bình vừa qua.
 */
const $ = (id) => document.getElementById(id);
let ws = null;
let started = false;

function connect() {
    ws = new WebSocket(`ws://${location.host}/`);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'register', role: 'listener' }));
    ws.onclose = () => setTimeout(connect, 1500);
}
connect();

async function startListen() {
    if (started) return true;
    let stream;
    try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    } catch (e) {
        $('st').textContent = 'Không nghe được âm thanh: ' + e.message;
        return false;
    }
    stream.getVideoTracks().forEach((t) => t.stop()); // chỉ cần tiếng
    if (!stream.getAudioTracks().length) {
        $('st').textContent = 'Không có âm thanh. Nhớ tích "Chia sẻ âm thanh hệ thống" khi chọn màn hình.';
        return false;
    }
    started = true;
    const ac = new AudioContext();
    const src = ac.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const an = ac.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.55;
    src.connect(an); // không nối ra loa: tránh nghe 2 lần
    const bins = new Uint8Array(an.frequencyBinCount);
    const hz = ac.sampleRate / an.fftSize;
    const b0 = Math.max(1, Math.floor(30 / hz));
    const b1 = Math.ceil(160 / hz);
    const top = Math.min(bins.length, Math.ceil(8000 / hz));
    let avgBass = 0.1;
    let lastBeat = 0;
    let peak = 0.3; // tự chỉnh theo độ to của nhạc
    setInterval(() => {
        if (ac.state === 'suspended') ac.resume();
        an.getByteFrequencyData(bins);
        let s = 0;
        for (let i = b0; i <= b1; i++) s += bins[i];
        const bassRaw = s / (b1 - b0 + 1) / 255;
        let t = 0;
        for (let i = 1; i < top; i++) t += bins[i];
        const levelRaw = t / (top - 1) / 255;
        peak = Math.max(peak * 0.998, bassRaw, 0.15);
        const bass = Math.min(1, bassRaw / peak);
        const level = Math.min(1, levelRaw / Math.max(0.12, peak * 0.6));
        const now = performance.now();
        const beat = bassRaw > avgBass * 1.3 && bass > 0.45 && now - lastBeat > 260;
        if (beat) lastBeat = now;
        avgBass = avgBass * 0.93 + bassRaw * 0.07;
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'music', level, bass, beat }));
        $('bar').firstElementChild.style.width = Math.round(bass * 100) + '%';
    }, 50);
    $('st').textContent = '✅ Đang nghe âm thanh của máy. Đèn sẽ nháy theo nhạc.';
    $('go').disabled = true;
    return true;
}
window.startListen = startListen;
$('go').onclick = startListen;
