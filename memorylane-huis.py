#!/usr/bin/env python3
# memorylane-huis.py (wv5074): alle omslagen van MemoryLane klein op één plaat, voor memorylane-huis.js.
# Aanroep: python3 -I memorylane-huis.py <max_bytes>. stdin: per beeld 4 bytes lengte (big endian) + bytes. stdout: 4 bytes lengte, JSON
# {breed, hoog, q, vakken: [[x,y,w,h] of null per beeld]}, daarna de webp. Niets op schijf, nooit beeldinhoud in een foutmelding.
# Lange kant 128 px (niet vergroten), rijen op hoogte, even plekken, en 2 px rand die de eigen kleur doortrekt: verkleinen en de
# kleurhalvering van webp trekken dan geen kleur van de buurfoto naar binnen.
import io
import json
import resource
import struct
import sys
import warnings

from PIL import Image, ImageOps

LANG, RAND, BREED, MAX_HOOG = 128, 2, 2048, 4096


def leg(maten, breed):
    """rijen op aflopende hoogte -> ([(x, y)], gebruikte breedte, hoogte)"""
    plek, x, y, rij, wijd = [None] * len(maten), 0, 0, 0, 0
    for i in sorted((i for i, m in enumerate(maten) if m), key=lambda i: (-maten[i][1], -maten[i][0], i)):
        b, h = (v + v % 2 + 2 * RAND for v in maten[i])
        if x + b > breed:
            x, y, rij = 0, y + rij, 0
        plek[i] = (x + RAND, y + RAND)
        x, rij, wijd = x + b, max(rij, h), max(wijd, x + b)
    return plek, wijd, y + rij


def main():
    resource.setrlimit(resource.RLIMIT_AS, (2 << 30, 2 << 30))
    resource.setrlimit(resource.RLIMIT_CPU, (90, 90))
    Image.MAX_IMAGE_PIXELS = 20_000_000
    warnings.simplefilter('error', Image.DecompressionBombWarning)
    max_bytes, inn, beelden = int(sys.argv[1]), sys.stdin.buffer, []
    while True:
        kop = inn.read(4)
        if len(kop) < 4:
            break
        ruw = inn.read(struct.unpack('>I', kop)[0])
        try:
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(ruw), formats=['JPEG', 'WEBP', 'PNG'])).convert('RGB')
            im.thumbnail((LANG, LANG), Image.Resampling.LANCZOS)
            beelden.append(im)
        except Exception:
            beelden.append(None)
    maten = [im.size if im else None for im in beelden]
    if not any(maten):
        sys.exit(3)
    breed = BREED
    plek, wijd, hoog = leg(maten, breed)
    if hoog > MAX_HOOG:
        plek, wijd, hoog = leg(maten, MAX_HOOG)
    vel = Image.new('RGB', (wijd, hoog), (128, 128, 128))
    for im, p in zip(beelden, plek):
        if im:
            b, h = im.size
            for r in ((0, 0, 1, h, -RAND, 0, RAND, h), (b - 1, 0, b, h, b, 0, RAND + b % 2, h)):
                vel.paste(im.crop(r[:4]).resize((r[6], r[7])), (p[0] + r[4], p[1] + r[5]))
            vel.paste(im, p)
            onder = vel.crop((p[0] - RAND, p[1] + h - 1, p[0] + b + RAND, p[1] + h))
            vel.paste(onder.resize((b + 2 * RAND, RAND + h % 2)), (p[0] - RAND, p[1] + h))
            boven = vel.crop((p[0] - RAND, p[1], p[0] + b + RAND, p[1] + 1))
            vel.paste(boven.resize((b + 2 * RAND, RAND)), (p[0] - RAND, p[1] - RAND))
    for q in (72, 66, 60, 54, 48, 40, 30):
        uit = io.BytesIO()
        vel.save(uit, 'WEBP', quality=q, method=4)
        if uit.tell() <= max_bytes:
            break
    else:
        sys.exit(4)
    j = json.dumps({'breed': wijd, 'hoog': hoog, 'q': q, 'vakken': [[p[0], p[1], m[0], m[1]] if m else None for p, m in zip(plek, maten)]}).encode()
    o = sys.stdout.buffer
    o.write(struct.pack('>I', len(j)) + j + uit.getvalue())
    o.flush()


main()
