"""
GIỌNG MC VIENEU - máy đọc tiếng Việt chạy ngay trên máy (CPU), clone được giọng của bạn.
Dùng VieNeu-TTS v3 Turbo (github.com/pnnbao97/VieNeu-TTS, giấy phép Apache-2.0).

Game Cờ Vua LIVE gọi vào đây (chỉ máy này, cổng 7862):
  GET  /status                 -> {"ready": true/false, "error": "...", "voices": [...]}
  GET  /voices                 -> danh sách giọng (giọng mẫu + giọng đã clone)
  POST /tts   {"text", "voice"} -> file tiếng WAV (24 kHz)
  POST /clone?name=<tên>       (thân = file WAV ghi âm 3-15 giây) -> clone giọng, lưu lại cho lần sau
  POST /remove?name=<tên>      -> xoá giọng đã clone
Giọng đã clone lưu ở thư mục giong-cua-toi (file .wav), mỗi lần mở lại tự nạp.
"""

import io
import json
import os
import re
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("HF_HOME", os.path.join(ROOT, "mo-hinh"))  # mô hình đi kèm gói (tải sẵn)
VOICE_DIR = os.path.join(ROOT, "giong-cua-toi")
PORT = int(os.environ.get("GIONG_MC_PORT", "7862"))
OUT_SR = 24000

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

state = {"tts": None, "ready": False, "error": None, "loading_since": time.time()}
synth_lock = threading.Lock()


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def safe_name(name):
    name = re.sub(r"[\\/:*?\"<>|\r\n\t]+", " ", str(name or "")).strip()[:40]
    return name or "Giọng của tôi"


def load_model():
    try:
        os.makedirs(VOICE_DIR, exist_ok=True)
        log("Đang nạp mô hình VieNeu-TTS v3 Turbo (CPU)... lần đầu có thể mất 20-60 giây")
        from vieneu import Vieneu

        precision = os.environ.get("GIONG_MC_PRECISION", "fp32")
        try:
            tts = Vieneu(precision=precision)
        except TypeError:
            tts = Vieneu()
        state["tts"] = tts
        # nạp lại các giọng đã clone
        for f in sorted(os.listdir(VOICE_DIR)):
            if f.lower().endswith(".wav"):
                name = os.path.splitext(f)[0]
                try:
                    tts.add_voice(name, os.path.join(VOICE_DIR, f))
                    log("Đã nạp giọng clone:", name)
                except Exception as e:
                    log("Không nạp được giọng", name, ":", e)
        state["ready"] = True
        log(f"SẴN SÀNG. Game Cờ Vua sẽ tự dùng giọng qua cổng {PORT}. Đừng tắt cửa sổ này khi đang LIVE.")
    except Exception as e:
        state["error"] = str(e)
        log("LỖI khi nạp mô hình:", e)
        traceback.print_exc()


def voice_list():
    tts = state["tts"]
    if not tts:
        return []
    out = []
    try:
        for label, vid in tts.list_preset_voices():
            out.append({"id": vid, "name": label})
    except Exception:
        pass
    cloned = [os.path.splitext(f)[0] for f in os.listdir(VOICE_DIR) if f.lower().endswith(".wav")] if os.path.isdir(VOICE_DIR) else []
    for n in cloned:
        if not any(v["id"] == n for v in out):
            out.insert(0, {"id": n, "name": n, "cloned": True})
        else:
            for v in out:
                if v["id"] == n:
                    v["cloned"] = True
    return out


LAUGH = re.compile(r"\b(?:(?:ha|há|hà){2,}|(?:hi|hì){2,}|(?:he|hê){2,}|k{3,}|khà khà)\b", re.IGNORECASE)


def prepare_text(t):
    t = re.sub(r"\s+", " ", str(t or "")).strip()[:300]
    t = LAUGH.sub("[cười]", t)  # VieNeu hiểu thẻ [cười]
    t = re.sub(r"[~^*_#`]+", " ", t)
    return t


