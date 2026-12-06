/*
 * VẼ QUÂN CỜ VUA 2D bằng đường vẽ (không phụ thuộc font chữ nên máy nào cũng giống nhau).
 * drawPiece(ctx, loại, màu, tâm x, tâm y, cỡ): cỡ = chiều cao quân (px).
 *
 * Kiểu Staunton: mỗi quân là hình "xoay tròn" (mặt cắt đối xứng) tô bằng dải sáng-tối theo chiều ngang nên trông
 * như khối trụ có đèn chiếu từ trái trên; thêm vòng cổ quân, bóng đổ dưới chân, viền sáng mảnh.
 * Đơn vị trong file này: tâm quân = (0, 0), chân quân ở y = +0.42, đỉnh quân y = -0.33 (tốt) ... -0.5 (vua).
 */
import { drawPieceImage } from './pieceset.js';

const TAU = Math.PI * 2;

/** Vẽ đường cong mượt đi qua các điểm (kiểu "trung điểm"); điểm đặt 2 lần liên tiếp = góc nhọn. Khép kín. */
function smoothClosed(ctx, pts) {
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.beginPath();
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  ctx.closePath();
}

/** Hình xoay: nhận mặt cắt bên phải từ chân lên đỉnh [[bán kính, y], ...], tự lấy đối xứng bên trái. */
function lathe(ctx, prof) {
  const right = prof.map(([r, y]) => [r, y]);
  const left = prof.map(([r, y]) => [-r, y]).reverse();
  smoothClosed(ctx, right.concat(left));
}

function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

// đế chung của mọi quân (đĩa đế + gờ tròn), nối thẳng lên thân quân
const FOOT = [[0.3, 0.42], [0.335, 0.42], [0.345, 0.405], [0.34, 0.375], [0.3, 0.355], [0.3, 0.335], [0.25, 0.32]];

// mặt cắt từng quân (từ trên đế lên đỉnh); điểm đôi = góc nhọn
const PROFILE = {
  p: [[0.17, 0.29], [0.11, 0.16], [0.09, 0.02], [0.17, -0.03], [0.17, -0.03], [0.17, -0.07], [0.09, -0.095], [0.085, -0.12], [0.145, -0.165], [0.16, -0.225], [0.12, -0.285], [0.05, -0.32], [0.0, -0.33]],
  r: [[0.2, 0.28], [0.15, 0.1], [0.14, -0.12], [0.145, -0.15], [0.225, -0.17], [0.225, -0.17], [0.225, -0.2], [0.2, -0.2], [0.0, -0.2]],
  b: [[0.19, 0.29], [0.12, 0.13], [0.08, -0.02], [0.165, -0.06], [0.165, -0.06], [0.165, -0.095], [0.08, -0.115], [0.075, -0.14], [0.16, -0.2], [0.17, -0.28], [0.12, -0.38], [0.05, -0.44], [0.0, -0.445]],
  q: [[0.21, 0.29], [0.14, 0.12], [0.11, -0.04], [0.2, -0.12], [0.235, -0.19], [0.235, -0.19], [0.235, -0.22], [0.17, -0.23], [0.0, -0.23]],
  k: [[0.21, 0.29], [0.14, 0.12], [0.11, -0.04], [0.2, -0.12], [0.235, -0.19], [0.235, -0.19], [0.235, -0.22], [0.2, -0.24], [0.2, -0.3], [0.15, -0.37], [0.06, -0.4], [0.0, -0.405]],
};

// vòng ngang trên thân quân (đường cong tạo cảm giác khối tròn): [y, bán kính]
const RINGS = {
  p: [[0.0, 0.1], [-0.05, 0.16], [-0.1, 0.09]],
  r: [[-0.15, 0.15], [-0.185, 0.215]],
  b: [[-0.04, 0.09], [-0.08, 0.16], [-0.125, 0.08]],
  q: [[-0.04, 0.11], [-0.14, 0.2], [-0.215, 0.23]],
  k: [[-0.04, 0.11], [-0.14, 0.2], [-0.215, 0.23]],
};

// ngựa nhìn sang TRÁI (quân đen tự lật ngược): đầu + cổ + bờm
const KNIGHT = [
  [-0.255, 0.31], [-0.235, 0.17], [-0.16, 0.08], [-0.16, 0.08], [-0.27, 0.075], [-0.345, 0.03], [-0.355, -0.04], [-0.33, -0.1],
  [-0.24, -0.17], [-0.19, -0.25], [-0.17, -0.37], [-0.17, -0.37], [-0.1, -0.33], [-0.085, -0.43], [-0.085, -0.43], [-0.02, -0.36],
  [0.07, -0.34], [0.16, -0.27], [0.22, -0.13], [0.245, 0.06], [0.25, 0.31],
];

function foot(ctx) {
  lathe(ctx, FOOT.concat([[0.0, 0.32]]));
}

/** Vẽ quân: dùng bộ quân ảnh (pieceset.js); ảnh chưa tải xong thì tạm vẽ kiểu cũ bên dưới. */
export function drawPiece(ctx, t, color, cx, cy, s, opts = {}) {
  if (drawPieceImage(ctx, t, color, cx, cy, s, opts)) return;
  drawPieceVector(ctx, t, color, cx, cy, s, opts);
}

