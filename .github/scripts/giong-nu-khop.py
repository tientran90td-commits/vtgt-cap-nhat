"""
1) Nghe thử các giọng NỮ của VieNeu-TTS v3 Turbo (Apache-2.0): đọc 1 câu mẫu, đo cao độ (F0) từng giọng.
2) Tiếng cười NGƯỜI THẬT từ VocalSound (Gong và cộng sự 2022, CC BY-SA 4.0; bản 16 kHz trên Hugging Face):
   lọc tiếng cười nữ (theo tên file / cao độ), chấm bằng AST, cắt đoạn hay nhất, đo cao độ để ghép với giọng hợp.
Kết quả: out/giong/*.wav, out/cuoi/*.wav, out/ket-qua.json
"""
import io, json, os, sys
import numpy as np, soundfile as sf, torch, librosa
import scipy.signal as ss

OUT = sys.argv[1]
for d in ("giong", "cuoi"):
    os.makedirs(os.path.join(OUT, d), exist_ok=True)
res = {"giong": [], "cuoi": []}

def f0_med(a, sr):
    y = librosa.resample(a, orig_sr=sr, target_sr=16000) if sr != 16000 else a
    f0, vf, _ = librosa.pyin(y, fmin=80, fmax=900, sr=16000, frame_length=1024)
    f = f0[vf & ~np.isnan(f0)]
    return (float(np.median(f)), float(np.percentile(f, 90))) if len(f) > 5 else (0.0, 0.0)

# ---------- 1. giọng nữ VieNeu
from vieneu import Vieneu
tts = Vieneu() if not os.environ.get("BO_GIONG") else None
SR = getattr(tts, "sample_rate", 48000)
CAU = "Chào cả nhà! Hôm nay mình đánh cờ vui vẻ nha. Ai muốn thử sức thì bình luận để vào chơi liền nè, nhanh tay lên!"
for i, (label, vid) in enumerate(tts.list_preset_voices() if tts else []):
    a = np.asarray(tts.infer(CAU, voice=vid), dtype=np.float32).reshape(-1)
    med, hi = f0_med(a, SR)
    nu = ("Nữ" in label) or ("nữ" in label) or (med > 165)
    name = f"g{i:02d}"
    if nu:
        sf.write(os.path.join(OUT, "giong", name + ".wav"), a / (np.abs(a).max() or 1) * 0.9, SR, subtype="PCM_16")
    r = {"file": name, "label": label, "id": vid, "nu": bool(nu), "f0": round(med, 1), "f0_90": round(hi, 1)}
    print("GIONG", json.dumps(r, ensure_ascii=False), flush=True)
    res["giong"].append(r)
del tts

# ---------- 2. tiếng cười người thật
from datasets import load_dataset, Audio
from transformers import ASTFeatureExtractor, ASTForAudioClassification
from datasets import concatenate_datasets, ClassLabel
REPOS = ["mteb/vocalsound", "lmms-lab-audio/vocalsound", "TwinkStart/vocalsound", "DynamicSuperb/VocalSoundRecognition_VocalSound", "MahiA/VocalSound", "Fern1221/vocalsound", "pbcong/vocalsound"]
ds = None
for repo in REPOS:
    try:
        dd = load_dataset(repo)
        parts = []
        for split, d in dd.items():
            acol = next((c for c, f in d.features.items() if isinstance(f, Audio)), None)
            if not acol:
                continue
            got = None
            for c, f in d.features.items():
                if isinstance(f, ClassLabel) and any("laugh" in n.lower() for n in f.names):
                    ids = {i for i, n in enumerate(f.names) if "laugh" in n.lower()}
                    got = d.filter(lambda x: x in ids, input_columns=c)
                    break
                if c != acol and getattr(f, "dtype", "") == "string":
                    vals = set(d[c][:200])
                    if any("laugh" in str(v).lower() for v in vals):
                        got = d.filter(lambda x: "laugh" in str(x).lower(), input_columns=c)
                        break
            if got is not None and len(got):
                parts.append(got.cast_column(acol, Audio(decode=False)).rename_column(acol, "audio") if acol != "audio" else got.cast_column("audio", Audio(decode=False)))
        if parts:
            ds = concatenate_datasets([p.select_columns(["audio"]) for p in parts])
            print("DUNG", repo, len(ds), flush=True)
            break
        print("KHONG CO CUOI", repo, flush=True)
    except Exception as e:
        print("LOI", repo, str(e)[:200], flush=True)
