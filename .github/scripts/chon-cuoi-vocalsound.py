"""
Chọn tiếng cười THẬT (người thật thu âm) từ bộ dữ liệu VocalSound (Gong và cộng sự 2022, giấy phép CC BY-SA 4.0).
 1. lọc nhanh các file *laughter*: độ dài 1.5-7 giây, tiếng rõ (độ ồn nền thấp)
 2. chấm bằng AST (nhận dạng âm thanh): giữ file mà "Laughter/Giggle..." cao, "Speech" thấp
 3. cắt đoạn cười hay nhất (<= 3.5 giây), chuẩn hoá âm lượng -> out/<nu|nam>/*.wav + out/chon.json
"""
import glob, json, os, sys
import numpy as np, soundfile as sf, torch
import scipy.signal as ss
from transformers import ASTFeatureExtractor, ASTForAudioClassification

SRC, OUT = sys.argv[1], sys.argv[2]
files = sorted(glob.glob(os.path.join(SRC, "**", "*laughter*.wav"), recursive=True))
print("so file cuoi:", len(files), flush=True)

def quick(f):
    a, sr = sf.read(f, dtype="float32", always_2d=True)
    a = a.mean(1)
    dur = len(a) / sr
    if not (1.5 <= dur <= 7) or np.abs(a).max() < 0.05:
        return None
    hop = int(sr * 0.02)
    fr = np.sqrt(np.mean(a[: len(a) // hop * hop].reshape(-1, hop) ** 2, 1)) + 1e-6
    snr = 20 * np.log10(np.percentile(fr, 95) / np.percentile(fr, 10))
    clip = float((np.abs(a) > 0.99).mean())
    return {"f": f, "sr": sr, "dur": dur, "snr": float(snr), "clip": clip}

cands = {"f": [], "m": []}
for f in files:
    g = os.path.basename(f)[0]
    if g not in cands:
        continue
    q = quick(f)
    if q and q["clip"] < 0.001:
        cands[g].append(q)
for g in cands:
    cands[g].sort(key=lambda x: -x["snr"])
    print(g, len(cands[g]), "ung vien", flush=True)

M = "MIT/ast-finetuned-audioset-10-10-0.4593"
fe = ASTFeatureExtractor.from_pretrained(M)
cls = ASTForAudioClassification.from_pretrained(M).eval()
lab = {w: i for i, w in cls.config.id2label.items()}
LAUGH = [lab[k] for k in ["Laughter", "Giggle", "Chuckle, chortle", "Belly laugh", "Snicker"] if k in lab]

def score(a, sr):
    a16 = ss.resample_poly(a, 16000, sr) if sr != 16000 else a
    with torch.no_grad():
        p = torch.sigmoid(cls(**fe(a16, sampling_rate=16000, return_tensors="pt")).logits[0]).numpy()
    return float(max(p[i] for i in LAUGH)), float(p[lab["Speech"]])

result = []
for g, name in (("f", "nu"), ("m", "nam")):
    os.makedirs(os.path.join(OUT, name), exist_ok=True)
    scored = []
    for q in cands[g][:260]:
        a, sr = sf.read(q["f"], dtype="float32", always_2d=True)
        a = a.mean(1)
        lp, sp = score(a, sr)
        scored.append((lp - sp, lp, sp, q, a, sr))
    scored.sort(key=lambda x: -x[0])
    k = 0
    for s, lp, sp, q, a, sr in scored[:16]:
        # đoạn cười hay nhất dài tối đa 3.5 giây
        L = min(len(a), int(3.5 * sr))
        best, bs = 0, -1
        for st in range(0, max(1, len(a) - L + 1), int(0.25 * sr)):
            e = float(np.sum(a[st: st + L] ** 2))
            if e > bs:
                bs, best = e, st
        seg = a[best: best + L].copy()
        fade = int(0.03 * sr)
        seg[:fade] *= np.linspace(0, 1, fade)
        seg[-fade * 3:] *= np.linspace(1, 0, fade * 3)
        seg = seg / (np.abs(seg).max() or 1) * 0.85
        k += 1
        out = os.path.join(OUT, name, f"cuoi-{name}-{k:02d}.wav")
        sf.write(out, seg, sr, subtype="PCM_16")
        r = {"out": os.path.relpath(out, OUT), "src": os.path.basename(q["f"]), "laugh": round(lp, 3), "speech": round(sp, 3), "snr": round(q["snr"], 1), "sec": round(len(seg) / sr, 2), "sr": sr}
        print(json.dumps(r), flush=True)
        result.append(r)
json.dump(result, open(os.path.join(OUT, "chon.json"), "w"), indent=1)
