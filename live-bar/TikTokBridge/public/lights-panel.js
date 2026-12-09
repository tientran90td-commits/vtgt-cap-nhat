'use strict';
/* MỤC "ĐÈN NHÁY THEO NHẠC" TRÊN BẢNG ĐIỀU KHIỂN (máy chủ: src/lights.js). Kết nối riêng để không đụng control.js. */
(() => {
    const $ = (id) => document.getElementById(id);
    const url = `http://${location.host}/den-nhay.html`;
    $('lgUrl').textContent = url;
    let ws = null;
    function show(m) {
        const c = m.lights;
        $('lgOn').checked = c.enabled;
        $('lgStrobe').checked = c.strobe;
        $('lgStr').value = c.strength;
        $('lgStrV').textContent = c.strength + '%';
        $('lgPal').value = c.palette;
        const l = $('lgListen');
        l.className = 'chip ' + (m.listening ? 'on' : 'off');
        l.textContent = m.listening ? '🎧 đang nghe nhạc' : '🔇 chưa nghe thấy nhạc';
    }
    function connect() {
        ws = new WebSocket(`ws://${location.host}/`);
        ws.onopen = () => ws.send(JSON.stringify({ type: 'register', role: 'control' }));
        ws.onmessage = (e) => {
            const m = JSON.parse(e.data);
            if (m.type === 'lights_config') show(m);
        };
        ws.onclose = () => setTimeout(connect, 1500);
    }
    connect();
    $('lgStr').oninput = () => ($('lgStrV').textContent = $('lgStr').value + '%');
    $('lgSave').onclick = () => {
        ws.send(JSON.stringify({ type: 'lights_save', lights: { enabled: $('lgOn').checked, strobe: $('lgStrobe').checked, strength: Number($('lgStr').value), palette: $('lgPal').value } }));
        $('lgMsg').textContent = 'Đã lưu, đèn đổi ngay.';
        setTimeout(() => ($('lgMsg').textContent = ''), 2500);
    };
    $('lgCopy').onclick = async () => {
        try {
            await navigator.clipboard.writeText(url);
            $('lgMsg').textContent = 'Đã chép link.';
        } catch {
            $('lgMsg').textContent = 'Chép tay link ở dưới.';
        }
        setTimeout(() => ($('lgMsg').textContent = ''), 2500);
    };
    $('lgTry').onclick = () => window.open('/den-nhay.html?thu=1', '_blank', 'width=540,height=960');
})();
