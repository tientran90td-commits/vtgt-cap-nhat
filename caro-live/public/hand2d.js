/*
 * BÀN TAY TRÊN BÀN CỜ 2D: khi nhân vật đặt quân, một bàn tay hoạt hình thò vào bàn cờ chính, 2 ngón (cái + trỏ) KẸP quân cờ,
 * đưa tới ô, đặt xuống, nhả ngón ra, rồi rút tay về. Cử động bám đúng các giai đoạn đặt cờ của nhân vật 3D
 * (character.js: idea -> lift -> down -> hold -> return) nên khớp với cảnh 3D và với lúc quân hiện lên.
 * Chỉ VẼ; không tác động luật chơi. Tắt/bật bằng setting "handOn" (board.js đọc view.hand).
 */

const DUR = { idea: 0.38, lift: 0.5, down: 0.26, hold: 0.22, return: 0.65 }; // khớp character.js
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, k) => a + (b - a) * k;

const HAND_K = 1.8; // bàn tay to gấp bấy nhiêu lần 1 ô cờ
const SLEEVE = { X: '#d63a46', O: '#2f7fe0' };
const SKIN = '#ffdcc6';
const SKIN_SHADE = '#f2b99c';
const INK = '#7a4a3c';

/** Tính vị trí / độ cao / độ mở ngón / độ mờ của bàn tay tại giai đoạn phase, tiến độ t (giây). */
export function handPose(phase, t) {
  const p = clamp01(t / (DUR[phase] || 0.3));
  switch (phase) {
    case 'idea':
      return { at: lerp(0.0, 0.3, ease(p)), h: 1, open: 0, holding: true, alpha: ease(p * 1.6) };
    case 'lift':
      return { at: lerp(0.3, 0.92, ease(p)), h: lerp(1, 0.55, ease(p)), open: 0, holding: true, alpha: 1 };
    case 'down':
      return { at: lerp(0.92, 1, ease(p)), h: lerp(0.55, 0, ease(p)), open: 0, holding: true, alpha: 1 };
    case 'hold':
      return { at: 1, h: 0, open: ease(p * 1.4), holding: false, alpha: 1 };
    default: // return
      return { at: lerp(1, 0.05, ease(p)), h: lerp(0, 1, ease(p)), open: lerp(1, 0.4, ease(p)), holding: false, alpha: 1 - ease((p - 0.35) / 0.65) };
  }
}

function capsule(ctx, x1, y1, x2, y2, w, fill) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = w + Math.max(1.5, w * 0.16);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = fill;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/**
 * Vẽ bàn tay. Gốc toạ độ = điểm KẸP (giữa 2 đầu ngón); tay chỉ về phía -y, cổ tay ở +y. u = cỡ 1 ô.
 * open: 0 = kẹp chặt .. 1 = nhả rộng.
 */
function drawHandShape(ctx, u, u0, mark, open, holding, drawMark) {
  const gap = lerp(0.3, 0.8, open) * u0; // nửa khoảng cách 2 đầu ngón (u0 = cỡ 1 ô, để khớp cỡ quân cờ trên bàn)
  const sleeve = SLEEVE[mark] || SLEEVE.X;
  // cẳng tay + tay áo
  ctx.save();
  ctx.lineCap = 'round';
  capsule(ctx, 0.02 * u, 1.55 * u, 0.04 * u, 3.6 * u, 0.95 * u, sleeve);
  capsule(ctx, 0.02 * u, 1.45 * u, 0.03 * u, 1.62 * u, 0.98 * u, '#ffffff'); // cổ tay áo trắng
  ctx.restore();
  // 3 ngón cuộn lại (sau lưng ngón trỏ)
  capsule(ctx, -0.5 * u, 1.05 * u, -0.5 * u, 0.62 * u, 0.3 * u, SKIN_SHADE);
  capsule(ctx, -0.3 * u, 1.1 * u, -0.34 * u, 0.58 * u, 0.3 * u, SKIN_SHADE);
  capsule(ctx, -0.12 * u, 1.12 * u, -0.18 * u, 0.62 * u, 0.3 * u, SKIN_SHADE);
  // lòng bàn tay
  ctx.fillStyle = SKIN;
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, 0.07 * u);
  ctx.beginPath();
  ctx.ellipse(0, 1.1 * u, 0.62 * u, 0.7 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // quân cờ đang kẹp giữa 2 đầu ngón
  // ngón trỏ (bên trái) và ngón cái (bên phải): đầu ngón chạm 2 mép quân cờ khi kẹp
  capsule(ctx, -0.26 * u, 0.95 * u, -gap, 0.03 * u, 0.3 * u, SKIN);
  capsule(ctx, 0.42 * u, 1.25 * u, gap, 0.14 * u, 0.34 * u, SKIN);
  // quân cờ nằm giữa 2 đầu ngón (vẽ sau cùng để thấy rõ quân đang được kẹp)
  if (holding && drawMark) drawMark(ctx, mark, 0, 0.06 * u, u0 * 0.36);
  // móng tay
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(-gap, 0.0 * u, 0.07 * u, 0.045 * u, 0, 0, Math.PI * 2);
  ctx.ellipse(gap, 0.12 * u, 0.08 * u, 0.05 * u, 0, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Vẽ lên bàn cờ. hand = { m, x, y, phase, t } (do director.js tính từ cử động đặt cờ). L = layout, cellCenter(L,x,y) -> { cx, cy }.
 */
export function drawHand(ctx, L, hand, px, cellCenter, drawMark) {
  if (!hand) return;
  const pose = handPose(hand.phase, hand.t);
  if (pose.alpha <= 0.01) return;
  const T = cellCenter(L, hand.x, hand.y);
  // điểm vào: quân X từ góc dưới trái, quân O từ góc trên phải (đối diện nhau như 2 người ngồi 2 phía)
  const E = hand.m === 'X' ? { cx: -0.12 * px, cy: 1.08 * px } : { cx: 1.12 * px, cy: -0.08 * px };
  const x = lerp(E.cx, T.cx, pose.at);
  const y = lerp(E.cy, T.cy, pose.at);
  const ang = Math.atan2(T.cx - E.cx, -(T.cy - E.cy));
  const u0 = L.cell;
  const u = u0 * HAND_K; // bàn tay to hơn 1 ô để nhìn rõ các ngón
  const sc = 1 + pose.h * 0.3; // tay giơ cao thì to hơn (gần ống kính)
  ctx.save();
  ctx.globalAlpha = pose.alpha;
  // bóng đổ xuống bàn cờ
  ctx.fillStyle = `rgba(0,0,0,${0.28 - pose.h * 0.12})`;
  ctx.beginPath();
  ctx.ellipse(x + pose.h * u * 0.35, y + pose.h * u * 0.45 + u * 0.9, u * 0.7 * sc, u * 1.0 * sc, ang, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y - pose.h * u * 0.4);
  ctx.rotate(ang);
  ctx.scale(sc, sc);
  drawHandShape(ctx, u, u0, hand.m, pose.open, pose.holding, drawMark);
  ctx.restore();
}
