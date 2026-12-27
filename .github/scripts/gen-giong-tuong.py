"""
Tạo câu thoại cho các danh tướng (game Tam Quốc Đại Chiến) bằng VieNeu-TTS (Apache-2.0), giọng nam có sẵn.
Kết quả: out/<ma>.wav + out/danh-sach.json
"""
import json, os, sys
import numpy as np, soundfile as sf
from vieneu import Vieneu

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
tts = Vieneu()
SR = getattr(tts, "sample_rate", 48000)
presets = list(tts.list_preset_voices())
print("GIONG:", presets, flush=True)
def giong(*ten):
    for t in ten:
        for l, v in presets:
            if t in l:
                return l, v
    return presets[0]
TRAM = giong("Quang Sơn", "Minh Đức", "Hải Đăng", "Thiện Minh")
DAY = giong("Minh Đức", "Quang Sơn", "Thiện Minh", "Hải Đăng")
SANG = giong("Thiện Minh", "Hải Đăng", "Minh Đức", "Quang Sơn")
DAM = giong("Hải Đăng", "Quang Sơn", "Minh Đức", "Thiện Minh")
CAU = [
  ("lu-bo", DAY, "Nhân trung Lữ Bố, mã trung Xích Thố! Kẻ nào dám ra đây tiếp chiêu?"),
  ("quan-vu", TRAM, "Quan Vân Trường ở đây! Thanh Long Đao đã ra khỏi vỏ!"),
  ("truong-phi", DAM, "Ta là Trương Dực Đức! Kẻ nào dám cùng ta quyết một trận tử chiến!"),
  ("trieu-van", SANG, "Thường Sơn Triệu Tử Long đây! Xông pha trăm trận, chưa từng lùi bước!"),
  ("gia-cat-luong", SANG, "Gió Đông đã nổi. Hỏa công, chuẩn bị!"),
  ("luu-bi", TRAM, "Vì nhà Hán, vì muôn dân! Các tướng sĩ, theo ta!"),
  ("tao-thao", DAY, "Ta là Tào Mạnh Đức! Thiên hạ này, rồi sẽ về tay ta!"),
  ("ha-hau-don", DAM, "Tinh cha huyết mẹ, há lại vứt đi! Hạ Hầu Đôn đến đây!"),
  ("truong-lieu", TRAM, "Trương Văn Viễn tới đây! Tám trăm kỵ binh, phá tan mười vạn quân!"),
  ("tu-ma-y", DAY, "Thiên thời đã đến. Lôi đình, giáng xuống!"),
  ("hua-chu", DAM, "Hổ Si Hứa Chử ở đây! Kẻ nào dám đến gần chúa công!"),
  ("ton-quyen", TRAM, "Giang Đông còn đó! Quân Ngô bất khả chiến bại!"),
  ("chu-du", SANG, "Chu Công Cẩn ở đây! Gió Đông vừa thổi, lửa đốt Xích Bích!"),
  ("cam-ninh", DAM, "Cẩm Phàm Tặc Cam Hưng Bá tới đây! Nghe tiếng chuông là biết ta!"),
  ("luc-ton", SANG, "Hỏa thiêu liên doanh bảy trăm dặm! Lục Bá Ngôn đây!"),
  ("thai-su-tu", TRAM, "Đại trượng phu sinh ra trên đời, phải cầm kiếm ba thước lập công!"),
  ("lenh", DAY, "Tướng quân lệnh đã ban! Toàn quân, xung phong!"),
  ("vo-thap", TRAM, "Tháp canh đã vỡ! Tiến lên!"),
  ("vo-thanh", DAY, "Thành đã thất thủ!"),
  ("thang-nguy", DAY, "Quân Ngụy toàn thắng! Thống nhất thiên hạ!"),
  ("thang-thuc", DAY, "Quân Thục toàn thắng! Thống nhất thiên hạ!"),
  ("thang-ngo", DAY, "Quân Ngô toàn thắng! Thống nhất thiên hạ!"),
  ("chieu-1", DAM, "Xem chiêu!"), ("chieu-2", TRAM, "Giết!"), ("chieu-3", DAY, "Phá!"), ("chieu-4", SANG, "Đỡ lấy!"),
  ("mua-ten", TRAM, "Cung thủ, bắn!"),
]
res = []
for ma, (label, vid), text in CAU:
    for lan in range(2):
        try:
            a = np.asarray(tts.infer(text, voice=vid), dtype=np.float32).reshape(-1)
        except Exception as e:
            print("LOI", ma, e, flush=True); continue
        a = a / (np.abs(a).max() or 1) * 0.92
        name = f"{ma}-{lan}"
        sf.write(os.path.join(OUT, name + ".wav"), a, SR, subtype="PCM_16")
        res.append({"ma": ma, "file": name + ".wav", "giong": label, "cau": text, "giay": round(len(a) / SR, 2)})
        print(json.dumps(res[-1], ensure_ascii=False), flush=True)
json.dump(res, open(os.path.join(OUT, "danh-sach.json"), "w"), ensure_ascii=False, indent=1)
