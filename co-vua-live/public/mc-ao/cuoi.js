/*
 * TIẾNG CƯỜI THẬT trên màn hình LIVE (module riêng; máy chủ: src/mc-ao/cuoi.js - cùng quy tắc nhận chữ cười).
 * Câu có "haha / hì hì / hehe / khà khà / kkk / 😂": giọng đọc đã bỏ chữ cười, ở đây phát 1 file tiếng cười thật
 * trước câu (chữ cười ở đầu câu) hoặc sau câu (chữ cười ở cuối).
 */
const SYL = 'h(?:[aàáảãạ]|[iìíỉĩị]|[eèéẻẽẹêềếểễệ])';
const LAUGH_SRC = `(?<!\\p{L})(?:${SYL}(?:[\\s-]*${SYL})+|kh[aà](?:[\\s-]*kh[aà])+|k{3,})(?!\\p{L})|[😂🤣😆😹]`;

export function hasLaugh(text) {
  return new RegExp(LAUGH_SRC, 'iu').test(String(text || ''));
}

/** Còn chữ để đọc sau khi bỏ chữ cười không. */
export function hasWords(text) {
  return /\p{L}/u.test(String(text || '').replace(new RegExp(LAUGH_SRC, 'giu'), ' '));
}

/** 'truoc' nếu chữ cười nằm ở nửa đầu câu, 'sau' nếu ở cuối. */
export function laughWhere(text) {
  const t = String(text || '');
  const m = new RegExp(LAUGH_SRC, 'iu').exec(t);
  if (!m) return null;
  return m.index <= t.length * 0.5 ? 'truoc' : 'sau';
}

/** Chọn 1 file tiếng cười, tránh lặp lại file vừa phát. */
export function makePicker() {
  let last = '';
  return (files) => {
    if (!files || !files.length) return null;
    let f = files[Math.floor(Math.random() * files.length)];
    if (files.length > 1 && f === last) f = files[(files.indexOf(f) + 1) % files.length];
    last = f;
    return '/mc-ao/cuoi/f/' + encodeURIComponent(f);
  };
}
