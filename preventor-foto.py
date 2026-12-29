#!/usr/bin/env python3
# preventor-foto.py (wv5321): één foto klein maken voor het model en het scherm, en het moment van de opname lezen.
# Aanroep: python3 -I preventor-foto.py <bron> <doel.jpg>. stdout: JSON {breed, hoog, genomen} ; genomen = "JJJJ-MM-DDTHH:MM:SS" (plaatselijke tijd van
# het toestel) of null. Het origineel blijft onaangeroerd. De kleine versie krijgt geen exif (dus geen gps) mee. Exit 3 = geen leesbare foto.
import json
import os
import re
import resource
import sys
import warnings

from PIL import Image, ImageOps

MAX = 480_000
LANG = 2000   # klein genoeg voor het model, groot genoeg voor de letters op een etiket


def main():
    resource.setrlimit(resource.RLIMIT_AS, (3 << 30, 3 << 30))
    resource.setrlimit(resource.RLIMIT_CPU, (60, 60))
    Image.MAX_IMAGE_PIXELS = 120_000_000
    warnings.simplefilter('error', Image.DecompressionBombWarning)
    try:
        im = Image.open(sys.argv[1])
        ex = im.getexif()
        ruw = str(ex.get_ifd(0x8769).get(36867) or ex.get(306) or '')
        im.draft('RGB', (LANG, LANG))
        im = ImageOps.exif_transpose(im)
        if im.mode in ('RGBA', 'LA', 'P'):
            im = im.convert('RGBA')
            wit = Image.new('RGB', im.size, (255, 255, 255))
            wit.paste(im, mask=im.getchannel('A'))
            im = wit
        im = im.convert('RGB')
        im.thumbnail((LANG, LANG), Image.Resampling.LANCZOS)
        im.info.pop('exif', None)
        for q in (88, 80, 72, 60, 45):   # onder 480 kB laat het programma de foto met rust; daarboven perst het hem zelf nog eens samen (gemeten 29-12)
            im.save(sys.argv[2], 'JPEG', quality=q, optimize=True)
            if os.path.getsize(sys.argv[2]) <= MAX:
                break
    except Exception as e:
        sys.stderr.write(type(e).__name__)
        sys.exit(3)
    m = re.match(r'(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)', ruw)
    print(json.dumps({'breed': im.width, 'hoog': im.height, 'genomen': '%s-%s-%sT%s' % m.groups() if m else None}))


main()