function drawPieceVector(ctx, t, color, cx, cy, s, opts = {}) {
  const white = color === 'w';
  const type = PROFILE[t] || t === 'n' ? t : 'p';
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  if (!white && type === 'n') ctx.scale(-1, 1); // mã đen quay mặt ngược lại
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // bóng đổ dưới chân (elip mềm)
  if (opts.shadow !== false) {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.filter = 'blur(' + Math.max(0.5, s * 0.02) + 'px)';
    ctx.beginPath();
    ctx.ellipse(0.015, 0.425, 0.37, 0.075, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // dải sáng / tối chung cho cả quân (đèn chiếu từ trái trên)
  const g = ctx.createLinearGradient(-0.34, -0.12, 0.34, 0.12);
  if (white) {
    g.addColorStop(0, '#cfc2a2');
    g.addColorStop(0.2, '#fffdf4');
    g.addColorStop(0.42, '#f3eada');
    g.addColorStop(0.75, '#d3c6a8');
    g.addColorStop(1, '#a89a7b');
  } else {
    g.addColorStop(0, '#23232e');
    g.addColorStop(0.2, '#74748c');
    g.addColorStop(0.42, '#3a3a4a');
    g.addColorStop(0.75, '#16161f');
    g.addColorStop(1, '#07070c');
  }
  const outline = white ? '#3a2e1a' : '#020206';
  ctx.fillStyle = g;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 0.032;
  const fillStroke = () => {
    ctx.fill();
    ctx.stroke();
  };

  // 1) đế
  foot(ctx);
  fillStroke();

  // 2) thân quân
  if (type === 'n') {
    smoothClosed(ctx, KNIGHT);
    fillStroke();
  } else {
    lathe(ctx, PROFILE[type]);
    fillStroke();
  }

  // 3) phần phụ riêng từng quân
  if (type === 'r') {
    // đỉnh thành lũy có 3 răng
    poly(ctx, [[-0.235, -0.2], [-0.235, -0.385], [-0.145, -0.385], [-0.145, -0.325], [-0.06, -0.325], [-0.06, -0.385], [0.06, -0.385], [0.06, -0.325], [0.145, -0.325], [0.145, -0.385], [0.235, -0.385], [0.235, -0.2]]);
    fillStroke();
  } else if (type === 'b') {
    ctx.beginPath();
    ctx.arc(0, -0.468, 0.047, 0, TAU);
    fillStroke();
  } else if (type === 'q') {
    // vương miện 5 mũi, đỉnh mũi có hạt tròn
    poly(ctx, [[-0.235, -0.22], [-0.285, -0.4], [-0.16, -0.3], [-0.115, -0.45], [-0.045, -0.315], [0, -0.48], [0.045, -0.315], [0.115, -0.45], [0.16, -0.3], [0.285, -0.4], [0.235, -0.22]]);
    fillStroke();
    for (const [x, y] of [[-0.285, -0.415], [-0.115, -0.465], [0, -0.495], [0.115, -0.465], [0.285, -0.415]]) {
      ctx.beginPath();
      ctx.arc(x, y, 0.036, 0, TAU);
      fillStroke();
    }
  } else if (type === 'k') {
    // thánh giá trên đỉnh mũ vua
    poly(ctx, [[-0.04, -0.395], [-0.04, -0.44], [-0.1, -0.44], [-0.1, -0.5], [-0.04, -0.5], [-0.04, -0.55], [0.04, -0.55], [0.04, -0.5], [0.1, -0.5], [0.1, -0.44], [0.04, -0.44], [0.04, -0.395]]);
    fillStroke();
  }

  // 4) chi tiết: vòng tròn trên thân, mắt ngựa, rãnh mũ tượng...
  ctx.lineWidth = 0.02;
  ctx.strokeStyle = white ? 'rgba(70,52,24,0.55)' : 'rgba(205,210,255,0.4)';
  for (const [y, r] of RINGS[type] || []) {
    ctx.beginPath();
    ctx.ellipse(0, y, r, r * 0.2, 0, 0.08 * Math.PI, 0.92 * Math.PI);
    ctx.stroke();
  }
  if (type === 'b') {
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    ctx.moveTo(-0.02, -0.33);
    ctx.lineTo(0.1, -0.2);
    ctx.stroke();
  } else if (type === 'r') {
    ctx.beginPath();
    ctx.moveTo(-0.235, -0.325);
    ctx.lineTo(0.235, -0.325);
    ctx.stroke();
  } else if (type === 'n') {
    // mắt, lỗ mũi, đường hàm, bờm
    ctx.fillStyle = white ? '#2b2012' : '#e8ecff';
    ctx.beginPath();
    ctx.arc(-0.185, -0.15, 0.028, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-0.325, -0.045, 0.018, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 0.022;
    ctx.beginPath();
    ctx.moveTo(-0.12, 0.0);
    ctx.quadraticCurveTo(-0.2, -0.02, -0.26, 0.04);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-0.02, -0.3);
    ctx.quadraticCurveTo(0.12, -0.22, 0.16, 0.02);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0.03, -0.17);
    ctx.quadraticCurveTo(0.1, -0.1, 0.12, 0.08);
    ctx.stroke();
  }

  // 5) viền sáng mảnh phía trên-trái cho nổi khối
  ctx.save();
  ctx.globalAlpha = white ? 0.9 : 0.55;
  ctx.strokeStyle = white ? '#ffffff' : '#b9bcff';
  ctx.lineWidth = 0.018;
  ctx.beginPath();
  if (type === 'n') {
    ctx.moveTo(-0.33, -0.09);
    ctx.quadraticCurveTo(-0.23, -0.2, -0.17, -0.34);
  } else {
    const top = { p: -0.28, r: -0.36, b: -0.41, q: -0.44, k: -0.38 }[type];
    ctx.moveTo(-0.09, 0.2);
    ctx.quadraticCurveTo(-0.115, 0.0, -0.085, top);
  }
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}