def to_wav_bytes(audio, sr):
    import numpy as np
    import soundfile as sf

    a = np.asarray(audio, dtype=np.float32).reshape(-1)
    if sr != OUT_SR:
        try:
            import soxr

            a = soxr.resample(a, sr, OUT_SR)
            sr = OUT_SR
        except Exception:
            pass
    buf = io.BytesIO()
    sf.write(buf, np.clip(a, -1, 1), sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def synth(text, voice):
    tts = state["tts"]
    text = prepare_text(text)
    if not text:
        raise ValueError("Câu trống")
    with synth_lock:
        t0 = time.time()
        kw = {"voice": voice} if voice else {}
        try:
            audio = tts.infer(text, **kw)
        except Exception:
            if not voice:
                raise
            log(f"Không có giọng '{voice}', dùng giọng mặc định")
            audio = tts.infer(text)
        sr = getattr(tts, "sample_rate", 48000)
        dur = len(audio) / sr
        log(f"Đọc {dur:.1f}s tiếng trong {time.time() - t0:.1f}s: {text[:60]}")
        return to_wav_bytes(audio, sr)


def clone(name, wav_bytes):
    import numpy as np
    import soundfile as sf

    name = safe_name(name)
    data, sr = sf.read(io.BytesIO(wav_bytes), dtype="float32", always_2d=True)
    a = data.mean(axis=1)
    dur = len(a) / sr
    if dur < 2.5:
        raise ValueError(f"Đoạn ghi âm quá ngắn ({dur:.1f} giây) - cần ít nhất 3 giây")
    if float(np.abs(a).max() or 0) < 0.01:
        raise ValueError("Đoạn ghi âm gần như im lặng - kiểm tra micro")
    os.makedirs(VOICE_DIR, exist_ok=True)
    path = os.path.join(VOICE_DIR, name + ".wav")
    sf.write(path, a, sr, subtype="PCM_16")
    with synth_lock:
        try:
            state["tts"].remove_voice(name)
        except Exception:
            pass
        state["tts"].add_voice(name, path)
    log(f"Đã clone giọng '{name}' từ {dur:.1f} giây ghi âm")
    return name


class Handler(BaseHTTPRequestHandler):
    server_version = "GiongMC/1"

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 20 * 1024 * 1024:
            raise ValueError("File quá lớn")
        return self.rfile.read(n) if n else b""

    def local_only(self):
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            self.send(403, {"ok": False, "error": "Chỉ nhận yêu cầu từ chính máy này"})
            return False
        return True

    def do_GET(self):
        if not self.local_only():
            return
        p = urlparse(self.path).path
        if p == "/status":
            return self.send(200, {"ok": True, "ready": state["ready"], "error": state["error"], "voices": voice_list() if state["ready"] else []})
        if p == "/voices":
            return self.send(200, voice_list())
        self.send(404, {"ok": False})

    def do_POST(self):
        if not self.local_only():
            return
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if not state["ready"]:
                return self.send(503, {"ok": False, "error": state["error"] or "Đang nạp mô hình, chờ chút"})
            if u.path == "/tts":
                j = json.loads(self.body() or b"{}")
                wav = synth(j.get("text", ""), j.get("voice") or None)
                return self.send(200, wav, "audio/wav")
            if u.path == "/clone":
                name = clone((q.get("name") or ["Giọng của tôi"])[0], self.body())
                return self.send(200, {"ok": True, "name": name, "voices": voice_list()})
            if u.path == "/remove":
                name = safe_name((q.get("name") or [""])[0])
                path = os.path.join(VOICE_DIR, name + ".wav")
                if os.path.exists(path):
                    os.remove(path)
                with synth_lock:
                    try:
                        state["tts"].remove_voice(name)
                    except Exception:
                        pass
                return self.send(200, {"ok": True, "voices": voice_list()})
            self.send(404, {"ok": False})
        except Exception as e:
            log("Lỗi:", e)
            self.send(500, {"ok": False, "error": str(e)})


class OneServer(ThreadingHTTPServer):
    # Windows: không cho 2 chương trình cùng chiếm cổng (bản cũ bị lỗi vẫn giữ cổng thì game gọi nhầm bản lỗi)
    allow_reuse_address = os.name != "nt"


def main():
    try:
        srv = OneServer(("127.0.0.1", PORT), Handler)
    except OSError:
        log(f"Cổng {PORT} đang có chương trình Giọng MC khác chạy rồi. Nếu game vẫn báo lỗi giọng:")
        log("mở Task Manager (Ctrl+Shift+Esc) > Chi tiết (Details) > chọn python.exe > End task, rồi mở lại file này.")
        time.sleep(30)
        return
    threading.Thread(target=load_model, daemon=True).start()
    log(f"Giọng MC VieNeu đang mở ở cổng {PORT} (chỉ máy này).")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