if ds is None:
    raise SystemExit("khong tai duoc VocalSound")
print("so tieng cuoi:", len(ds), flush=True)

M = "MIT/ast-finetuned-audioset-10-10-0.4593"
fe = ASTFeatureExtractor.from_pretrained(M)
cls = ASTForAudioClassification.from_pretrained(M).eval()
lab = {w: i for i, w in cls.config.id2label.items()}
LAUGH = [lab[k] for k in ["Laughter", "Giggle", "Chuckle, chortle", "Belly laugh", "Snicker"] if k in lab]
def score(a):
    with torch.no_grad():
        p = torch.sigmoid(cls(**fe(a, sampling_rate=16000, return_tensors="pt")).logits[0]).numpy()
    return float(max(p[i] for i in LAUGH)), float(p[lab["Speech"]])

cands = []
for k, row in enumerate(ds):
    au = row["audio"]
    path = os.path.basename(au.get("path") or "")
    a, sr = sf.read(io.BytesIO(au["bytes"]), dtype="float32", always_2d=True)
    a = a.mean(1)
    if sr != 16000:
        a = librosa.resample(a, orig_sr=sr, target_sr=16000)
    dur = len(a) / 16000
    if not (1.2 <= dur <= 8) or np.abs(a).max() < 0.05 or (np.abs(a) > 0.99).mean() > 0.001:
        continue
    if path[:1] == "m":
        continue  # chỉ lấy tiếng cười nữ
    hop = 320
    fr = np.sqrt(np.mean(a[: len(a) // hop * hop].reshape(-1, hop) ** 2, 1)) + 1e-6
    snr = 20 * np.log10(np.percentile(fr, 95) / np.percentile(fr, 10))
    cands.append((snr, k, path))
cands.sort(reverse=True)
print("ung vien:", len(cands), "co ten file:", sum(1 for c in cands if c[2]), flush=True)

picked = []
for snr, k, path in cands[:600]:
    a, _ = sf.read(io.BytesIO(ds[k]["audio"]["bytes"]), dtype="float32", always_2d=True)
    a = a.mean(1)
    lp, sp = score(a)
    print("DIEM", path, round(lp, 3), round(sp, 3), flush=True)
    if lp < 0.25 or sp > 0.4:
        continue
    med, hi = f0_med(a, 16000)
    if path[:1] != "f" and med < 230:
        continue  # không rõ giới tính: chỉ nhận giọng cao
    picked.append((lp - sp, lp, sp, med, hi, snr, k, path, a))
picked.sort(key=lambda x: -x[0])
for n, (s, lp, sp, med, hi, snr, k, path, a) in enumerate(picked[:30], 1):
    L = min(len(a), int(3.2 * 16000))
    st = max(range(0, max(1, len(a) - L + 1), 4000), key=lambda t: float(np.sum(a[t: t + L] ** 2)))
    seg = a[st: st + L].copy()
    fade = 480
    seg[:fade] *= np.linspace(0, 1, fade)
    seg[-fade * 3:] *= np.linspace(1, 0, fade * 3)
    seg = seg / (np.abs(seg).max() or 1) * 0.85
    name = f"cuoi-nu-{n:02d}"
    sf.write(os.path.join(OUT, "cuoi", name + ".wav"), seg, 16000, subtype="PCM_16")
    r = {"file": name, "src": path or f"row{k}", "laugh": round(lp, 3), "speech": round(sp, 3), "f0": round(med, 1), "f0_90": round(hi, 1), "snr": round(float(snr), 1), "sec": round(len(seg) / 16000, 2)}
    print("CUOI", json.dumps(r, default=float), flush=True)
    res["cuoi"].append(r)
json.dump(res, open(os.path.join(OUT, "ket-qua.json"), "w"), ensure_ascii=False, indent=1, default=float)
