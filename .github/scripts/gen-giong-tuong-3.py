"""
Giọng danh tướng bản 3 (giận dữ): mẫu phong cách = tiếng hô đã nâng giọng + gằn, ghép với âm sắc giọng có sẵn.
Giọng danh tướng bản 2 (đanh thép hơn): VieNeu v3 lấy phong cách đọc từ audio mẫu,
nên mình dùng chính các tiếng hô "Giết! Xông lên!" của từng giọng làm mẫu -> câu thoại đọc khí thế hơn.
Mỗi câu thử nhiều giọng + nhiều lần, rồi dùng Whisper nghe lại để loại bản đọc sai,
và chấm điểm độ "đanh" (cao độ lên xuống, lực giọng). Giữ 3 bản tốt nhất.
"""
import json, os, sys, glob, difflib, re
import numpy as np, soundfile as sf, librosa
from vieneu import Vieneu
from faster_whisper import WhisperModel

HO = sys.argv[1]; OUT = sys.argv[2]; os.makedirs(OUT, exist_ok=True)
tts = Vieneu(); SR = getattr(tts, "sample_rate", 48000)
ds = json.load(open(os.path.join(HO, "danh-sach.json")))
mau = {}
for x in ds:
    if "Nữ" in x["giong"]: continue
    if x["cau"] in ("Giết sạch bọn chúng!", "Xung phong!", "Phá thành!", "Xông lên!", "A a a a!", "Giết a!"):
        mau.setdefault(x["giong"], []).append(os.path.join(HO, x["file"]))
preset = {l: v for l, v in tts.list_preset_voices()}
# audio mẫu = nối các tiếng hô của cùng 1 giọng
ref = {}
for g, fs in mau.items():
    parts = []
    for f in fs:
        a, sr = sf.read(f, dtype="float32"); a = a if a.ndim == 1 else a.mean(1)
        parts += [a, np.zeros(int(sr * 0.25), np.float32)]
    y = np.concatenate(parts)
    y = librosa.effects.pitch_shift(y, sr=sr, n_steps=2.0)  # căng giọng
    y = np.tanh(y / (np.abs(y).max() + 1e-9) * 3.0)  # gằn
    p = os.path.join(OUT, "_mau_" + re.sub(r"\W+", "_", g)[:20] + ".wav"); sf.write(p, y.astype(np.float32), sr); ref[g] = p
print("MAU:", list(ref), flush=True)
def tim(*keys):
    for k in keys:
        for g in ref:
            if k in g: return g
    return list(ref)[0]
