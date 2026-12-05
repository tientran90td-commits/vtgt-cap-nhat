/*
 * BÀN TAY TRÊN BÀN CỜ 2D (CỜ VUA): khi nhân vật đi quân, một bàn tay hoạt hình thò vào bàn cờ chính,
 * 2 ngón (cái + trỏ) KẸP quân ở ô đi, nhấc lên mang sang ô đến, đặt xuống, nhả ngón, rồi rút tay về.
 * Bám đúng các giai đoạn đi quân của nhân vật 3D (character.js: idea -> lift -> down -> hold -> return).
 * Chép từ game Caro LIVE (hand2d.js) rồi sửa cho cờ vua. Chỉ VẼ, không đụng luật. Tắt/bật bằng setting "handOn".
 */

const DUR = { idea: 0.38, lift: 0.5, down: 0.26, hold: 0.22, return: 0.65 }; // khớp character.js
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, k) => a + (b - a) * k;

const HAND_K = 1.8; // bàn tay to gấp bấy nhiêu lần 1 ô cờ
const SLEEVE = { X: '#e8e2d0', O: '#2b2b38' }; // tay áo theo màu quân: trắng / đen
const SKIN = '#ffdcc6';
const SKIN_SHADE = '#f2b99c';
const INK = '#7a4a3c';

/**
 * Tư thế tay: pos 0 = ngoài bàn, 1 = ô đi, 2 = ô đến. h = độ nhấc cao, open = độ mở ngón, holding = đang kẹp quân.
 *  idea: thò tay tới ô đi, ngón mở ra   lift: kẹp quân, nhấc lên, mang sang ô đến   down: hạ xuống
 *  hold: nhả ngón                      return: rút tay về
 */
export function handPose(phase, t) {
  const p = clamp01(t / (DUR[phase] || 0.3));
  switch (phase) {
    case 'idea':
      return { pos: lerp(0.15, 1, ease(p)), h: lerp(0.8, 0.1, ease(p)), open: lerp(0.4, 0.9, ease(p)), holding: false, alpha: ease(p * 1.8) };
    case 'lift':
      return { pos: lerp(1, 1.92, ease((p - 0.15) / 0.85)), h: p < 0.15 ? 0.1 : lerp(0.1, 0.55, ease((p - 0.15) / 0.5)), open: p < 0.15 ? lerp(0.9, 0, p / 0.15) : 0, holding: p >= 0.08, alpha: 1 };
    case 'down':
      return { pos: lerp(1.92, 2, ease(p)), h: lerp(0.55, 0, ease(p)), open: 0, holding: true, alpha: 1 };
    case 'hold':
      return { pos: 2, h: 0, open: ease(p * 1.4), holding: false, alpha: 1 };
    default: // return
      return { pos: 2, back: ease(p), h: lerp(0, 1, ease(p)), open: lerp(1, 0.4, ease(p)), holding: false, alpha: 1 - ease((p - 0.35) / 0.65) };
  }
}

/** Ô đi đang bị tay nhấc quân lên (bàn cờ không vẽ quân ở ô đó nữa). */
export function handLifting(hand) {
  return !!hand && (hand.phase === 'down' || (hand.phase === 'lift' && hand.t >= 0.04));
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
function drawHandShape(ctx, u, u0, mark, open, holding, drawHeld) {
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
  if (holding && drawHeld) drawHeld(ctx, 0, -0.1 * u, u0 * 0.9);
  // móng tay
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(-gap, 0.0 * u, 0.07 * u, 0.045 * u, 0, 0, Math.PI * 2);
  ctx.ellipse(gap, 0.12 * u, 0.08 * u, 0.05 * u, 0, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Vẽ lên bàn cờ. hand = { m, from:{x,y}, to:{x,y}, p (loại quân), c (màu), phase, t }.
 * cellCenter(L,x,y) -> { cx, cy }. drawPiece(ctx, loại, màu, cx, cy, cỡ) vẽ quân đang kẹp.
 */
export function drawHand(ctx, L, hand, px, cellCenter, drawPiece) {
  if (!hand) return;
  const pose = handPose(hand.phase, hand.t);
  if (pose.alpha <= 0.01) return;
  const F = cellCenter(L, hand.from.x, hand.from.y);
  const T = cellCenter(L, hand.to.x, hand.to.y);
  // điểm vào: quân trắng từ cạnh dưới, quân đen từ cạnh trên (2 người ngồi 2 phía)
  const E = hand.m === 'X' ? { cx: F.cx * 0.6 + px * 0.2, cy: 1.12 * px } : { cx: F.cx * 0.6 + px * 0.2, cy: -0.12 * px };
  let x, y;
  if (pose.pos <= 1) { x = lerp(E.cx, F.cx, pose.pos); y = lerp(E.cy, F.cy, pose.pos); }
  else { x = lerp(F.cx, T.cx, pose.pos - 1); y = lerp(F.cy, T.cy, pose.pos - 1); }
  if (pose.back) { x = lerp(T.cx, E.cx, pose.back); y = lerp(T.cy, E.cy, pose.back); }
  const ang = hand.m === 'X' ? 0 : Math.PI; // trắng: tay từ dưới thò lên; đen: từ trên thò xuống
  const u0 = L.cell;
  const u = u0 * HAND_K;
  const sc = 1 + pose.h * 0.3; // tay giơ cao thì to hơn (gần ống kính)
  const held = (g, cx, cy, s) => {
    g.save();
    g.rotate(-ang); // quân cờ luôn đứng thẳng dù tay quay ngược
    drawPiece(g, hand.p, hand.c, cx, cy, s);
    g.restore();
  };
  ctx.save();
  ctx.globalAlpha = pose.alpha;
  ctx.fillStyle = `rgba(0,0,0,${0.28 - pose.h * 0.12})`;
  ctx.beginPath();
  ctx.ellipse(x + pose.h * u * 0.35, y + pose.h * u * 0.45 + (hand.m === 'X' ? u * 0.9 : -u * 0.9), u * 0.7 * sc, u * 1.0 * sc, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y - pose.h * u * 0.4);
  ctx.rotate(ang);
  ctx.scale(sc, sc);
  drawHandShape(ctx, u, u0, hand.m, pose.open, pose.holding, held);
  ctx.restore();
}
