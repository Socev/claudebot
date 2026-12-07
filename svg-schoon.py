#!/usr/bin/env python3
# svg-schoon.py — wv4637 (OVIS Imagine "Naar SVG", 7-12-2026). Saneert een SVG die een beeldmodel (Unlimited SVG in ComfyUI) maakte.
#
# WAAROM. De SVG is modeluitvoer: hij kan <script>, on*-attributen, foreignObject, externe href/url() of een DOCTYPE met entiteiten
# bevatten (Codex-review wv4622 MOET 1). De app toont hem alleen als <img> (voert nooit script uit), maar de download moet ook schoon zijn.
#
# HOE. Echte XML-parser (expat), DOCTYPE/entiteiten/verwerkingsinstructies = weigeren. Daarna een NIEUWE boom: alleen elementen uit
# ELEMENTEN (SVG-naamruimte), alleen attributen uit ATTRIBUTEN (geen naamruimte, behalve xlink:href), href alleen '#id', url() alleen
# url(#id), style alleen bekende eigenschappen met een veilige waarde. Al het andere valt weg met zijn hele deelboom (metadata, script,
# foreignObject, image, a, style, title, desc, animatie). De uitvoer is zelf uitgeschreven en ge-escaped (geen doorgifte van ruwe tekst).
#
# GEBRUIK. stdin = SVG (bytes, ≤ MAX_IN); stdout = één JSON-regel {"ok": true, "svg": "...", "weg": {"elementen": n, "attributen": n}}
# of {"ok": false, "reden": "..."}. Exit 0 in beide gevallen; exit 2 alleen bij een interne fout. Draai met python3 -I.
import json
import re
import sys
import xml.parsers.expat

MAX_IN = 4 * 1024 * 1024
MAX_UIT = 4 * 1024 * 1024
MAX_DIEPTE = 64
MAX_ELEMENTEN = 60000
SVG_NS = 'http://www.w3.org/2000/svg'
XLINK_NS = 'http://www.w3.org/1999/xlink'

ELEMENTEN = {
    'svg', 'g', 'defs', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
    'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'marker',
    'filter', 'feGaussianBlur', 'feOffset', 'feBlend', 'feFlood', 'feComposite', 'feMerge', 'feMergeNode', 'feColorMatrix', 'feDropShadow',
}
# elementen waarvan de tekstinhoud blijft (de rest: alleen witruimte tussen elementen, en die laten we weg)
MET_TEKST = {'text', 'tspan'}

ATTRIBUTEN = {
    'id', 'class', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'fr', 'width', 'height', 'viewBox',
    'preserveAspectRatio', 'points', 'transform', 'pathLength', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust',
    'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
    'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'clip-path', 'clip-rule', 'mask', 'filter', 'color',
    'visibility', 'display', 'paint-order', 'vector-effect', 'shape-rendering', 'color-interpolation-filters',
    'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
    'baseline-shift', 'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode', 'white-space',
    'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'spreadMethod',
    'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits',
    'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'orient', 'marker-start', 'marker-mid', 'marker-end',
    'filterUnits', 'primitiveUnits', 'stdDeviation', 'in', 'in2', 'result', 'mode', 'operator', 'k1', 'k2', 'k3', 'k4', 'values', 'type',
    'flood-color', 'flood-opacity', 'style', 'href',
}
# attributen waarin url(...) mag (alleen url(#id)); in alle andere is url( verboden
URL_OK = {'fill', 'stroke', 'clip-path', 'mask', 'filter', 'marker-start', 'marker-mid', 'marker-end'}
STIJL = (ATTRIBUTEN - {'id', 'class', 'd', 'points', 'transform', 'viewBox', 'preserveAspectRatio', 'href', 'style', 'in', 'in2', 'result',
                       'values', 'type', 'mode', 'operator', 'k1', 'k2', 'k3', 'k4'})
URL_RE = re.compile(r'url\(', re.I)
URL_ID_RE = re.compile(r"""url\(\s*(['"]?)#[A-Za-z_][A-Za-z0-9_.:-]{0,120}\1\s*\)""", re.I)
HREF_RE = re.compile(r'^#[A-Za-z_][A-Za-z0-9_.:-]{0,120}$')
# backslash (CSS-escape: u\\72l( = url( ), @ (at-regels), < en >; functies alleen uit FUNCTIES (url apart: alleen url(#id))
VERBODEN_RE = re.compile(r'[\\@<>]')
FUNCTIE_RE = re.compile(r'([A-Za-z_-][A-Za-z0-9_-]*)?\s*\(')
FUNCTIES = {'rgb', 'rgba', 'hsl', 'hsla', 'translate', 'translatex', 'translatey', 'rotate', 'scale', 'scalex', 'scaley', 'matrix', 'skewx', 'skewy'}
NAAM_RE = re.compile(r'^[A-Za-z][A-Za-z0-9-]{0,40}$')


class Weiger(Exception):
    pass


def waarde_ok(naam, w):
    if len(w) > 1_000_000:
        return False
    if naam in ('d', 'points'):
        return re.fullmatch(r'[0-9eE.,+\- \t\r\nMmZzLlHhVvCcSsQqTtAa]*', w) is not None
    if naam == 'href':
        return HREF_RE.match(w) is not None
    if VERBODEN_RE.search(w):
        return False
    rest = w
    if URL_RE.search(w):
        if naam not in URL_OK:
            return False
        rest = URL_ID_RE.sub('', w)
        if URL_RE.search(rest):
            return False
    for m in FUNCTIE_RE.finditer(rest):
        if (m.group(1) or '').lower() not in FUNCTIES:
            return False
    return True


