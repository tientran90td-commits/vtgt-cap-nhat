"""
Đóng gói "Khớp lời" cho Windows (chạy trên windows-latest của GitHub Actions) cho Order nhạc của Cờ Vua LIVE:
  whisper-gpu/  whisper.cpp bản Vulkan (card đồ họa, bản đã dựng ở Releases "whisper-vulkan-v1.9.5")
  whisper-cpu/  whisper.cpp bản CPU (bản chính thức của whisper.cpp, MIT)
  models/       mô hình nghe giọng ggml-small-q5_1.bin (OpenAI Whisper small, MIT)
  bin/          yt-dlp.exe (Unlicense), deno.exe (MIT, yt-dlp cần để đọc YouTube), ffmpeg.exe (GPL)
Kiểm tra trước khi đăng:
  1) Bài thử: đọc 8 câu bằng giọng máy ở giây biết trước, trộn nhạc nền -> AI nghe -> khớp lời -> sai lệch mỗi câu phải nhỏ.
  2) Bài thật (không bắt buộc, YouTube hay chặn máy GitHub): tải "Không Buông" (Hngle) + lời kho -> khớp -> in so sánh.
Chạy: python build-khop-loi.py <thư-mục-co-vua-live> <file-zip-đầu-ra>
"""
import json, os, shutil, subprocess, sys, urllib.request, zipfile, glob, asyncio

GAME = os.path.abspath(sys.argv[1])
OUT_ZIP = os.path.abspath(sys.argv[2])
WORK = os.path.abspath("build-khop")
APP = os.path.join(WORK, "KhopLoi")
UA = {"User-Agent": "Mozilla/5.0 CoVuaLIVE-build"}

WHISPER_GPU = "https://github.com/tientran90td-commits/vtgt-cap-nhat/releases/download/whisper-vulkan-v1.9.5/whisper-vulkan-win-x64.zip"
MODEL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin"
YTDLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
DENO = "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip"
FFMPEG = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"


