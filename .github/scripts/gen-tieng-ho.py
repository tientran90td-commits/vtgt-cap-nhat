"""Tiếng quân hò hét (VieNeu-TTS, giọng nam có sẵn): nhiều câu hô ngắn x nhiều giọng, để trộn thành tiếng cả đạo quân."""
import json, os, sys
import numpy as np, soundfile as sf
from vieneu import Vieneu
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
tts = Vieneu(); SR = getattr(tts, "sample_rate", 48000)
presets = [(l, v) for l, v in tts.list_preset_voices() if "Nam" in l]
print("GIONG:", [l for l, v in presets], flush=True)
CAU = ["Giết!", "Xông lên!", "Giết a!", "Tiến lên!", "Hây!", "Xung phong!", "Giết sạch bọn chúng!", "Phá thành!", "Vạn tuế!", "Hô!", "Chặn lại!", "Bắn!", "Thắng rồi!", "A a a a!"]
res = []
for gi, (label, vid) in enumerate(presets):
    for ci, text in enumerate(CAU):
        try:
            a = np.asarray(tts.infer(text, voice=vid), dtype=np.float32).reshape(-1)
        except Exception as e:
            print("LOI", text, e, flush=True); continue
        a = a / (np.abs(a).max() or 1) * 0.92
        name = f"ho-{gi}-{ci}.wav"
        sf.write(os.path.join(OUT, name), a, SR, subtype="PCM_16")
        res.append({"file": name, "giong": label, "cau": text})
        print(name, label, text, flush=True)
json.dump(res, open(os.path.join(OUT, "danh-sach.json"), "w"), ensure_ascii=False, indent=1)
