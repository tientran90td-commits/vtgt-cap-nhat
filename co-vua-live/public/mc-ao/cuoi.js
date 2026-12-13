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

/** Chọn 1 tiếng cười (đường dẫn), tránh lặp lại tiếng vừa phát. */
export function makePicker() {
  let last = '';
  return (urls) => {
    if (!urls || !urls.length) return null;
    let f = urls[Math.floor(Math.random() * urls.length)];
    if (urls.length > 1 && f === last) f = urls[(urls.indexOf(f) + 1) % urls.length];
    last = f;
    return f;
  };
}
