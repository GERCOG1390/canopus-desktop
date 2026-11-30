#!/usr/bin/env python3
"""Sidebar icons: EVE Online client window icons (res:/ui/texture/windowicons/<name>.png), the ones players know
from the Neocom. Downloaded from CCP's resource CDN the way src/main/icons.ts finds them (client build →
resfileindex → resources.eveonline.com) and turned into masks: white, with the icon's shading in the alpha
channel, so CSS can colour them with the theme (mask-image + currentColor).

    python3 tools/icons/fetch_window_icons.py      (needs Pillow)

EVE Online and its art are the property of CCP hf.
"""
import gzip, io, json, os, urllib.request
from PIL import Image, ImageChops, ImageOps

NAMES = ['charactersheet', 'evemail', 'fleet', 'shipscan', 'fitting', 'killreport', 'provinggrounds',
         'market', 'industry', 'map', 'theagency', 'settings', 'loudspeaker_icon']
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'renderer', 'src', 'assets', 'gameicons')
UA = {'User-Agent': 'Canopus build tool (https://github.com/GERCOG1390/canopus-desktop)'}


def get(url):
    b = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()
    return gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b


def main():
    build = json.loads(get('https://binaries.eveonline.com/eveclient_TQ.json'))['build']
    app = get(f'https://binaries.eveonline.com/eveonline_{build}.txt').decode()
    entry = next(l for l in app.splitlines() if l.startswith('app:/resfileindex.txt,'))
    index = {l.split(',')[0].lower(): l.split(',')[1] for l in get('https://binaries.eveonline.com/' + entry.split(',')[1]).decode().splitlines() if ',' in l}
    os.makedirs(OUT, exist_ok=True)
    for name in NAMES:
        im = Image.open(io.BytesIO(get('https://resources.eveonline.com/' + index[f'res:/ui/texture/windowicons/{name}.png']))).convert('RGBA')
        # Brightness carries the drawing (the icons are silver on transparent): keep it, as opacity, on white.
        lum = ImageOps.autocontrast(ImageOps.grayscale(im.convert('RGB')), cutoff=1)
        alpha = ImageChops.multiply(lum, im.split()[3])
        # Denser: the silver shading would read pale at sidebar size next to the line glyphs.
        alpha = alpha.point(lambda v: min(255, int(v * 1.7)))
        # Trim the empty margin the client icons carry, then centre on a square with a thin edge.
        box = alpha.point(lambda v: 255 if v > 24 else 0).getbbox() or (0, 0, *im.size)
        alpha = alpha.crop(box)
        side = int(max(alpha.size) * 1.08)
        square = Image.new('L', (side, side), 0)
        square.paste(alpha, ((side - alpha.width) // 2, (side - alpha.height) // 2))
        mask = Image.new('RGBA', square.size, (255, 255, 255, 0))
        mask.putalpha(square)
        mask = mask.resize((64, 64), Image.LANCZOS)
        mask.save(os.path.join(OUT, f'{name}.png'), optimize=True)
        print(f'{name}.png')


if __name__ == '__main__':
    main()