G = {k: tim(k) for k in ["Hải Đăng", "Quang Sơn", "Thiện Minh", "Minh Đức", "Quốc Tuấn", "Phạm Tuyên", "Xuân Vĩnh", "Thái Sơn", "Adam bựa", "Thiền Tâm Đức", "Thanh Bình"]}
CAU = [
  ("lu-bo", ["Hải Đăng", "Thái Sơn", "Quốc Tuấn", "Adam bựa"], "Hừ! Nhân trung Lữ Bố! Mã trung Xích Thố! Đứa nào dám ra đây, chịu chết!"),
  ("quan-vu", ["Thiền Tâm Đức", "Quang Sơn", "Thái Sơn", "Phạm Tuyên"], "Quan Vân Trường ở đây! Lũ chuột nhắt, nếm Thanh Long Đao!"),
  ("truong-phi", ["Adam bựa", "Hải Đăng", "Quốc Tuấn", "Thái Sơn"], "Ta là Trương Dực Đức đây! Đứa nào dám cùng ta tử chiến!"),
  ("trieu-van", ["Thiện Minh", "Xuân Vĩnh", "Thanh Bình", "Quốc Tuấn"], "Thường Sơn Triệu Tử Long đây! Trăm trận xông pha, chưa từng lùi bước!"),
  ("gia-cat-luong", ["Thiện Minh", "Thiền Tâm Đức", "Thanh Bình", "Minh Đức"], "Gió Đông đã nổi! Hỏa công, chuẩn bị!"),
  ("luu-bi", ["Quang Sơn", "Phạm Tuyên", "Thanh Bình", "Thiền Tâm Đức"], "Vì nhà Hán! Vì muôn dân! Tướng sĩ, theo ta!"),
  ("tao-thao", ["Thái Sơn", "Minh Đức", "Quốc Tuấn", "Phạm Tuyên"], "Ta là Tào Mạnh Đức! Thiên hạ này, phải về tay ta!"),
  ("ha-hau-don", ["Hải Đăng", "Adam bựa", "Quốc Tuấn", "Thái Sơn"], "Tinh cha huyết mẹ, há lại vứt đi! Hạ Hầu Đôn, giết!"),
  ("truong-lieu", ["Quốc Tuấn", "Quang Sơn", "Hải Đăng", "Xuân Vĩnh"], "Trương Văn Viễn tới đây! Tám trăm kỵ binh, phá tan mười vạn quân!"),
  ("tu-ma-y", ["Minh Đức", "Thiền Tâm Đức", "Thái Sơn", "Thanh Bình"], "Thiên thời đã đến! Lôi đình, giáng xuống!"),
  ("hua-chu", ["Adam bựa", "Hải Đăng", "Thái Sơn", "Quốc Tuấn"], "Hổ Si Hứa Chử ở đây! Đứa nào dám tới gần chúa công!"),
  ("ton-quyen", ["Quang Sơn", "Xuân Vĩnh", "Phạm Tuyên", "Quốc Tuấn"], "Giang Đông còn đó! Quân Ngô, bất khả chiến bại!"),
  ("chu-du", ["Thiện Minh", "Xuân Vĩnh", "Thanh Bình", "Quốc Tuấn"], "Chu Công Cẩn ở đây! Gió Đông vừa thổi, lửa đốt Xích Bích!"),
  ("cam-ninh", ["Hải Đăng", "Adam bựa", "Quốc Tuấn", "Xuân Vĩnh"], "Cẩm Phàm Tặc Cam Hưng Bá tới đây! Nghe tiếng chuông, là biết ta!"),
  ("luc-ton", ["Thiện Minh", "Xuân Vĩnh", "Thanh Bình", "Minh Đức"], "Hỏa thiêu liên doanh, bảy trăm dặm! Lục Bá Ngôn đây!"),
  ("thai-su-tu", ["Quang Sơn", "Quốc Tuấn", "Phạm Tuyên", "Hải Đăng"], "Đại trượng phu sinh ra trên đời, phải cầm kiếm lập công!"),
  ("lenh", ["Thái Sơn", "Hải Đăng", "Quốc Tuấn", "Minh Đức"], "Tướng quân lệnh đã ban! Toàn quân! Xung phong!"),
  ("vo-thap", ["Quốc Tuấn", "Hải Đăng", "Quang Sơn"], "Tháp canh đã vỡ! Tiến lên!"),
  ("vo-thanh", ["Thái Sơn", "Hải Đăng", "Quốc Tuấn"], "Thành đã thất thủ!"),
  ("thang-nguy", ["Thái Sơn", "Hải Đăng", "Quốc Tuấn"], "Quân Ngụy toàn thắng! Thống nhất thiên hạ!"),
  ("thang-thuc", ["Thái Sơn", "Hải Đăng", "Quốc Tuấn"], "Quân Thục toàn thắng! Thống nhất thiên hạ!"),
  ("thang-ngo", ["Thái Sơn", "Hải Đăng", "Quốc Tuấn"], "Quân Ngô toàn thắng! Thống nhất thiên hạ!"),
  ("chieu-1", ["Hải Đăng", "Adam bựa"], "Xem chiêu!"), ("chieu-2", ["Quốc Tuấn", "Thái Sơn"], "Giết!"),
  ("chieu-3", ["Thái Sơn", "Hải Đăng"], "Phá!"), ("chieu-4", ["Thiện Minh", "Xuân Vĩnh"], "Đỡ lấy!"),
  ("mua-ten", ["Quốc Tuấn", "Quang Sơn"], "Cung thủ! Bắn!"),
]
wh = WhisperModel("small", device="cpu", compute_type="int8")
def chuan(s): return re.sub(r"[^\w ]+", " ", s.lower()).split()
def diem(a, text):
    a16 = librosa.resample(a, orig_sr=SR, target_sr=16000)
    segs, _ = wh.transcribe(a16, language="vi", beam_size=3)
    nghe = " ".join(s.text for s in segs)
    sim = difflib.SequenceMatcher(None, chuan(text), chuan(nghe)).ratio()
    f0, vf, _ = librosa.pyin(a16, fmin=60, fmax=400, sr=16000, frame_length=1024)
    f0 = f0[~np.isnan(f0)]
    cao = float(np.std(12 * np.log2(f0 / np.median(f0)))) if len(f0) > 10 else 0.0  # độ lên xuống (bán cung)
    rms = librosa.feature.rms(y=a16)[0]
    luc = float(np.percentile(rms, 90) / (np.median(rms) + 1e-6))
    return sim, cao, luc, nghe
