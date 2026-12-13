"""
Thử tạo tiếng cười bằng VieNeu-TTS v3 Turbo (Apache-2.0, thẻ [cười]) với các giọng mẫu, rồi chấm bằng AST (nhận dạng âm thanh)
để biết đoạn nào thật sự là tiếng cười. Kết quả: out/*.wav + out/cham.json
"""
import json, os, sys
import numpy as np, soundfile as sf, torch
from vieneu import Vieneu
from transformers import ASTFeatureExtractor, ASTForAudioClassification
import scipy.signal as ss

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
tts = Vieneu()
SR = getattr(tts, "sample_rate", 48000)
presets = list(tts.list_preset_voices())
print("GIONG:", presets, flush=True)
WANT = ["Ngọc Huyền", "Mai Anh", "Trúc Ly", "Thùy Dung", "Mỹ Duyên", "Đoan Trang", "Hải Đăng", "Thiện Minh", "Quang Sơn", "Minh Đức"]
voices = [(l, v) for l, v in presets if any(w in l for w in WANT)][:10]
TEXTS = ["[cười] [cười] [cười]", "[cười]", "Ha ha ha [cười]", "Hì hì [cười] [cười]", "Trời ơi [cười] [cười]"]

M = "MIT/ast-finetuned-audioset-10-10-0.4593"
fe = ASTFeatureExtractor.from_pretrained(M)
cls = ASTForAudioClassification.from_pretrained(M).eval()
lab = {w: i for i, w in cls.config.id2label.items()}
LAUGH = [lab[k] for k in ["Laughter", "Giggle", "Chuckle, chortle", "Belly laugh", "Snicker"] if k in lab]

def score(a, sr):
    a16 = ss.resample_poly(a, 16000, sr) if sr != 16000 else a
    with torch.no_grad():
        p = torch.sigmoid(cls(**fe(a16, sampling_rate=16000, return_tensors="pt")).logits[0]).numpy()
    return round(float(max(p[i] for i in LAUGH)), 3), round(float(p[lab["Speech"]]), 3)

res = []
for vi, (label, vid) in enumerate(voices):
    for ti, text in enumerate(TEXTS):
        for rep in range(2):
            try:
                a = np.asarray(tts.infer(text, voice=vid), dtype=np.float32).reshape(-1)
            except Exception as e:
                print("LOI", label, text, e, flush=True)
                continue
            name = f"v{vi}-t{ti}-{rep}"
            sf.write(os.path.join(OUT, name + ".wav"), a / (np.abs(a).max() or 1) * 0.9, SR, subtype="PCM_16")
            whole = score(a, SR)
            wins = []
            for s in np.arange(0, max(0.01, len(a) / SR - 0.6), 0.25):
                wins.append([round(float(s), 2), *score(a[int(s * SR): int((s + 1) * SR)], SR)])
            r = {"name": name, "voice": label, "text": text, "sec": round(len(a) / SR, 2), "laugh": whole[0], "speech": whole[1], "wins": wins}
            print(json.dumps(r, ensure_ascii=False), flush=True)
            res.append(r)
            json.dump(res, open(os.path.join(OUT, "cham.json"), "w"), ensure_ascii=False, indent=1)
