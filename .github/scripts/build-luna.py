"""
Đóng gói "Luna AI - TikFinity" cho Windows (chạy trên máy windows-latest của GitHub Actions).

Lấy mã gốc Luna AI (github.com/Ikaros-521/AI-Vtuber, GPL-3.0) ở đúng 1 commit cố định,
chép đè các file đã biến tấu trong luna-ai/overlay, dựng lại giao diện web, đặt cấu hình tiếng Việt,
kèm Python bản nhúng + thư viện, rồi nén thành LunaAI-TikFinity-Windows.zip.

Chạy:  python build-luna.py <thư-mục-luna-ai-trong-repo> <file-zip-đầu-ra>
"""

import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile

UPSTREAM = "https://github.com/Ikaros-521/AI-Vtuber.git"
COMMIT = "c430ee71f208f45850c1ab25c85f2a70e9b09d72"
PY_VER = "3.11.9"
PY_EMBED = f"https://www.python.org/ftp/python/{PY_VER}/python-{PY_VER}-embed-amd64.zip"
GET_PIP = "https://bootstrap.pypa.io/get-pip.py"
EXTRA_PKGS = ["pyautogui==0.9.54"]  # tính năng phím tắt khi nhận quà của Luna AI cần gói này

SRC = os.path.abspath(sys.argv[1])
OUT_ZIP = os.path.abspath(sys.argv[2])
WORK = os.path.abspath("build-luna")
APP = os.path.join(WORK, "LunaAI-TikFinity")


def run(cmd, cwd=None, **kw):
    print("+", " ".join(cmd) if isinstance(cmd, list) else cmd, flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, **kw)


def rm(path):
    if os.path.isdir(path):
        shutil.rmtree(path, ignore_errors=True)
    elif os.path.exists(path):
        os.remove(path)


def main():
    rm(WORK)
    os.makedirs(APP)

    # 1. mã gốc ở đúng commit
    run(["git", "init", "-q", APP])
    run(["git", "fetch", "-q", "--depth", "1", UPSTREAM, COMMIT], cwd=APP)
    run(["git", "checkout", "-q", "FETCH_HEAD"], cwd=APP)
    for junk in (".git", ".github", "tests", "Dockerfile", ".devcontainer", "cookie"):
        rm(os.path.join(APP, junk))

    # 2. file biến tấu
    shutil.copytree(os.path.join(SRC, "overlay"), APP, dirs_exist_ok=True)

    # 3. dựng lại giao diện web (có thêm lựa chọn "TikTok qua TikFinity")
    web = os.path.join(APP, "webui_react")
    npm = "npm.cmd" if os.name == "nt" else "npm"
    run([npm, "ci", "--no-audit", "--no-fund"], cwd=web)
    run([npm, "run", "build"], cwd=web)
    rm(os.path.join(web, "node_modules"))

    # 4. cấu hình tiếng Việt (cả bản sao lưu dùng khi "khôi phục cài đặt gốc")
    for name in ("config.json", "config.json.bak"):
        p = os.path.join(APP, name)
        if os.path.exists(p):
            run([sys.executable, os.path.join(SRC, "cau-hinh-viet.py"), p])

    # 5. file của bản tiếng Việt
    for f in ("khoi-dong.py", "MO-LUNA-AI.bat", "HUONG-DAN.txt", "KHOA-GEMINI.txt", "NHAN-VAT.txt"):
        shutil.copy2(os.path.join(SRC, f), os.path.join(APP, f))
    with open(os.path.join(APP, "Live2D", "js", "model_name.js"), "w", encoding="utf-8") as f:
        f.write('var model_name = "Hiyori";')

    # 6. Python bản nhúng + thư viện
    py = os.path.join(APP, "python")
    os.makedirs(py)
    zpath = os.path.join(WORK, "py.zip")
    urllib.request.urlretrieve(PY_EMBED, zpath)
    with zipfile.ZipFile(zpath) as z:
        z.extractall(py)
    pth = [x for x in os.listdir(py) if x.endswith("._pth")][0]
    tag = pth[: -len("._pth")]
    with open(os.path.join(py, pth), "w", encoding="utf-8") as f:
        f.write(f"{tag}.zip\n.\nLib\\site-packages\n..\nimport site\n")
    exe = os.path.join(py, "python.exe")
    gp = os.path.join(WORK, "get-pip.py")
    urllib.request.urlretrieve(GET_PIP, gp)
    run([exe, gp, "--no-warn-script-location"])
    run([exe, "-m", "pip", "install", "--no-warn-script-location", "--prefer-binary",
         "-r", os.path.join(APP, "requirements", "core.txt"), *EXTRA_PKGS])

    # 7. kiểm tra ngay trên Windows
    run([exe, os.path.join(SRC, "kiem-tra", "kiem-tra-tikfinity.py")], cwd=APP,
        env=dict(os.environ, PYTHONIOENCODING="utf-8"))
    run([exe, os.path.join("tools", "smoke_test.py")], cwd=APP,
        env=dict(os.environ, WEBUI_V3_NO_OPEN="1", PYTHONIOENCODING="utf-8"))
    for junk in ("log", "out"):
        p = os.path.join(APP, junk)
        if os.path.isdir(p):
            for x in os.listdir(p):
                rm(os.path.join(p, x))

    # 8. nén
    rm(OUT_ZIP)
    base = os.path.dirname(APP)
    with zipfile.ZipFile(OUT_ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for cha, _, files in os.walk(APP):
            for f in files:
                full = os.path.join(cha, f)
                z.write(full, os.path.relpath(full, base))
    print("Xong:", OUT_ZIP, round(os.path.getsize(OUT_ZIP) / 1048576, 1), "MB")


if __name__ == "__main__":
    main()