ketQua = []
for ma, giongs, text in CAU:
    ung = []
    for gk in giongs:
        g = G[gk]
        try:
            emb_ref, codes_ref = tts._enroll_reference(ref[g], denoise=True, use_ref_codes=True)
        except Exception as e:
            print("LOI MAU", g, e, flush=True); codes_ref = None
        pv = None
        try:
            v = preset.get(g)
            pv = v if isinstance(v, dict) and "speaker_emb" in v else tts._preset_voices.get(tts.resolve_voice_name(v))
        except Exception as e:
            print("KHONG LAY DUOC AM SAC", g, e, flush=True)
        cachDoc = ([("lai", {"speaker_emb": pv["speaker_emb"], "codes": codes_ref}, 1.0)] if (pv and codes_ref is not None) else [("mau", None, 1.0)]) + [("mau", None, 1.15)]
        for lan, (kieu, vdict, temp) in enumerate(cachDoc):
            try:
                if vdict is not None: a = np.asarray(tts.infer(text, voice=vdict, temperature=temp), dtype=np.float32).reshape(-1)
                else: a = np.asarray(tts.infer(text, ref_audio=ref[g], temperature=temp), dtype=np.float32).reshape(-1)
            except Exception as e:
                print("LOI", ma, gk, e, flush=True); continue
            a = a / (np.abs(a).max() or 1) * 0.92
            sim, cao, luc, nghe = diem(a, text)
            tong = sim * 3 + min(cao, 6) * 0.45 + min(luc, 4) * 0.35
            ung.append((tong, sim, cao, luc, gk, lan, nghe, a))
            print(ma, gk, lan, f"sim={sim:.2f} cao={cao:.2f} luc={luc:.2f}", nghe, flush=True)
    ung = [u for u in ung if u[1] >= 0.7] or sorted(ung, key=lambda u: -u[1])[:2]
    ung.sort(key=lambda u: -u[0])
    for i, u in enumerate(ung[:3]):
        name = f"{ma}-{i}.wav"; sf.write(os.path.join(OUT, name), u[7], SR, subtype="PCM_16")
        ketQua.append({"ma": ma, "file": name, "hang": i, "giong": u[4], "diem": round(u[0], 2), "dung": round(u[1], 2), "caoDo": round(u[2], 2), "luc": round(u[3], 2), "nghe": u[6], "cau": text})
json.dump(ketQua, open(os.path.join(OUT, "danh-sach.json"), "w"), ensure_ascii=False, indent=1)
for f in glob.glob(os.path.join(OUT, "_mau_*")): os.remove(f)
