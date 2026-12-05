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

const HAND_K = 1.05; // bàn tay to gấp bấy nhiêu lần 1 ô cờ (nhỏ, vừa với quân cờ)
const SLEEVE = { X: '#d8d2c2', O: '#2b2b38' }; // tay áo theo màu quân: trắng ngà / đen
const CUFF = { X: '#9c8f72', O: '#5a5a74' }; // viền cổ tay áo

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

// màu da: sáng / tối / viền mềm (không viền đen kiểu hoạt hình)
const SKIN_HI = '#ffe6d6';
const SKIN_LO = '#e8a98c';
const LINE = 'rgba(150,90,65,0.75)';

/** Ngón tay / cẳng tay: đường gấp khúc qua các khớp, bề rộng thu nhỏ dần từ w0 xuống w1, có viền mềm. */
function limb(ctx, pts, w0, w1, fill, outline = LINE) {
  const n = pts.length - 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const pass of [0, 1]) {
    for (let i = 0; i < n; i++) {
      const w = lerp(w0, w1, (i + 0.5) / n);
      ctx.strokeStyle = pass ? fill : outline;
      ctx.lineWidth = pass ? w : w + Math.max(1, w * 0.14);
      ctx.beginPath();
      ctx.moveTo(pts[i][0], pts[i][1]);
      ctx.lineTo(pts[i + 1][0], pts[i + 1][1]);
      ctx.stroke();
    }
  }
}

