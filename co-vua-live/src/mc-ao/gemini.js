'use strict';
/*
 * NÃO CỦA MC ẢO: gọi Google Gemini (khóa API lấy miễn phí ở aistudio.google.com) qua cổng tương thích OpenAI.
 * Khóa lưu riêng ở data/mc-ao-khoa.txt, KHÔNG bao giờ gửi ra màn hình / bảng điều khiển.
 */
const fs = require('fs');

const URL_API = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

class Gemini {
  constructor(keyFile, log) {
    this.keyFile = keyFile;
    this.log = log || (() => {});
    this.key = '';
    this.lastError = null;
    this.calls = 0;
    this.blockedUntil = 0; // hết lượt miễn phí: nghỉ 1 lúc
    try {
      this.key = fs.readFileSync(keyFile, 'utf8').trim();
    } catch (e) {
      /* chưa có khóa */
    }
  }

  hasKey() {
    return this.key.length >= 20;
  }

  setKey(k) {
    k = String(k || '').trim();
    if (k && !/^[\w.\-]{20,200}$/.test(k)) throw new Error('Khóa không đúng dạng (khóa Gemini là 1 chuỗi chữ số liền, không dấu cách)');
    this.key = k;
    this.lastError = null;
    this.blockedUntil = 0;
    try {
      if (k) fs.writeFileSync(this.keyFile, k, { mode: 0o600 });
      else fs.unlinkSync(this.keyFile);
    } catch (e) {
      /* bỏ qua */
    }
  }

  ready() {
    return this.hasKey() && Date.now() >= this.blockedUntil;
  }

  /** messages: [{role:'system'|'user'|'assistant', content}] -> chuỗi trả lời */
  async chat(messages, { model = 'gemini-3.8-flash', maxTokens = 220, temperature = 0.9, timeoutMs = 15000 } = {}) {
    if (!this.hasKey()) throw new Error('Chưa có khóa Gemini');
    if (Date.now() < this.blockedUntil) throw new Error(this.lastError || 'Đang tạm nghỉ');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    this.calls++;
    try {
      const res = await fetch(URL_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.key },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature }),
        signal: ac.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        let msg = `Gemini báo lỗi ${res.status}`;
        if (res.status === 400 && /model/i.test(text)) msg = `Tên model "${model}" không dùng được - đổi ở bảng điều khiển`;
        else if (res.status === 401 || res.status === 403) msg = 'Khóa Gemini sai hoặc chưa bật - kiểm tra lại khóa';
        else if (res.status === 429) {
          msg = 'Hết lượt Gemini miễn phí tạm thời - MC ảo nghỉ trò chuyện 1 phút';
          this.blockedUntil = Date.now() + 60000;
        }
        this.lastError = msg;
        throw new Error(msg);
      }
      const j = JSON.parse(text);
      const out = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      this.lastError = null;
      return String(out || '').trim();
    } catch (e) {
      if (e.name === 'AbortError') this.lastError = 'Gemini trả lời quá chậm';
      else if (!this.lastError) this.lastError = (e && e.message) || String(e);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  status() {
    return { hasKey: this.hasKey(), error: this.lastError, calls: this.calls, resting: Date.now() < this.blockedUntil };
  }
}

module.exports = { Gemini };
