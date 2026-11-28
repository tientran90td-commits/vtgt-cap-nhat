/*
 * KIỂU NGỒI: ngồi ghế (chair), quỳ gối kiểu Nhật (seiza), ngồi xếp bằng (cross).
 * Mỗi kiểu có: độ hạ thân (drop), có sàn chiếu tatami nâng cao hay không (platform), hướng đùi / cẳng chân / bàn chân lúc ngồi.
 * Kiểu đổi mượt: SeatMotion giữ "trọng số" của từng kiểu (tổng = 1) và trộn lại, nên không bị giật khi đổi ván.
 * Muốn thêm kiểu ngồi: thêm 1 mục vào STYLES (hướng chân theo hệ trục nhân vật: x ngang, y lên, z ra phía trước).
 */
export const PLATFORM_H = 0.7; // chiều cao sàn chiếu nâng lên (đơn vị 3D)

export const STYLES = {
  chair: {
    label: 'Ngồi ghế',
    drop: 0,
    platform: 0,
    legs: (s, x) => ({ thigh: [x, -0.1, 1], shin: [x * 0.5, -1, 0.08], foot: [0, -0.25, 1] }),
  },
  seiza: {
    label: 'Quỳ kiểu Nhật',
    drop: -0.55,
    platform: 1,
    legs: (s, x) => ({ thigh: [x * 1.6, -0.38, 0.92], shin: [x * 0.5, -0.04, -1], foot: [0, 0.1, -1] }),
  },
  cross: {
    label: 'Ngồi xếp bằng',
    drop: -0.62,
    platform: 1,
    legs: (s) => ({ thigh: [s * 0.78, -0.22, 0.62], shin: [-s * 0.8, -0.1, 0.55], foot: [-s * 0.35, 0, 0.9] }),
  },
};
export const STYLE_NAMES = Object.keys(STYLES);

/** Chọn kiểu ngồi cho ván mới (khác kiểu vừa rồi). */
let lastStyle = 'chair';
export function pickStyle(forced) {
  if (forced && STYLES[forced]) return (lastStyle = forced);
  const bag = [['chair', 3], ['seiza', 4], ['cross', 2]].filter(([n]) => n !== lastStyle);
  let r = Math.random() * bag.reduce((a, [, w]) => a + w, 0);
  for (const [n, w] of bag) {
    r -= w;
    if (r <= 0) return (lastStyle = n);
  }
  return (lastStyle = bag[0][0]);
}

/** Chọn trang phục: kiểu ngồi Nhật thì chủ yếu kimono; ngồi ghế thì thường / áo dài / kimono. */
export function pickCostume(style) {
  const r = Math.random();
  if (style === 'chair') return r < 0.5 ? null : r < 0.8 ? 'aodai' : 'kimono';
  return r < 0.88 ? 'kimono' : r < 0.95 ? 'aodai' : null;
}

/** Trộn hướng chân theo trọng số w = { chair, seiza, cross }. side: +1 chân trái, -1 chân phải; x: độ lệch ngang. */
export function blendLegs(w, side, x) {
  const out = { thigh: [0, 0, 0], shin: [0, 0, 0], foot: [0, 0, 0] };
  for (const name of STYLE_NAMES) {
    const k = w[name] || 0;
    if (k < 0.001) continue;
    const l = STYLES[name].legs(side, x);
    for (const part of ['thigh', 'shin', 'foot']) for (let i = 0; i < 3; i++) out[part][i] += l[part][i] * k;
  }
  return out;
}
