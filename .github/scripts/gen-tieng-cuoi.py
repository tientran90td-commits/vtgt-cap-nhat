"""
Tạo tiếng cười mẫu cho MC ảo (Cờ Vua LIVE) bằng Bark (suno/bark-small, giấy phép MIT), chạy CPU trên GitHub Actions.
Kết quả: out/<gioi>-<giong>-<cau>-<seed>.wav + out/metrics.json (độ dài, năng lượng) + out/<...>.png (phổ) để chọn bản tốt.
"""
import json, os, sys, time
import numpy as np
import soundfile as sf
import torch
from transformers import AutoProcessor, BarkModel

OUT = sys.argv[1] if len(sys.argv) > 1 else "out"
os.makedirs(OUT, exist_ok=True)
torch.set_num_threads(os.cpu_count() or 2)

proc = AutoProcessor.from_pretrained("suno/bark-small")
model = BarkModel.from_pretrained("suno/bark-small")
model.eval()
SR = model.generation_config.sample_rate

VOICES = {
    "nu": ["v2/en_speaker_9", "v2/zh_speaker_4", "v2/ja_speaker_2", "v2/ko_speaker_0"],
    "nam": ["v2/en_speaker_6", "v2/zh_speaker_1"],
}
PROMPTS = ["[laughs]", "hahaha [laughs]", "hehe [laughs] hehe", "[laughter] haha"]
SEEDS = [1, 2]

def trim(a):
    thr = 0.02 * (np.abs(a).max() or 1)
    idx = np.where(np.abs(a) > thr)[0]
    if not len(idx):
        return a[:0]
    s = max(0, idx[0] - int(0.05 * SR)); e = min(len(a), idx[-1] + int(0.15 * SR))
    return a[s:e]

def feats(a):
    if len(a) < SR * 0.3:
        return {}
    hop = int(SR * 0.01)
    env = np.sqrt(np.convolve(a ** 2, np.ones(hop) / hop, mode="same"))[::hop]
    env = env / (env.max() or 1)
    e = env - env.mean()
    ac = np.correlate(e, e, "full")[len(e) - 1:]
    ac = ac / (ac[0] or 1)
    # nhịp "ha-ha-ha": đỉnh tự tương quan trong 0.12-0.35 giây (3-8 tiếng/giây)
    lo, hi = 12, 35
    peak = float(ac[lo:hi].max()) if len(ac) > hi else 0.0
    rate = 100.0 / (lo + int(np.argmax(ac[lo:hi]))) if len(ac) > hi else 0.0
    return {"rhythm": round(peak, 3), "rate": round(rate, 2), "active": round(float((env > 0.25).mean()), 3)}

meta = []
for gioi, vs in VOICES.items():
    for vi, v in enumerate(vs):
        for pi, p in enumerate(PROMPTS):
            for seed in SEEDS:
                torch.manual_seed(seed * 100 + pi)
                t0 = time.time()
                inp = proc(p, voice_preset=v)
                with torch.no_grad():
                    a = model.generate(**inp, do_sample=True, semantic_max_new_tokens=200).cpu().numpy().reshape(-1).astype(np.float32)
                a = trim(a)
                name = f"{gioi}-{vi}-{pi}-{seed}"
                if len(a):
                    a = a / (np.abs(a).max() or 1) * 0.9
                    sf.write(os.path.join(OUT, name + ".wav"), a, SR, subtype="PCM_16")
                m = {"name": name, "gioi": gioi, "voice": v, "prompt": p, "seed": seed, "sec": round(len(a) / SR, 2), "took": round(time.time() - t0, 1), **feats(a)}
                print(json.dumps(m, ensure_ascii=False), flush=True)
                meta.append(m)
                json.dump(meta, open(os.path.join(OUT, "metrics.json"), "w"), ensure_ascii=False, indent=1)
