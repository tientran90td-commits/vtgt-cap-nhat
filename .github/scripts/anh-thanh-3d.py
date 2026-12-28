# Biến ảnh 2D thành mô hình 3D bằng Space công khai trên Hugging Face (Hunyuan3D-2 / TRELLIS)
import sys, os, shutil, json, traceback
from gradio_client import Client, handle_file
anh, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
SPACES = [x for x in os.environ.get('SPACES', '').split(',') if x] or ['trellis-community/TRELLIS', 'JeffreyXiang/TRELLIS', 'microsoft/TRELLIS.2', 'stabilityai/stable-point-aware-3d', 'tencent/Hunyuan3D-2.1', 'tencent/Hunyuan3D-2']
nhat = []
def gom(kq, ten):
    def duyet(x):
        if isinstance(x, (list, tuple)):
            for y in x: duyet(y)
        elif isinstance(x, dict):
            for y in x.values(): duyet(y)
        elif isinstance(x, str) and os.path.isfile(x):
            dst = os.path.join(out, ten + '-' + os.path.basename(x))
            shutil.copy(x, dst); nhat.append(dst); print('  file', dst, os.path.getsize(dst))
    duyet(kq)
for sp in SPACES:
    print('=====', sp, flush=True)
    try:
        c = Client(sp, verbose=False)
        api = c.view_api(print_info=False, return_format='dict')
        open(os.path.join(out, sp.replace('/', '_') + '-api.json'), 'w').write(json.dumps(api, indent=1, default=str))
        eps = api.get('named_endpoints', {})
        print(' endpoints:', list(eps))
        if '/image_to_3d' in eps:  # kiểu TRELLIS: phiên làm việc -> tạo 3D -> xuất GLB có màu
            try:
                if '/start_session' in eps: c.predict(api_name='/start_session')
                img = handle_file(anh)
                if '/preprocess_image' in eps:
                    img = handle_file(c.predict(img, api_name='/preprocess_image'))
                args = []
                for p in eps['/image_to_3d']['parameters']:
                    comp = (p.get('component') or '').lower()
                    if comp == 'image' and not args: args.append(img)
                    elif p.get('parameter_has_default'): args.append(p.get('parameter_default'))
                    else: args.append(None)
                print(' goi /image_to_3d', flush=True); kq = c.predict(*args, api_name='/image_to_3d'); print('  ->', str(kq)[:300])
                for ex in ['/extract_glb', '/extract_gaussian']:
                    if ex in eps:
                        a2 = [p.get('parameter_default') if p.get('parameter_has_default') else None for p in eps[ex]['parameters']]
                        a2 = [0.9 if (p.get('parameter_name') == 'mesh_simplify') else (2048 if p.get('parameter_name') == 'texture_size' else x) for p, x in zip(eps[ex]['parameters'], a2)]
                        print(' goi', ex, a2, flush=True); gom(c.predict(*a2, api_name=ex), sp.split('/')[-1] + ex.replace('/', '-')); break
            except Exception as e:
                print('  loi trellis', repr(e)[:800])
            if any(f.endswith('.glb') for f in nhat): break
            continue
        thu = [e for e in ['/generation_all', '/shape_generation', '/generation', '/generate', '/run', '/predict'] if e in eps]
        for ep in thu:
            args = []
            for p in eps[ep]['parameters']:
                comp = (p.get('component') or '').lower(); ten = (p.get('parameter_name') or p.get('label') or '').lower()
                if comp == 'image' and ('mv' not in ten) and not any(a for a in args if isinstance(a, dict)):
                    args.append(handle_file(anh))
                elif ten in ('octree_resolution',): args.append(384)
                elif ten in ('steps', 'num_steps'): args.append(30)
                elif ten in ('check_box_rembg',): args.append(True)
                elif p.get('parameter_has_default'): args.append(p.get('parameter_default'))
                else: args.append(None)
            print(' goi', ep, [type(a).__name__ for a in args], flush=True)
            try:
                kq = c.predict(*args, api_name=ep)
                gom(kq, sp.split('/')[-1] + ep.replace('/', '-'))
                if any(f.endswith(('.glb', '.obj')) for f in nhat): break
            except Exception as e:
                print('  loi', ep, repr(e)[:600])
        if any(('textured' in f.lower() or 'extract' in f.lower()) and f.endswith('.glb') for f in nhat): break
    except Exception:
        traceback.print_exc()
print('KET QUA', nhat)
