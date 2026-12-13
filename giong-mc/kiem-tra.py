"""Kiểm tra gói Giọng MC (chạy lúc đóng gói trên máy Windows của GitHub): tải mô hình, đọc thử, clone thử."""
import json, os, sys, threading, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server

for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception: pass

threading.Thread(target=server.main, daemon=True).start()
base = f"http://127.0.0.1:{server.PORT}"
t0 = time.time()
while time.time() - t0 < 1500:
    try:
        st = json.load(urllib.request.urlopen(base + "/status", timeout=5))
        if st.get("ready"): break
        if st.get("error"): raise SystemExit("LỖI nạp mô hình: " + st["error"])
    except SystemExit: raise
    except Exception: pass
    time.sleep(3)
else:
    raise SystemExit("Quá lâu chưa nạp xong mô hình")
voices = st["voices"]
print("Số giọng mẫu:", len(voices), [v["name"] for v in voices][:8])
assert len(voices) >= 5

def post(path, data, ctype):
    req = urllib.request.Request(base + path, data=data, headers={"Content-Type": ctype}, method="POST")
    return urllib.request.urlopen(req, timeout=600).read()

t = time.time()
wav = post("/tts", json.dumps({"text": "Xin chào cả nhà, mình là MC của kênh cờ vua. Hôm nay mình cùng nhau đánh cờ thật vui nha, haha!", "voice": voices[0]["id"]}).encode(), "application/json")
dt = time.time() - t
import soundfile as sf, io
a, sr = sf.read(io.BytesIO(wav))
print(f"Đọc thử: {len(a)/sr:.1f}s tiếng, mất {dt:.1f}s, {sr} Hz")
assert len(a) / sr > 2.5
r = json.loads(post("/clone?name=" + urllib.request.quote("Thu nghiem"), wav, "audio/wav"))
print("Clone:", r.get("ok"), r.get("name"))
assert r.get("ok")
t = time.time()
wav2 = post("/tts", json.dumps({"text": "Đây là giọng vừa được clone thử.", "voice": "Thu nghiem"}).encode(), "application/json")
b, sr2 = sf.read(io.BytesIO(wav2))
print(f"Đọc bằng giọng clone: {len(b)/sr2:.1f}s tiếng, mất {time.time()-t:.1f}s")
assert len(b) / sr2 > 1
post("/remove?name=" + urllib.request.quote("Thu nghiem"), b"", "application/octet-stream")
print("KIEM TRA GIONG MC: OK")
os._exit(0)
