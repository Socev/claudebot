#!/usr/bin/env python3
# invoer-pdf.py (wv5347): foto's tot één pdf met bladzijden, voor de Brain. Aanroep: python3 -I invoer-pdf.py <doel.pdf> <grens in bytes> <foto> [<foto> ...]
# Eerst zonder verlies: de JPEG's van de camera gaan ongewijzigd de pdf in. Wat geen gewone JPEG is, wordt er een; past het geheel niet, dan alles kleiner
# (nog ruim scherp genoeg om te lezen). stdout: JSON {heel: ja of nee, bladzijden, mist: [volgnummers die niet te openen zijn]}. Exit 3 = geen enkele foto te openen.
import io
import json
import os
import resource
import sys
import warnings

import img2pdf
from PIL import Image, ImageOps

A4 = (img2pdf.mm_to_pt(210), img2pdf.mm_to_pt(297))


def jpeg(pad, lang, kwaliteit):
    im = ImageOps.exif_transpose(Image.open(pad))
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        wit = Image.new('RGB', im.size, (255, 255, 255))
        wit.paste(im, mask=im.getchannel('A'))
        im = wit
    im = im.convert('RGB')
    if lang:
        im.thumbnail((lang, lang), Image.Resampling.LANCZOS)
    uit = io.BytesIO()
    im.save(uit, 'JPEG', quality=kwaliteit, optimize=True)
    return uit.getvalue()


def pdf(bladen):
    return img2pdf.convert(bladen, layout_fun=img2pdf.get_layout_fun(A4, None, None, img2pdf.FitMode.into, True), rotation=img2pdf.Rotation.ifvalid)


def main():
    resource.setrlimit(resource.RLIMIT_AS, (4 << 30, 4 << 30))
    resource.setrlimit(resource.RLIMIT_CPU, (240, 240))
    Image.MAX_IMAGE_PIXELS = 220_000_000
    warnings.simplefilter('error', Image.DecompressionBombWarning)
    doel, grens, fotos = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
    mist, goed, gewoon = [], [], []
    for i, f in enumerate(fotos):
        try:
            with Image.open(f) as im:
                im.load()
                gewoon.append(im.format == 'JPEG' and im.mode in ('RGB', 'L'))
            goed.append(f)
        except Exception:
            mist.append(i + 1)
    if not goed:
        sys.exit(3)
    heel, uit = True, None
    if sum(os.path.getsize(f) for f in goed) < grens * 1.2:
        try:
            uit = pdf([open(f, 'rb').read() if g else jpeg(f, None, 92) for f, g in zip(goed, gewoon)])
        except Exception as e:
            sys.stderr.write(type(e).__name__)
    if uit is None or len(uit) > grens:
        heel = False
        for lang, kwaliteit in ((3200, 86), (2600, 82), (2000, 75), (1600, 60)):
            uit = pdf([jpeg(f, lang, kwaliteit) for f in goed])
            if len(uit) <= grens:
                break
        else:
            sys.exit(4)
    with open(doel, 'wb') as d:
        d.write(uit)
        d.flush()
        os.fsync(d.fileno())
    print(json.dumps({'heel': heel and all(gewoon) and not mist, 'bladzijden': len(goed), 'mist': mist}))


main()
