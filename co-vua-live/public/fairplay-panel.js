/*
 * MỤC "CHỐNG GIAN LẬN" trên bảng điều khiển (module riêng, máy chủ: src/fairplay).
 * Chỉ bảng điều khiển thấy; màn hình LIVE không hiện gì về chống gian lận.
 */
import { connect } from './net.js';
const $ = (id) => document.getElementById(id);
let lastAlert = 0;
let first = true;

const cls = (s) => (s == null ? 'na' : s >= 70 ? 'hi' : s >= 40 ? 'mid' : 'ok');
const pct = (v) => (v == null ? '–' : v + '%');

function render(s) {
  const f = s && s.fairplay;
  const set = s && s.settings;
  if (set && document.activeElement !== $('fairOn')) $('fairOn').checked = set.antiCheatOn !== false;
  if (set && document.activeElement !== $('fairLive')) $('fairLive').checked = set.fairShowLive !== false;
  const on = !!(f && f.on);
  for (const id of ['fairTbl', 'fairWhy', 'fairList', 'fairClearAll']) $(id).classList.toggle('hidden', !on);
  document.querySelector('#fairCard .fair-h3').classList.toggle('hidden', !on);
  if (!on) {
    $('fairState').textContent = 'Đang tắt.';
    $('fairAlert').classList.add('hidden');
    return;
  }
  const eng = { ready: '✅ máy chấm sẵn sàng', starting: '⏳ đang mở máy chấm…', error: '❌ máy chấm lỗi, đang thử mở lại', off: '…' }[f.engine] || f.engine;
  $('fairState').textContent = `${eng}${f.pending ? ` · đang chấm ${f.pending} nước` : ''}${f.ended ? ' · ván vừa xong, đã lưu kết quả' : ''}`;
  // bảng ván đang đánh
  const tb = $('fairTbl').tBodies[0];
  tb.replaceChildren();
  const why = [];
  for (const mark of ['X', 'O']) {
    const p = f.cur && f.cur[mark];
    const tr = document.createElement('tr');
    if (!p) {
      tr.innerHTML = `<td colspan="6" class="muted">${mark === 'X' ? 'Trắng' : 'Đen'}: chưa có nước để chấm</td>`;
    } else {
      const tm = p.timing ? `~${p.timing.med}s${p.timing.cv < 0.25 ? ' (đều)' : ''}` : '–';
      const sc = p.score == null ? `chưa đủ (${p.rel}/8)` : p.score;
      tr.innerHTML = `<td></td><td>${p.n}</td><td>${pct(p.good)}</td><td>${pct(p.acc)}</td><td>${tm}</td><td><span class="fair-score ${cls(p.score)}">${sc}</span></td>`;
      tr.firstChild.textContent = `${mark === 'X' ? '⚪' : '⚫'} ${p.name} (Elo ${p.elo})`;
      if (p.reasons && p.reasons.length) why.push(`${p.name}: ${p.reasons.join('; ')}`);
    }
    tb.appendChild(tr);
  }
  $('fairWhy').textContent = why.length ? 'Lý do: ' + why.join(' • ') : '';
  // cảnh báo mới (hiện lại khi có cảnh báo mới)
  if (f.alert && f.alert.id !== lastAlert) {
    lastAlert = f.alert.id;
    $('fairAlert').textContent = f.alert.text;
    $('fairAlert').classList.remove('hidden');
    if (!first) $('fairCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  first = false;
  // danh sách bị đánh dấu
  const box = $('fairList');
  box.replaceChildren();
  if (!f.flagged.length) box.innerHTML = '<span class="muted">Chưa có ai.</span>';
  for (const u of f.flagged) {
    const row = document.createElement('div');
    row.className = 'row';
    const t = document.createElement('span');
    t.textContent = `${u.name}: ${u.flags ? `${u.flags} lần nghi dùng máy (cao nhất ${u.maxScore}/100)` : ''}${u.flags && u.sandbag ? ' · ' : ''}${u.sandbag ? 'nghi cố tình thua' : ''} · ${u.games} ván đã chấm`;
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Xóa';
    b.title = 'Xóa lịch sử chống gian lận của người này';
    b.onclick = () => confirm(`Xóa lịch sử chống gian lận của ${u.name}?`) && net.command('fairClear', { id: u.id });
    row.append(t, b);
    box.appendChild(row);
  }
}

const net = connect(render, null);
$('fairOn').onchange = () => net.command('settings', { patch: { antiCheatOn: $('fairOn').checked } });
$('fairLive').onchange = () => net.command('settings', { patch: { fairShowLive: $('fairLive').checked } });
$('fairClearAll').onclick = () => confirm('Xóa hết lịch sử chống gian lận của mọi người?') && net.command('fairClear', {});
$('fairAlert').onclick = () => $('fairAlert').classList.add('hidden');
