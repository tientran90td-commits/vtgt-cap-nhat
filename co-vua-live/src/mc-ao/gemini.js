'use strict';
/*
 * NÃO CỦA MC ẢO: gọi Google Gemini (khóa API lấy miễn phí ở aistudio.google.com) qua cổng tương thích OpenAI.
 * Khóa lưu riêng ở data/mc-ao-khoa.txt, KHÔNG bao giờ gửi ra màn hình / bảng điều khiển.
 * Dùng khóa mua của bên bán lại ("chuẩn OpenAI"): điền "Địa chỉ API" của họ ở bảng điều khiển (vd https://ten-mien/v1).
 */
const fs = require('fs');

const URL_API = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

/** "https://abc.com/v1" | "https://abc.com/v1/chat/completions" | '' (Google) -> địa chỉ gọi */
function endpoint(base) {
  base = String(base || '').trim();
  if (!base) return URL_API;
  base = base.replace(/\/+$/, '');
  return /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
}

class Gemini {
  constructor(keyFile, log) {
    this.keyFile = keyFile;
    this.log = log || (() => {});
    this.key = '';
    this.lastError = null;
    this.calls = 0;
    this.blockedUntil = 0; // hết lượt miễn phí: nghỉ 1 lúc
    // Đếm token đã dùng (lấy từ trả lời của máy chủ). Lưu ở data/mc-ao-token.json để theo dõi khóa mua theo token.
    this.usageFile = keyFile.replace(/mc-ao-khoa\.txt$/, 'mc-ao-token.json');
    this.usage = { input: 0, output: 0, calls: 0, since: Date.now() };
    try {
      Object.assign(this.usage, JSON.parse(fs.readFileSync(this.usageFile, 'utf8')));
    } catch (e) {
      /* chưa có */
    }
    this.noEffort = false; // máy chủ không nhận tham số giảm suy nghĩ -> thôi gửi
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
  async chat(messages, opts = {}) {
    try {
      return await this.chatOnce(messages, opts);
    } catch (e) {
      // máy chủ không hiểu tham số "giảm suy nghĩ": bỏ tham số đó rồi hỏi lại 1 lần
      if (!this.noEffort && opts.lowThinking !== false && /reasoning|thinking|unknown|unrecognized|invalid/i.test(String(e.detail || ''))) {
        this.noEffort = true;
        this.lastError = null;
        return this.chatOnce(messages, opts);
      }
      throw e;
    }
  }

  async chatOnce(messages, { model = 'gemini-3.8-flash', maxTokens = 220, temperature = 0.9, timeoutMs = 15000, baseUrl = '', lowThinking = true } = {}) {
    if (!this.hasKey()) throw new Error('Chưa có khóa Gemini');
    if (Date.now() < this.blockedUntil) throw new Error(this.lastError || 'Đang tạm nghỉ');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    this.calls++;
    try {
      const res = await fetch(endpoint(baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.key },
        // reasoning_effort 'low': model "suy nghĩ" ít -> đỡ tốn token ẩn (tính như token trả lời), trả lời nhanh hơn
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature, ...(lowThinking && !this.noEffort ? { reasoning_effort: 'low' } : {}) }),
        signal: ac.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        let msg = `Gemini báo lỗi ${res.status}`;
        const resold = /^sk-/.test(this.key) && !String(baseUrl || '').trim();
        if (resold && res.status >= 400 && res.status < 500 && res.status !== 429) msg = 'Khóa "sk-..." là khóa MUA NGOÀI: mở mục "Tính cách MC ảo + model AI + địa chỉ API", điền Địa chỉ API của bên bán (vd https://.../v1) rồi bấm Lưu';
        else if (res.status === 400 && /api[_ ]?key/i.test(text)) msg = 'Khóa Gemini không hợp lệ - kiểm tra lại khóa';
        else if ((res.status === 400 || res.status === 404) && /model/i.test(text)) msg = `Tên model "${model}" không dùng được - đổi ở bảng điều khiển`;
        else if (res.status === 404) msg = 'Địa chỉ API không đúng (404) - kiểm tra ô "Địa chỉ API"';
        else if (res.status === 402) msg = 'Khóa đã hết tiền / hết token';
        else if (res.status === 401 || res.status === 403) msg = 'Khóa Gemini sai hoặc chưa bật - kiểm tra lại khóa';
        else if (res.status === 429) {
          msg = 'Hết lượt Gemini miễn phí tạm thời - MC ảo nghỉ trò chuyện 1 phút';
          this.blockedUntil = Date.now() + 60000;
        }
        this.lastError = msg;
        const err = new Error(msg);
        err.detail = res.status === 400 ? text.slice(0, 400) : '';
        throw err;
      }
      const j = JSON.parse(text);
      const u = j && j.usage;
      if (u) {
        this.usage.input += Number(u.prompt_tokens) || 0;
        this.usage.output += Number(u.completion_tokens) || Math.max(0, (Number(u.total_tokens) || 0) - (Number(u.prompt_tokens) || 0));
        this.usage.calls++;
        this.saveUsage();
      }
      const out = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      this.lastError = null;
      return String(out || '').trim();
    } catch (e) {
      if (e.name === 'AbortError') this.lastError = 'AI trả lời quá chậm';
      else if (e.cause && /ENOTFOUND|ECONNREFUSED|certificate/i.test(String(e.cause.code || e.cause.message))) this.lastError = 'Không nối được địa chỉ API (' + (e.cause.code || e.cause.message) + ')';
      else if (!this.lastError) this.lastError = (e && e.message) || String(e);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  saveUsage() {
    if (this.usageTimer) return;
    this.usageTimer = setTimeout(() => {
      this.usageTimer = null;
      try {
        fs.writeFileSync(this.usageFile, JSON.stringify(this.usage));
      } catch (e) {
        /* bỏ qua */
      }
    }, 3000);
  }

  resetUsage() {
    this.usage = { input: 0, output: 0, calls: 0, since: Date.now() };
    try {
      fs.writeFileSync(this.usageFile, JSON.stringify(this.usage));
    } catch (e) {
      /* bỏ qua */
    }
  }

  status() {
    return { hasKey: this.hasKey(), error: this.lastError, calls: this.calls, resting: Date.now() < this.blockedUntil, usage: this.usage };
  }
}

module.exports = { Gemini, endpoint };