def stijl_schoon(w):
    uit = []
    for deel in w.split(';'):
        if not deel.strip():
            continue
        if ':' not in deel:
            continue
        k, v = deel.split(':', 1)
        k = k.strip().lower()
        v = v.strip()
        if k not in STIJL or not v or '!' in v or '/*' in v or '{' in v or '}' in v:
            continue
        if not waarde_ok(k, v):
            continue
        uit.append(k + ':' + v)
    return ';'.join(uit)


def esc(t, attr):
    t = t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    if attr:
        t = t.replace('"', '&quot;').replace('\n', '&#10;').replace('\r', '&#13;').replace('\t', '&#9;')
    return t


def schoon(data):
    if len(data) > MAX_IN:
        raise Weiger('de SVG is te groot')
    p = xml.parsers.expat.ParserCreate(namespace_separator=' ')
    p.SetParamEntityParsing(xml.parsers.expat.XML_PARAM_ENTITY_PARSING_NEVER)

    def weiger_doctype(*a):
        raise Weiger('de SVG heeft een DOCTYPE')

    def weiger_entiteit(*a):
        raise Weiger('de SVG verwijst naar een entiteit')

    def weiger_pi(*a):
        raise Weiger('de SVG heeft een verwerkingsinstructie')

    p.StartDoctypeDeclHandler = weiger_doctype
    p.EntityDeclHandler = weiger_entiteit
    p.UnparsedEntityDeclHandler = weiger_entiteit
    p.ExternalEntityRefHandler = weiger_entiteit
    p.SkippedEntityHandler = weiger_entiteit
    p.ProcessingInstructionHandler = weiger_pi

    stapel = []        # per open element: (naam of None als weggegooid, houd_tekst)
    uit = []
    tel = {'elementen': 0, 'attributen': 0, 'n': 0}
    wortel = {'gezien': False}

    def start(naam, attrs):
        tel['n'] += 1
        if tel['n'] > MAX_ELEMENTEN:
            raise Weiger('de SVG heeft te veel elementen')
        if len(stapel) >= MAX_DIEPTE:
            raise Weiger('de SVG is te diep genest')
        ns, _, lokaal = naam.rpartition(' ')
        if not stapel:
            if wortel['gezien']:
                raise Weiger('meer dan één wortel')
            wortel['gezien'] = True
            if ns != SVG_NS or lokaal != 'svg':
                raise Weiger('de wortel is geen SVG')
        ouder_weg = bool(stapel) and stapel[-1][0] is None
        if ouder_weg or ns != SVG_NS or lokaal not in ELEMENTEN:
            if not ouder_weg:
                tel['elementen'] += 1
            stapel.append((None, False))
            return
        delen = ['<' + lokaal]
        if not stapel:
            delen.append(' xmlns="' + SVG_NS + '"')
        gezien = set()   # review Codex ZOU 2: href en xlink:href worden allebei 'href'; elke naam één keer (de eerste telt)
        for a, w in attrs.items():
            ans, _, al = a.rpartition(' ')
            if ans == XLINK_NS and al == 'href':
                al = 'href'
            elif ans:
                tel['attributen'] += 1
                continue
            if al not in ATTRIBUTEN or not NAAM_RE.match(al):
                tel['attributen'] += 1
                continue
            if al == 'href' and lokaal not in ('use', 'linearGradient', 'radialGradient', 'pattern', 'filter'):
                tel['attributen'] += 1
                continue
            if al == 'style':
                w2 = stijl_schoon(w)
                if w2 != w.strip().rstrip(';'):
                    tel['attributen'] += 1
                if not w2:
                    continue
                w = w2
            elif not waarde_ok(al, w):
                tel['attributen'] += 1
                continue
            if al in gezien:
                tel['attributen'] += 1
                continue
            gezien.add(al)
            delen.append(' ' + al + '="' + esc(w, True) + '"')
        delen.append('>')
        uit.append(''.join(delen))
        stapel.append((lokaal, lokaal in MET_TEKST))

    def eind(naam):
        lokaal, _ = stapel.pop()
        if lokaal is not None:
            uit.append('</' + lokaal + '>')

    def tekst(t):
        if stapel and stapel[-1][0] is not None and stapel[-1][1]:
            uit.append(esc(t, False))

    p.StartElementHandler = start
    p.EndElementHandler = eind
    p.CharacterDataHandler = tekst
    try:
        p.Parse(data, True)
    except xml.parsers.expat.ExpatError:
        raise Weiger('de SVG is geen geldige XML')
    if not wortel['gezien'] or stapel:
        raise Weiger('de SVG is onvolledig')
    svg = ''.join(uit)
    # lege paren <x></x> → <x/> (kleiner, zelfde betekenis)
    svg = re.sub(r'<([A-Za-z]+)((?: [A-Za-z:-]+="[^"]*")*)></\1>', r'<\1\2/>', svg)
    if len(svg.encode('utf-8')) > MAX_UIT:
        raise Weiger('de geschoonde SVG is te groot')
    return svg, {'elementen': tel['elementen'], 'attributen': tel['attributen']}


def main():
    data = sys.stdin.buffer.read(MAX_IN + 1)
    try:
        svg, weg = schoon(data)
        out = {'ok': True, 'svg': svg, 'weg': weg}
    except Weiger as e:
        out = {'ok': False, 'reden': str(e)}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
    sys.stdout.write('\n')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.stdout.write(json.dumps({'ok': False, 'reden': 'interne fout bij het schoonmaken'}) + '\n')
        sys.exit(2)
