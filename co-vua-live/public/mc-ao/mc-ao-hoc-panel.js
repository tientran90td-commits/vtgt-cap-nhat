/*
 * MỤC "MC HỌC DẦN" trên bảng điều khiển (module riêng; máy chủ: src/mc-ao/hoc.js).
 *  - Dạy MC: gõ điều MC cần biết về kênh (lịch LIVE, tên admin, luật riêng...) -> MC luôn nhớ.
 *  - Mấy câu MC vừa trả lời: 👍 câu hay (MC học theo khi gặp câu hỏi giống), 👎 câu dở (không bao giờ học theo).
 *  - Mở thư mục dữ liệu (data/mc-ao-hoc): hoi-dap.jsonl giữ toàn bộ hỏi đáp để sau này dùng lại.
 */
const $ = (id) => document.getElementById(id);
let lastKey = '';
let cmd = () => {};

export function renderHoc(v) {
  const h = v && v.hoc;
  if (!h) return;
  $('mcHocState').textContent = `📚 Đã ghi ${h.total} lượt hỏi đáp · 👍 ${h.good} · 👎 ${h.bad} · ${h.engaged} lượt người xem nói tiếp (trả lời trúng) · ${h.facts.length} điều đã dạy`;
  const key = JSON.stringify([h.facts, h.recent]);
  if (key === lastKey) return;
  lastKey = key;
  $('mcHocFacts').replaceChildren(
    ...h.facts.map((f, i) => {
      const li = document.createElement('li');
      const x = Object.assign(document.createElement('button'), { type: 'button', textContent: '✕', title: 'Xoá điều này' });
      x.addEventListener('click', () => cmd({ op: 'xoa', i }));
      li.append(document.createTextNode(f + ' '), x);
      return li;
    })
  );
  $('mcHocRecent').replaceChildren(
    ...h.recent.map((r) => {
      const li = document.createElement('li');
      const q = document.createElement('div');
      q.className = 'hoc-q';
      q.textContent = `${r.ten}: ${r.hoi}`;
      const a = document.createElement('div');
      a.className = 'hoc-a';
      a.textContent = `MC: ${r.dap}${r.noiTiep ? '  💬' : ''}`;
      const up = Object.assign(document.createElement('button'), { type: 'button', textContent: '👍', className: r.cham > 0 ? 'on' : '' });
      const down = Object.assign(document.createElement('button'), { type: 'button', textContent: '👎', className: r.cham < 0 ? 'on' : '' });
      up.addEventListener('click', () => cmd({ op: 'cham', id: r.id, v: r.cham > 0 ? 0 : 1 }));
      down.addEventListener('click', () => cmd({ op: 'cham', id: r.id, v: r.cham < 0 ? 0 : -1 }));
      const btns = document.createElement('span');
      btns.className = 'hoc-btns';
      btns.append(up, down);
      li.append(btns, q, a);
      return li;
    })
  );
  if (!h.recent.length) $('mcHocRecent').innerHTML = '<li class="hint tiny">Chưa có câu nào - MC trả lời bình luận (cần khóa AI) thì sẽ hiện ở đây.</li>';
}

export function setupHocPanel({ command }) {
  cmd = (o) => command('mcAo', { act: 'hoc', ...o });
  const teach = () => {
    const t = $('mcHocText').value.trim();
    if (!t) return;
    cmd({ op: 'day', text: t });
    $('mcHocText').value = '';
  };
  $('mcHocAdd').addEventListener('click', teach);
  $('mcHocText').addEventListener('keydown', (e) => e.key === 'Enter' && teach());
  $('mcHocFolder').addEventListener('click', () => cmd({ op: 'thuMuc' }));
}
