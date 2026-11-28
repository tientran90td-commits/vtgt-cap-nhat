/**
 * DÀN NHÂN VẬT: 9 nhân vật 3D, mỗi ván bốc ngẫu nhiên 2 người khác nhau (không trùng ván trước).
 * Tất cả là model CC0 (VRoid Studio bản beta), xem models/DOC-LAI.txt.
 * Module này chỉ BỐC và NẠP model; việc gắn vào nhân vật nằm ở rig.js (attachModel / detachModel).
 *  - ?cast=0        : tắt xoay vòng, dùng cố định models/nam.glb + models/nu.glb
 *  - ?nam= / ?nu=   : ép 1 file model cho bên X / O (ví dụ ?nam=models/cast/vivi.glb)
 */
export const ROSTER = [
  { id: 'sakurada', file: 'models/nam.glb', name: 'Sakurada' },
  { id: 'vita', file: 'models/nu.glb', name: 'Vita' },
  { id: 'sendagaya-shibu', file: 'models/cast/sendagaya-shibu.glb', name: 'Shibu' },
  { id: 'darkness-shibu', file: 'models/cast/darkness-shibu.glb', name: 'Shibu bóng đêm' },
  { id: 'sendagaya-shino', file: 'models/cast/sendagaya-shino.glb', name: 'Shino' },
  { id: 'victoria-rubin', file: 'models/cast/victoria-rubin.glb', name: 'Rubin' },
  { id: 'vivi', file: 'models/cast/vivi.glb', name: 'Vivi' },
  { id: 'hair-nu', file: 'models/cast/hair-nu.glb', name: 'Hana' },
  { id: 'hair-nam', file: 'models/cast/hair-nam.glb', name: 'Ren' },
];

/** Bốc 2 file khác nhau, tránh 2 người ván trước. `rnd` để test (mặc định Math.random). */
export function pickCast(prev, rnd = Math.random) {
  const avoid = new Set(prev || []);
  let pool = ROSTER.filter((r) => !avoid.has(r.file));
  if (pool.length < 2) pool = ROSTER.slice();
  const a = pool.splice(Math.floor(rnd() * pool.length), 1)[0];
  const b = pool[Math.floor(rnd() * pool.length)];
  return rnd() < 0.5 ? { X: a.file, O: b.file } : { X: b.file, O: a.file };
}

let loaderP = null;
/** Nạp 1 file .glb (mỗi lần 1 bản mới để gắn riêng cho từng nhân vật). */
export async function loadGlb(file) {
  const head = await fetch(file, { method: 'HEAD' });
  if (!head.ok) throw new Error('không có file ' + file);
  if (!loaderP) loaderP = import('./vendor/GLTFLoader.js').then((m) => new m.GLTFLoader());
  const loader = await loaderP;
  const gltf = await loader.loadAsync(file);
  return gltf.scene;
}
