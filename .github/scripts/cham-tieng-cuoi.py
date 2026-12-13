"""Chấm tiếng cười mẫu bằng AST (MIT/ast-finetuned-audioset, BSD-3): điểm Laughter / Speech cả file và từng đoạn 1 giây."""
import glob, json, os, sys
import numpy as np, soundfile as sf, torch
from transformers import ASTFeatureExtractor, ASTForAudioClassification

D = sys.argv[1]
M = "MIT/ast-finetuned-audioset-10-10-0.4593"
fe = ASTFeatureExtractor.from_pretrained(M)
model = ASTForAudioClassification.from_pretrained(M).eval()
lab = model.config.id2label
want = ["Laughter", "Giggle", "Chuckle, chortle", "Belly laugh", "Snicker", "Baby laughter", "Speech", "Female speech, woman speaking", "Male speech, man speaking", "Singing", "Breathing"]
idx = {w: i for i, w in lab.items() if w in want}
idx = {v: k for k, v in idx.items()}

def score(a, sr):
    if sr != 16000:
        import scipy.signal as ss
        a = ss.resample_poly(a, 16000, sr)
    x = fe(a, sampling_rate=16000, return_tensors="pt")
    with torch.no_grad():
        p = torch.sigmoid(model(**x).logits[0]).numpy()
    return {w: round(float(p[idx[w]]), 3) for w in want if w in idx}

for f in sorted(glob.glob(os.path.join(D, "*.wav"))):
    a, sr = sf.read(f, dtype="float32")
    whole = score(a, sr)
    wins = []
    for s in np.arange(0, max(0.01, len(a) / sr - 0.8), 0.25):
        seg = a[int(s * sr): int((s + 1.0) * sr)]
        sc = score(seg, sr)
        laugh = max(sc.get(k, 0) for k in ["Laughter", "Giggle", "Chuckle, chortle", "Belly laugh", "Snicker"])
        wins.append([round(float(s), 2), round(laugh, 3), sc.get("Speech", 0)])
    print(json.dumps({"name": os.path.basename(f)[:-4], "whole": whole, "wins": wins}), flush=True)
