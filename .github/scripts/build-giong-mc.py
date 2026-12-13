"""
Đóng gói "Giọng MC VieNeu" cho Windows (chạy trên windows-latest của GitHub Actions):
Python nhúng + thư viện vieneu (VieNeu-TTS, Apache-2.0) + mô hình tải sẵn + kiểm tra đọc thử / clone thử.
Chạy: python build-giong-mc.py <thư-mục-giong-mc-trong-repo> <file-zip-đầu-ra>
"""
import os, shutil, subprocess, sys, urllib.request, zipfile

VIENEU = "vieneu==3.8.7"
PY_VER = "3.11.9"
PY_EMBED = f"https://www.python.org/ftp/python/{PY_VER}/python-{PY_VER}-embed-amd64.zip"
GET_PIP = "https://bootstrap.pypa.io/get-pip.py"

SRC = os.path.abspath(sys.argv[1])
OUT_ZIP = os.path.abspath(sys.argv[2])
WORK = os.path.abspath("build-giong")
APP = os.path.join(WORK, "GiongMC-VieNeu")


def run(cmd, **kw):
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def main():
    shutil.rmtree(WORK, ignore_errors=True)
    os.makedirs(APP)
    for f in ("server.py", "MO-GIONG-MC.bat", "HUONG-DAN.txt"):
        shutil.copy2(os.path.join(SRC, f), APP)
    py = os.path.join(APP, "python")
    os.makedirs(py)
    z = os.path.join(WORK, "py.zip")
    urllib.request.urlretrieve(PY_EMBED, z)
    with zipfile.ZipFile(z) as zz:
        zz.extractall(py)
    pth = [x for x in os.listdir(py) if x.endswith("._pth")][0]
    with open(os.path.join(py, pth), "w", encoding="utf-8") as f:
        f.write(f"{pth[:-5]}.zip\n.\nLib\\site-packages\n..\nimport site\n")
    exe = os.path.join(py, "python.exe")
    gp = os.path.join(WORK, "get-pip.py")
    urllib.request.urlretrieve(GET_PIP, gp)
    run([exe, gp, "--no-warn-script-location"])
    run([exe, "-m", "pip", "install", "--no-warn-script-location", "--prefer-binary", VIENEU])
    # tải mô hình + kiểm tra (đọc thử, clone thử) ngay trên Windows
    env = dict(os.environ, HF_HOME=os.path.join(APP, "mo-hinh"), PYTHONIOENCODING="utf-8", HF_HUB_DISABLE_SYMLINKS_WARNING="1")
    shutil.copy2(os.path.join(SRC, "kiem-tra.py"), APP)
    run([exe, "kiem-tra.py"], cwd=APP, env=env)
    os.remove(os.path.join(APP, "kiem-tra.py"))
    shutil.rmtree(os.path.join(APP, "giong-cua-toi"), ignore_errors=True)
    os.makedirs(os.path.join(APP, "giong-cua-toi"))
    # dọn bớt: bộ nhớ đệm pip, file .pyc
    for root, dirs, files in os.walk(APP):
        for d in list(dirs):
            if d == "__pycache__":
                shutil.rmtree(os.path.join(root, d), ignore_errors=True)
                dirs.remove(d)
    total = 0
    for root, _, files in os.walk(APP):
        for f in files:
            total += os.path.getsize(os.path.join(root, f))
    print(f"Kích thước gói: {total / 1048576:.0f} MB")
    for name in os.listdir(os.path.join(APP, "mo-hinh")):
        print("  mô hình:", name)
    if os.path.exists(OUT_ZIP):
        os.remove(OUT_ZIP)
    with zipfile.ZipFile(OUT_ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as zf:
        for root, _, files in os.walk(APP):
            for f in files:
                full = os.path.join(root, f)
                zf.write(full, os.path.relpath(full, WORK))
    print("Xong:", OUT_ZIP, round(os.path.getsize(OUT_ZIP) / 1048576), "MB")


if __name__ == "__main__":
    main()