/** Móng tay ở đầu ngón: hình bầu dục xoay theo hướng ngón. */
function nail(ctx, a, b, w) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const x = lerp(a[0], b[0], 0.78);
  const y = lerp(a[1], b[1], 0.78);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.fillStyle = 'rgba(255,236,232,0.95)';
  ctx.strokeStyle = 'rgba(190,120,100,0.6)';
  ctx.lineWidth = Math.max(0.6, w * 0.06);
  ctx.beginPath();
  ctx.ellipse(0, 0, w * 0.42, w * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Nếp gấp ở khớp ngón. */
function crease(ctx, p, ang, w) {
  ctx.save();
  ctx.translate(p[0], p[1]);
  ctx.rotate(ang);
  ctx.strokeStyle = 'rgba(170,100,75,0.5)';
  ctx.lineWidth = Math.max(0.6, w * 0.07);
  ctx.beginPath();
  ctx.arc(0, -w * 0.15, w * 0.3, Math.PI * 0.2, Math.PI * 0.8);
  ctx.stroke();
  ctx.restore();
}

/**
 * Vẽ bàn tay người (nhìn từ trên xuống, mu bàn tay). Gốc toạ độ = điểm KẸP giữa đầu ngón cái và ngón trỏ;
 * tay chỉ về phía -y, cổ tay ở +y. u = cỡ bàn tay, u0 = cỡ 1 ô. open: 0 = kẹp chặt .. 1 = nhả rộng.
 */
function drawHandShape(ctx, u, u0, mark, open, holding, drawHeld) {
  const gap = lerp(0.27, 0.62, open) * u0;
  const sleeve = SLEEVE[mark] || SLEEVE.X;
  const skin = ctx.createLinearGradient(-0.5 * u, 0, 0.5 * u, 0);
  skin.addColorStop(0, SKIN_LO);
  skin.addColorStop(0.45, SKIN_HI);
  skin.addColorStop(1, SKIN_LO);

  // cẳng tay + tay áo (ống vải thẳng) + viền cổ tay áo
  limb(ctx, [[0.02 * u, 1.3 * u], [0.03 * u, 2.0 * u]], 0.46 * u, 0.52 * u, skin);
  const band = (y0, y1, w0, w1, fill, line) => {
    ctx.fillStyle = fill;
    ctx.strokeStyle = line;
    ctx.lineWidth = Math.max(1, 0.03 * u);
    ctx.beginPath();
    ctx.moveTo(-w0 * u, y0 * u);
    ctx.lineTo(w0 * u, y0 * u);
    ctx.lineTo(w1 * u, y1 * u);
    ctx.lineTo(-w1 * u, y1 * u);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  band(1.82, 3.6, 0.36, 0.42, sleeve, 'rgba(0,0,0,0.4)');
  band(1.76, 1.92, 0.37, 0.38, CUFF[mark] || CUFF.X, 'rgba(0,0,0,0.4)');

  // 3 ngón co lại (giữa, áp út, út): chỉ thấy đốt đầu gập xuống dưới lòng bàn tay
  const curled = [[-0.06, 0.6, 0.17], [-0.24, 0.66, 0.16], [-0.4, 0.76, 0.13]];
  for (const [x, y, w] of curled) {
    limb(ctx, [[x * u, (y + 0.12) * u], [(x - 0.03) * u, (y - 0.12) * u], [(x - 0.02) * u, (y - 0.2) * u]], w * u, w * 0.9 * u, skin);
    crease(ctx, [(x - 0.03) * u, (y - 0.06) * u], 0, w * u);
  }

  // mu bàn tay
  ctx.save();
  ctx.fillStyle = skin;
  ctx.strokeStyle = LINE;
  ctx.lineWidth = Math.max(1, 0.03 * u);
  ctx.beginPath();
  ctx.moveTo(-0.26 * u, 1.38 * u);
  ctx.bezierCurveTo(-0.46 * u, 1.15 * u, -0.52 * u, 0.85 * u, -0.46 * u, 0.72 * u);
  ctx.bezierCurveTo(-0.36 * u, 0.58 * u, -0.1 * u, 0.5 * u, 0.08 * u, 0.52 * u);
  ctx.bezierCurveTo(0.26 * u, 0.56 * u, 0.36 * u, 0.78 * u, 0.32 * u, 1.0 * u);
  ctx.bezierCurveTo(0.3 * u, 1.18 * u, 0.28 * u, 1.3 * u, 0.26 * u, 1.38 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // gân / bóng nhẹ trên mu bàn tay
  ctx.strokeStyle = 'rgba(200,130,105,0.35)';
  ctx.lineWidth = Math.max(0.6, 0.02 * u);
  for (const x of [-0.24, -0.08, 0.06]) {
    ctx.beginPath();
    ctx.moveTo(x * u * 0.6, 1.25 * u);
    ctx.quadraticCurveTo(x * u, 0.95 * u, x * u * 1.15, 0.66 * u);
    ctx.stroke();
  }
  ctx.restore();

  // quân cờ đang kẹp (vẽ trước 2 ngón để ngón đè lên mép quân như đang cầm thật)
  if (holding && drawHeld) drawHeld(ctx, 0, -0.04 * u0, u0 * 0.86);

  // ngón trỏ: 3 đốt, đầu ngón chạm mép trái quân cờ
  const idx = [[0.02 * u, 0.56 * u], [-gap * 0.55 - 0.06 * u, 0.3 * u], [-gap - 0.02 * u, 0.12 * u], [-gap, 0.0]];
  limb(ctx, idx, 0.19 * u, 0.14 * u, skin);
  crease(ctx, idx[1], Math.atan2(idx[2][1] - idx[1][1], idx[2][0] - idx[1][0]) + Math.PI / 2, 0.17 * u);
  nail(ctx, idx[2], idx[3], 0.14 * u);
  // ngón cái: mọc từ bên cổ tay, đầu ngón chạm mép phải quân cờ
  const th = [[0.24 * u, 0.98 * u], [gap + 0.1 * u, 0.52 * u], [gap + 0.02 * u, 0.22 * u], [gap, 0.07 * u]];
  limb(ctx, th, 0.24 * u, 0.16 * u, skin);
  crease(ctx, th[2], Math.atan2(th[3][1] - th[2][1], th[3][0] - th[2][0]) + Math.PI / 2, 0.18 * u);
  nail(ctx, th[2], th[3], 0.16 * u);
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
  const sc = 1 + pose.h * 0.18; // tay giơ cao thì to hơn (gần ống kính)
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
  ctx.ellipse(x + pose.h * u * 0.35, y + pose.h * u * 0.45 + (hand.m === 'X' ? u * 0.9 : -u * 0.9), u * 0.55 * sc, u * 0.9 * sc, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y - pose.h * u * 0.4);
  ctx.rotate(ang);
  ctx.scale(sc, sc);
  drawHandShape(ctx, u, u0, hand.m, pose.open, pose.holding, held);
  ctx.restore();
}
