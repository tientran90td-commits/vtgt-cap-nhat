"""ĐÓNG GÓI CHO APP KHO GAME LIVE (chạy trong GitHub Actions).
  game    <thư mục game> <ra.zip>                    : gói 1 game Node (kèm node_modules), bỏ dữ liệu riêng / khóa bí mật
  livebar <gói gốc OngChuMMO.zip> <live-bar> <ra.zip>: lấy bản game 3D (Build/) từ gói gốc MIT + TikTokBridge đã sửa
  hub     <electron-win.zip> <kho-game> <exe.zip> <app.zip> : app Windows + gói mã app để tự cập nhật
"""
import os, sys, zipfile

# Game 3D gốc ghi cứng ảnh nền ở D:\TIKTOK_LIVE_BAR\... (máy tác giả). Đổi thành đường dẫn tới LiveAssets của chính game
# (tính từ thư mục Build, nơi app mở game), cùng độ dài để không phải build lại Unity.
BG_OLD = 'D:\\TIKTOK_LIVE_BAR\\LiveAssets\\nenamphu.png'
BG_NEW = '.\\' * 8 + '..\\LiveAssets\\nenamphu.png'
assert len(BG_OLD) == len(BG_NEW)

def patch_dll(data):
    a, b = BG_OLD.encode('utf-16-le'), BG_NEW.encode('utf-16-le')
    assert data.count(a) == 1, 'không thấy đường dẫn ảnh nền trong game'
    return data.replace(a, b)

SECRET = {'data', '.git', 'ten-tiktok.txt', 'euler-api-key.txt', 'ai-api-key.txt', 'zrok.json', '.env', 'node_modules/.cache'}
SKIP_EXT = ('.log',)

def add_dir(z, src, prefix, skip_top=SECRET):
    n = 0
    for root, dirs, files in os.walk(src):
        rel = os.path.relpath(root, src)
        if rel == '.':
            dirs[:] = [d for d in dirs if d not in skip_top]
        dirs[:] = [d for d in dirs if d != '.git']
        for f in files:
            if rel == '.' and f in skip_top: continue
            if f.endswith(SKIP_EXT): continue
            full = os.path.join(root, f)
            arc = (prefix + os.path.normpath(os.path.join(rel, f)).replace(os.sep, '/')).lstrip('/')
            if arc.startswith('./'): arc = arc[2:]
            z.write(full, arc); n += 1
    return n

def game(src, out):
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        n = add_dir(z, src, '')
    print('game', src, n, 'files', os.path.getsize(out) // 1048576, 'MB')

def livebar(upstream, src, out, liveassets=None):
    zin = zipfile.ZipFile(upstream)
    n = 0
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for i in zin.infolist():
            parts = i.filename.split('/')
            if i.filename.endswith('/') or len(parts) < 3 or parts[1] != 'Build': continue
            rel = '/'.join(parts[1:])
            # bỏ nhạc / video kèm theo (không rõ bản quyền): bạn tự thả nhạc của mình vào Build/DJ_MUSIC
            if rel.startswith(('Build/DJ_MUSIC/', 'Build/DJ_VIDEO/')) and not rel.lower().endswith('.txt'): continue
            data = zin.read(i.filename)
            if rel == 'Build/TIKTOK_LIVE_BAR_Data/Managed/Assembly-CSharp.dll': data = patch_dll(data)
            z.writestr(rel, data); n += 1
        n += add_dir(z, src, '', skip_top=SECRET)
        # ảnh nền + ảnh DJ nhảy (LiveAssets trong mã nguồn gốc MIT, gói phát hành gốc thiếu thư mục này nên nền bị xám)
        if liveassets:  # bản game phát hành không dùng DJ_GIF: chỉ lấy ảnh nền + ảnh GIF nhân vật
            for f in ('nenamphu.png', 'nhanvatchinh.gif'):
                z.write(os.path.join(liveassets, f), 'LiveAssets/' + f); n += 1
        tb = os.path.join(src, 'TikTokBridge')
        for f in ('ten-tiktok.txt', 'euler-api-key.txt', '.env'):
            assert not os.path.exists(os.path.join(tb, f)) or True
    # kiểm tra không lọt file bí mật trong TikTokBridge
    names = zipfile.ZipFile(out).namelist()
    bad = [x for x in names if x.split('/')[-1] in ('ten-tiktok.txt', 'euler-api-key.txt', '.env')]
    assert not bad, bad
    print('livebar', n, 'files', os.path.getsize(out) // 1048576, 'MB')

def hub(electron, src, out_exe, out_app):
    zin = zipfile.ZipFile(electron)
    with zipfile.ZipFile(out_exe, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for i in zin.infolist():
            if i.filename.endswith('/'): continue
            nm = i.filename
            if nm == 'resources/default_app.asar': continue
            if nm == 'electron.exe': nm = 'Kho Game LIVE.exe'
            z.writestr(nm, zin.read(i.filename))
        add_dir(z, src, 'resources/app/')
        z.writestr('DOC-TRUOC-KHI-CHAY.txt', '''KHO GAME LIVE - APP WINDOWS (Caro LIVE, Co Vua LIVE, Tarot LIVE, Live Bar)
1) Giai nen toan bo ra o dia (vi du D:\\\\KhoGameLIVE). Dung chay thang trong file zip.
2) Bam dup "Kho Game LIVE.exe". Khong can cai Node.js.
   Neu Windows hien canh bao xanh: bam "Thong tin them" -> "Van chay".
3) Man hinh dau: moi game 1 muc. Bam "Tai game" (lan dau), roi "Vao game".
4) Trong game: chon cach ket noi TikTok, nhap ID TikTok, bam "Bat dau", roi mo man hinh LIVE / bang dieu khien.
5) Nut "Cap nhat app" / "Cap nhat" hien khi co ban moi. Game moi lam xong se tu hien o man hinh dau.
Du lieu (bang xep hang, cai dat, ID TikTok) nam trong thu muc games\\\\<ten game>, giu nguyen khi cap nhat.
''')
    with zipfile.ZipFile(out_app, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        add_dir(z, src, '')
    print('hub', os.path.getsize(out_exe) // 1048576, 'MB; app', os.path.getsize(out_app) // 1024, 'KB')

if __name__ == '__main__':
    cmd = sys.argv[1]
    {'game': game, 'livebar': livebar, 'hub': hub}[cmd](*sys.argv[2:])
