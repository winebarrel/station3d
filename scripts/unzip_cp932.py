# ファイル名が CP932（Shift_JIS）の ZIP を展開する。macOS の unzip では文字化けして展開できないため。
# 使い方: python3 -I scripts/unzip_cp932.py <zip> <出力ディレクトリ>
import sys, zipfile, os
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src) as z:
    for info in z.infolist():
        name = info.filename
        if not (info.flag_bits & 0x800):
            name = name.encode("cp437").decode("cp932")
        if name.endswith("/"):
            continue
        out = os.path.normpath(os.path.join(dst, name))
        if not out.startswith(os.path.abspath(dst)):
            raise SystemExit(f"unsafe path: {name}")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with z.open(info) as r, open(out, "wb") as w:
            w.write(r.read())
