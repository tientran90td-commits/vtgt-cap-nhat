"""
KHỞI ĐỘNG LUNA AI (bản TikFinity tiếng Việt).

1. Đọc khóa Gemini trong KHOA-GEMINI.txt và nhân vật trong NHAN-VAT.txt -> ghi vào config.json.
2. Mở phần mềm Luna AI (webui_server) và tự bấm "chạy".
3. Mở trang nhân vật Live2D trên trình duyệt để đưa vào TikTok LIVE Studio.
"""

import json
import os
import subprocess
import sys
import time
import urllib.request
import webbrowser

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)
CONFIG = os.path.join(ROOT, "config.json")


def doc_dong(ten_file):
    """Dòng đầu tiên có chữ, bỏ dòng bắt đầu bằng #."""
    p = os.path.join(ROOT, ten_file)
    if not os.path.exists(p):
        return ""
    with open(p, encoding="utf-8-sig", errors="ignore") as f:
        for line in f:
            s = line.strip()
            if s and not s.startswith("#"):
                return s
    return ""


THU_MUC_NV = os.path.join(ROOT, "Live2D", "live2d-model")


def chon_nhan_vat(ten):
    """Tìm thư mục nhân vật trong Live2D/live2d-model (không phân biệt hoa thường).
    Nhân vật tự tải về có thể để file .model3.json trong thư mục con hoặc mang tên khác:
    khi đó tạo file <thư mục>.model3.json ở ngoài, trỏ đúng vào các file bên trong."""
    if not ten:
        return None
    try:
        cac_thu_muc = [d for d in os.listdir(THU_MUC_NV) if os.path.isdir(os.path.join(THU_MUC_NV, d))]
    except OSError:
        return None
    thu_muc = next((d for d in cac_thu_muc if d.lower() == ten.lower()), None)
    if not thu_muc:
        print(f"[!] Không thấy nhân vật '{ten}' trong Live2D\\live2d-model. Có: {', '.join(sorted(cac_thu_muc))}")
        return None
    goc = os.path.join(THU_MUC_NV, thu_muc)
    dich = os.path.join(goc, thu_muc + ".model3.json")
    if os.path.exists(dich):
        return thu_muc
    tim = []
    for cha, _, files in os.walk(goc):
        for f in files:
            if f.lower().endswith(".model3.json"):
                tim.append(os.path.join(cha, f))
    if not tim:
        print(f"[!] Thư mục '{thu_muc}' không có file .model3.json (cần bản Live2D Cubism 3 trở lên, loại dùng cho VTube Studio).")
        return None
    nguon = sorted(tim, key=lambda x: (x.count(os.sep), x))[0]
    con = os.path.relpath(os.path.dirname(nguon), goc).replace(os.sep, "/")
    with open(nguon, encoding="utf-8-sig") as f:
        m = json.load(f)
    if con not in ("", "."):
        def sua(v):
            if isinstance(v, str):
                return con + "/" + v
            if isinstance(v, list):
                return [sua(x) for x in v]
            if isinstance(v, dict):
                return {k: (sua(x) if k in ("File", "Sound") else x) if not isinstance(x, (dict, list)) else sua(x)
                        for k, x in v.items()}
            return v
        fr = m.get("FileReferences", {})
        for k in ("Moc", "Physics", "Pose", "DisplayInfo", "UserData"):
            if isinstance(fr.get(k), str):
                fr[k] = con + "/" + fr[k]
        if isinstance(fr.get("Textures"), list):
            fr["Textures"] = [con + "/" + t for t in fr["Textures"]]
        for k in ("Expressions", "Motions"):
            if k in fr:
                fr[k] = sua(fr[k])
    with open(dich, "w", encoding="utf-8") as f:
        json.dump(m, f, ensure_ascii=False, indent=2)
    print(f"[OK] Đã chuẩn bị nhân vật tự thêm: {thu_muc}")
    return thu_muc


def cap_nhat_cau_hinh():
    with open(CONFIG, encoding="utf-8") as f:
        c = json.load(f)

    khoa = doc_dong("KHOA-GEMINI.txt")
    if khoa and " " not in khoa and len(khoa) >= 20:
        c.setdefault("openai", {})["api_key"] = [khoa]
        print("[OK] Đã nạp khóa Gemini.")
    elif not any(str(k).strip() for k in (c.get("openai", {}).get("api_key") or [])):
        print("[!] Chưa có khóa Gemini: mở file KHOA-GEMINI.txt, dán khóa vào rồi chạy lại.")
        print("    (Không có khóa thì Luna AI vẫn đọc bình luận và cảm ơn quà, nhưng không tự trả lời được.)")

    nv = chon_nhan_vat(doc_dong("NHAN-VAT.txt"))
    if nv:
        live2d = c.setdefault("live2d", {})
        live2d["name"] = nv
        live2d["enable"] = True
        with open(os.path.join(ROOT, "Live2D", "js", "model_name.js"), "w", encoding="utf-8") as f:
            f.write(f'var model_name = "{nv}";')
        print(f"[OK] Nhân vật: {nv}")

    with open(CONFIG, "w", encoding="utf-8") as f:
        json.dump(c, f, ensure_ascii=False, indent=2)
    return c


def goi_api(url, method="GET"):
    req = urllib.request.Request(url, method=method, data=b"{}" if method == "POST" else None)
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.loads(r.read().decode("utf-8") or "{}")


def main():
    print("=== LUNA AI - MC ảo đọc bình luận TikTok qua TikFinity ===")
    c = cap_nhat_cau_hinh()
    web = c.get("webui") or {}
    port = int(os.environ.get("WEBUI_V3_PORT") or web.get("port") or 8081)
    base = f"http://127.0.0.1:{port}"

    env = dict(os.environ, WEBUI_V3_NO_OPEN="1", KMP_DUPLICATE_LIB_OK="TRUE", PYTHONIOENCODING="utf-8")
    server = subprocess.Popen([sys.executable, "-m", "webui_server"], cwd=ROOT, env=env)

    for _ in range(90):
        if server.poll() is not None:
            print("[LỖI] Luna AI tắt ngay khi mở. Xem các dòng chữ phía trên để biết lý do.")
            return server.returncode or 1
        try:
            goi_api(base + "/api/ops/status")
            break
        except Exception:
            time.sleep(1)
    else:
        print("[LỖI] Luna AI không mở được sau 90 giây.")
        return 1

    try:
        kq = goi_api(base + "/api/ops/run", "POST")
        print("[OK] Đã bật MC ảo." if kq.get("code") == 200 else f"[!] {kq.get('message')}")
    except Exception as e:
        print("[!] Không tự bật được:", e)

    live2d = c.get("live2d") or {}
    if live2d.get("enable"):
        trang = f"http://127.0.0.1:{live2d.get('port', 12345)}/Live2D/"
        time.sleep(4)
        print("Trang nhân vật (đưa vào TikTok LIVE Studio):", trang)
        webbrowser.open(trang)
    print("Trang cài đặt nâng cao (tiếng Trung):", base)
    print("Muốn tắt: đóng cửa sổ đen này.")
    try:
        return server.wait()
    except KeyboardInterrupt:
        server.terminate()
        return 0


if __name__ == "__main__":
    sys.exit(main())