def tai(url, f):
    print("tải", url, flush=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=600) as r, open(f, "wb") as o:
        shutil.copyfileobj(r, o, 1 << 20)
    print("  ->", os.path.getsize(f) // (1 << 20), "MB", flush=True)
    return f


def giai(z, dst):
    with zipfile.ZipFile(z) as zz:
        zz.extractall(dst)


def tim(root, name):
    for p in glob.glob(os.path.join(root, "**", name), recursive=True):
        return p
    raise SystemExit(f"không thấy {name} trong {root}")


def whisper_cpu_url():
    """Bản CPU chính thức của whisper.cpp cho Windows x64 (tên file đổi theo phiên bản: tìm theo mẫu)."""
    req = urllib.request.Request("https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=6", headers=UA)
    for rel in json.load(urllib.request.urlopen(req, timeout=60)):
        names = [a["name"] for a in rel["assets"]]
        print("whisper.cpp", rel["tag_name"], names, flush=True)
        for a in rel["assets"]:
            n = a["name"].lower()
            if n.endswith(".zip") and "bin" in n and "x64" in n and not any(k in n for k in ("blas", "cuda", "cublas", "vulkan", "openvino", "arm")):
                return a["browser_download_url"], rel["tag_name"]
    raise SystemExit("không thấy bản whisper.cpp CPU cho Windows x64")


def dong_goi():
    shutil.rmtree(WORK, ignore_errors=True)
    for d in ("whisper-gpu", "whisper-cpu", "models", "bin"):
        os.makedirs(os.path.join(APP, d))
    tmp = os.path.join(WORK, "tmp")
    os.makedirs(tmp)
    # whisper card đồ họa
    giai(tai(WHISPER_GPU, os.path.join(tmp, "wg.zip")), os.path.join(tmp, "wg"))
    src = os.path.dirname(tim(os.path.join(tmp, "wg"), "whisper-cli.exe"))
    for f in os.listdir(src):
        shutil.copy2(os.path.join(src, f), os.path.join(APP, "whisper-gpu"))
    # whisper CPU
    url, tag = whisper_cpu_url()
    giai(tai(url, os.path.join(tmp, "wc.zip")), os.path.join(tmp, "wc"))
    src = os.path.dirname(tim(os.path.join(tmp, "wc"), "whisper-cli.exe"))
    for f in os.listdir(src):
        if f.lower().endswith((".exe", ".dll")):
            shutil.copy2(os.path.join(src, f), os.path.join(APP, "whisper-cpu"))
    # mô hình
    m = tai(MODEL, os.path.join(APP, "models", "ggml-small-q5_1.bin"))
    assert os.path.getsize(m) > 150 << 20, "mô hình tải thiếu"
    # công cụ
    tai(YTDLP, os.path.join(APP, "bin", "yt-dlp.exe"))
    giai(tai(DENO, os.path.join(tmp, "deno.zip")), os.path.join(tmp, "deno"))
    shutil.copy2(tim(os.path.join(tmp, "deno"), "deno.exe"), os.path.join(APP, "bin"))
    giai(tai(FFMPEG, os.path.join(tmp, "ff.zip")), os.path.join(tmp, "ff"))
    shutil.copy2(tim(os.path.join(tmp, "ff"), "ffmpeg.exe"), os.path.join(APP, "bin"))
    with open(os.path.join(APP, "HUONG-DAN.txt"), "w", encoding="utf-8") as f:
        f.write(
            "GOI KHOP LOI cho Order nhac (Co Vua LIVE)\n"
            "Game tu tai va tu dung goi nay, khong can mo gi.\n"
            "AI nghe tieng hat cua video (whisper.cpp) de loi bai hat chay dung theo tieng hat.\n"
            f"- whisper-gpu: whisper.cpp v1.9.5 Vulkan; whisper-cpu: whisper.cpp {tag} (MIT)\n"
            "- models/ggml-small-q5_1.bin: OpenAI Whisper small (MIT)\n"
            "- bin/yt-dlp.exe (Unlicense), bin/deno.exe (MIT), bin/ffmpeg.exe (GPL, BtbN build)\n"
            "Xoa thu muc nay thi game tu tai lai khi can.\n"
        )
    shutil.rmtree(tmp, ignore_errors=True)


NODE_THU = r"""
const path = require('path');
const fs = require('fs');
const k = require(path.join(process.argv[2], 'src', 'order-nhac', 'khop-loi.js'));
const { khop } = require(path.join(process.argv[2], 'src', 'order-nhac', 'khop-thuat-toan.js'));
const goc = process.argv[3], wav = process.argv[4], lines = JSON.parse(fs.readFileSync(process.argv[5], 'utf8'));
(async () => {
  const t0 = Date.now();
  const r = await k.ngheChu(goc, wav, lines.map((x) => x[1]).join(', '));
  const kq = khop(lines.map((x) => [x[0], x[1]]), r.words);
  console.log('GHI CHU WHISPER:', r.ghiChu, '| 12 chu dau:', JSON.stringify(r.words.slice(0, 12)));
  console.log(JSON.stringify({ may: r.may, giay: (Date.now() - t0) / 1000, chu: r.words.length, tiLe: kq && kq.tiLe, moc: kq && kq.moc, synced: kq && kq.synced }));
})().catch((e) => { console.log(JSON.stringify({ loi: e.message })); process.exit(0); });
"""


async def doc_thu(cau, ra):
    import edge_tts
    for i, c in enumerate(cau):
        await edge_tts.Communicate(c, "vi-VN-HoaiMyNeural").save(os.path.join(ra, f"c{i}.mp3"))


def thu_bai_gia():
    """Bài thử: câu đọc ở giây biết trước + nhạc nền, lời kho cố tình lệch 6 giây."""
    ff = os.path.join(APP, "bin", "ffmpeg.exe")
    d = os.path.join(WORK, "thu")
    os.makedirs(d, exist_ok=True)
    cau = [
        "Anh nhớ từng phút yên bình tay nắm tay",
        "Nhớ khoảnh khắc đôi mình còn đắm say",
        "Chỉ vừa như mới hôm nào mà sao giờ lại xa quá",
        "Anh vẫn nhớ khi trời vừa nhá nhem",
        "Qua đón em dạo cùng phố đêm",
        "Chẳng phút giây nào anh hết yêu em",
        "Mỗi lần ướt mi hoen là do anh nhớ em thêm",
        "Vì sao lại nói yêu anh mà lại để mi anh ướt nhèm",
    ]
    asyncio.run(doc_thu(cau, d))
    that = [8000 + i * 5200 for i in range(len(cau))]  # giây thật trong file thử
    ins, flt = [], []
    for i in range(len(cau)):
        ins += ["-i", os.path.join(d, f"c{i}.mp3")]
        flt.append(f"[{i}:a]adelay={that[i]}|{that[i]},volume=1.0[a{i}]")
    n = len(cau)
    # nhạc nền: hợp âm + tiếng ồn hồng nhỏ
    ins += ["-f", "lavfi", "-t", "55", "-i", "sine=f=220:sample_rate=44100", "-f", "lavfi", "-t", "55", "-i", "sine=f=277:sample_rate=44100",
            "-f", "lavfi", "-t", "55", "-i", "anoisesrc=color=pink:amplitude=0.05:sample_rate=44100"]
    flt.append(f"[{n}:a]volume=0.08[s1];[{n+1}:a]volume=0.06[s2];[{n+2}:a]volume=0.5[s3]")
    flt.append("".join(f"[a{i}]" for i in range(n)) + "[s1][s2][s3]" + f"amix=inputs={n+3}:normalize=0:duration=longest,atrim=0:55[o]")
    wav = os.path.join(d, "thu.wav")
    subprocess.run([ff, "-y", "-v", "error"] + ins + ["-filter_complex", ";".join(flt), "-map", "[o]", "-ac", "1", "-ar", "16000", wav], check=True)
    lines = [[t - 6000, c] for t, c in zip(that, cau)]  # lời kho lệch 6 giây
    lf = os.path.join(d, "loi.json")
    json.dump(lines, open(lf, "w", encoding="utf-8"), ensure_ascii=False)
    js = os.path.join(WORK, "thu.js")
    open(js, "w", encoding="utf-8").write(NODE_THU)
    out = subprocess.run(["node", js, GAME, APP, wav, lf], capture_output=True, text=True, encoding="utf-8")
    print(out.stdout[-3000:], out.stderr[-2000:])
    kq = json.loads(out.stdout.strip().splitlines()[-1])
    assert kq.get("synced"), f"bài thử không khớp được: {kq}"
    sai = [abs(s[0] - t) for s, t in zip(kq["synced"], that)]
    print("BÀI THỬ: máy", kq["may"], "| nghe mất", kq["giay"], "giây | tỉ lệ", kq["tiLe"], "| sai lệch từng câu (ms):", sai)
    assert max(sai) < 1200, "khớp lệch quá nhiều"


def thu_bai_that():
    """Bài thật: Không Buông (Hngle) - YouTube hay chặn máy GitHub nên lỗi thì chỉ báo, không dừng."""
    try:
        sys.path.insert(0, GAME)
        d = os.path.join(WORK, "that")
        os.makedirs(d, exist_ok=True)
        req = urllib.request.Request("https://lrclib.net/api/search?q=" + urllib.parse.quote("Không Buông Hngle"), headers=UA)
        lst = [x for x in json.load(urllib.request.urlopen(req, timeout=60)) if x.get("syncedLyrics")]
        lrc = lst[0]
        print("Lời kho:", lrc["trackName"], "-", lrc["artistName"], lrc["duration"], "giây")
        lines = []
        for ln in lrc["syncedLyrics"].splitlines():
            if ln.startswith("[") and "]" in ln:
                mm, ss = ln[1:ln.index("]")].split(":")
                txt = ln[ln.index("]") + 1:].strip()
                if txt:
                    lines.append([round((int(mm) * 60 + float(ss)) * 1000), txt])
        lf = os.path.join(d, "loi.json")
        json.dump(lines, open(lf, "w", encoding="utf-8"), ensure_ascii=False)
        js = os.path.join(WORK, "that.js")
        open(js, "w", encoding="utf-8").write(
            "const path=require('path');const k=require(path.join(process.argv[2],'src','order-nhac','khop-loi.js'));"
            "k.taiAm(process.argv[3],'9UcQ7ddVjoc',process.argv[4]).then(w=>console.log('WAV',w)).catch(e=>console.log('LOI',e.message));"
        )
        o = subprocess.run(["node", js, GAME, APP, d], capture_output=True, text=True, encoding="utf-8")
        print(o.stdout[-1500:], o.stderr[-1500:])
        wav = os.path.join(d, "am.wav")
        if not os.path.exists(wav):
            print("BÀI THẬT: YouTube không cho máy GitHub tải (bỏ qua, máy nhà vẫn tải được)")
            return
        js2 = os.path.join(WORK, "thu.js")
        out = subprocess.run(["node", js2, GAME, APP, wav, lf], capture_output=True, text=True, encoding="utf-8")
        kq = json.loads(out.stdout.strip().splitlines()[-1])
        if not kq.get("synced"):
            print("BÀI THẬT: chưa khớp được", kq)
            return
        print("BÀI THẬT: máy", kq["may"], "| nghe mất", kq["giay"], "giây | tỉ lệ chữ", kq["tiLe"], "| mốc", kq["moc"])
        for (t0, x), (t1, _) in list(zip(lines, kq["synced"]))[:45]:
            print(f"  kho {t0/1000:6.1f}s -> khớp {t1/1000:6.1f}s  lệch {(t1-t0)/1000:+5.1f}s  {x}")
    except Exception as e:
        print("BÀI THẬT: lỗi", e)


def main():
    dong_goi()
    thu_bai_gia()
    thu_bai_that()
    if os.path.exists(OUT_ZIP):
        os.remove(OUT_ZIP)
    with zipfile.ZipFile(OUT_ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for root, _, files in os.walk(APP):
            for f in files:
                p = os.path.join(root, f)
                z.write(p, os.path.relpath(p, WORK))
    print("Gói:", OUT_ZIP, os.path.getsize(OUT_ZIP) // (1 << 20), "MB")


if __name__ == "__main__":
    import urllib.parse
    main()
