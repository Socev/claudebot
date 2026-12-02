# -*- coding: utf-8 -*-
"""bijlage-filter.py (wv4501, 2-12-2026; wv4516 lezer zonder inhoudsfilter) — leest een bijlage die de werk-pc uit de offline-cache
van de nieuwe Outlook stuurt (pc → n8n /outlook-bijlage → pod POST /outlook-bijlage/filter → dit script).

wv4516 (David 2-12-2026: "nooit filteren", een van zijn basisregels): dit was het strenge meeleespod-filter (scan/foto-pdf, weinig
tekst, te lang, formulier, opmerkingen = weigeren). Nu alleen nog technisch: een echt pdf/docx/xlsx/jpg/png-bestand (op de eerste
bytes), niet leeg, <= 11 MB. Al het andere gaat door; een scan of foto heeft hier geen tekst en OVIS Intake leest hem zelf (OCR),
zoals een gescande bijlage uit Gmail. Een patiëntkenmerk wordt in Intake een label (mogelijk medisch), geen weigering. De tekst die
dit script teruggeeft is alleen voor n8n (sleutelcontrole en de injectiedetector Jev), niet de inhoud die in de Brain komt.

Invoer (stdin, JSON): {"naam": str, "bytes_b64": str}. Uitvoer (stdout, JSON): {"door", "reden", "soort", "tekst", "sha256", "filter"};
filter = eerste 12 hex van de sha256 van dit script. Bytes alleen in het geheugen; pdftotext krijgt een bestand in een eigen map op
/dev/shm (tmpfs; geen tmpfs = fout, nooit schijf) die na afloop weg is. Nooit iets naar stderr behalve een foutsoort.
"""
import base64
import hashlib
import html
import io
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path

MAX_BYTES = 11 * 1024 * 1024
MAX_TEKST = 200_000                 # tekens terug naar n8n (de pod-route leest hooguit 2 MB uitvoer)
MAX_OFFICE_TOTAAL = 100 * 1024 * 1024
MAX_OFFICE_DEEL = 20 * 1024 * 1024
MAX_PDF_UIT = 4 * MAX_TEKST      # bytes pdftotext-uitvoer die we hooguit lezen (UTF-8: <= 4 bytes per teken)
SOORTEN = ("pdf", "docx", "xlsx", "jpg", "png")


def op_tmpfs(pad):
    """Review wv4501 ronde 2 MOET 2: het bestandssysteemtype van de werkmap zelf (langste koppelpunt uit /proc/self/mounts)."""
    echt = os.path.realpath(pad)
    beste, soort = "", ""
    try:
        with open("/proc/self/mounts", encoding="utf-8") as f:
            for regel in f:
                d = regel.split()
                if len(d) < 3:
                    continue
                mp = d[1].replace("\\040", " ")
                if (echt == mp or echt.startswith(mp.rstrip("/") + "/")) and len(mp) > len(beste):
                    beste, soort = mp, d[2]
    except OSError:
        return False
    return soort == "tmpfs"


def soort_uit_inhoud(b):
    """Het soort bestand uit de eerste bytes (niet uit de naam)."""
    if b[:5] == b"%PDF-":
        return "pdf"
    if b[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(b)) as z:
                namen = set(z.namelist())
        except Exception:
            return "onbekend"
        if "word/document.xml" in namen:
            return "docx"
        if "xl/workbook.xml" in namen:
            return "xlsx"
        return "zip"
    if b[:3] == b"\xff\xd8\xff":
        return "jpg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    return "onbekend"


def pdf_tekst(b, werk):
    pad = Path(werk) / ("b-%s.pdf" % secrets.token_hex(8))
    fd = os.open(pad, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(b)
        # review wv4516 MOET 3: de uitvoer begrensd lezen (een kleine pdf kan enorm veel tekst uitpakken); daarboven stoppen
        k = subprocess.Popen(["pdftotext", "-q", "-enc", "UTF-8", "-layout", str(pad), "-"], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        delen, n, eind = [], 0, time.monotonic() + 60
        wekker = threading.Timer(60, k.kill)   # een read die blijft hangen breekt ook af
        wekker.start()
        try:
            while n < MAX_PDF_UIT and time.monotonic() < eind:
                c = k.stdout.read1(65536)
                if not c:
                    break
                delen.append(c)
                n += len(c)
        finally:
            wekker.cancel()
            if k.poll() is None:
                k.kill()
            k.stdout.close()
            k.wait()
        return b"".join(delen)[:MAX_PDF_UIT].decode("utf-8", "replace")
    finally:
        try:
            pad.unlink()
        except OSError:
            pass


def _xml_tekst(ruw):
    # OOXML is UTF-8 of UTF-16 (met BOM); tekenreferenties (&#119; &#x77;) en entiteiten worden gedecodeerd (review wv4516 ronde 2)
    if ruw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        t = ruw.decode("utf-16", "replace")
    else:
        t = ruw.decode("utf-8-sig", "replace")
    t = re.sub(r"</w:p>|</a:p>|<w:br\s*/>|</row>|<w:tab\s*/>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = html.unescape(t)
    return re.sub(r"[ \t]{2,}", " ", t)


def office_tekst(b, soort):
    """Tekst uit de XML-delen (Word: document, kop- en voetteksten; Excel: gedeelde teksten en bladen). Geen filter: alleen lezen."""
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        infos = [i for i in z.infolist() if not i.is_dir()]
        if sum(i.file_size for i in infos) > MAX_OFFICE_TOTAAL:
            return ""
        if soort == "docx":
            delen = [i for i in infos if re.fullmatch(r"word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml", i.filename)]
        else:
            delen = [i for i in infos if i.filename == "xl/sharedStrings.xml" or re.fullmatch(r"xl/worksheets/sheet\d+\.xml", i.filename)]
        uit, n = [], 0
        for i in sorted(delen, key=lambda x: x.filename):
            if i.file_size > MAX_OFFICE_DEEL:
                continue
            t = _xml_tekst(z.read(i))
            uit.append(t)
            n += len(t)
            if n > MAX_TEKST:
                break
        return "\n".join(x.strip() for x in uit if x.strip())


def lees(inhoud, werk):
    sha = hashlib.sha256(inhoud).hexdigest() if inhoud else ""
    if not inhoud:
        return {"door": False, "reden": "leeg", "soort": "onbekend", "tekst": "", "sha256": ""}
    if len(inhoud) > MAX_BYTES:
        return {"door": False, "reden": "te_groot", "soort": "onbekend", "tekst": "", "sha256": ""}
    soort = soort_uit_inhoud(inhoud)
    if soort not in SOORTEN:
        return {"door": False, "reden": "formaat_niet_toegestaan", "soort": soort, "tekst": "", "sha256": ""}
    tekst = ""
    try:
        if soort == "pdf":
            tekst = pdf_tekst(inhoud, werk)
        elif soort in ("docx", "xlsx"):
            tekst = office_tekst(inhoud, soort)
    except Exception:
        tekst = ""   # niet te lezen is geen weigering: Intake probeert het zelf (OCR) en David ziet het stuk
    tekst = tekst.replace("\x00", "")[:MAX_TEKST]
    return {"door": True, "reden": "gelezen" if tekst.strip() else "zonder_tekst", "soort": soort, "tekst": tekst, "sha256": sha}


def main():
    filter_versie = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()[:12]
    try:
        d = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        naam = d.get("naam") if isinstance(d, dict) else None
        b64 = d.get("bytes_b64") if isinstance(d, dict) else None
        if not isinstance(naam, str) or not isinstance(b64, str):
            raise ValueError("vorm")
        inhoud = base64.b64decode(b64, validate=True)
    except Exception:
        sys.stdout.write(json.dumps({"door": False, "reden": "vorm", "soort": "onbekend", "tekst": "", "sha256": "", "filter": filter_versie}))
        return 0
    # alleen op tmpfs (/dev/shm), nooit terugvallen op schijf. De pod-route maakt de map zelf (BIJLAGE_FILTER_WERK) en ruimt hem
    # na afloop op, ook als dit proces op de time-out wordt gedood.
    werk = os.environ.get("BIJLAGE_FILTER_WERK") or ""
    eigen = not werk
    if eigen:
        if not (os.path.isdir("/dev/shm") and os.access("/dev/shm", os.W_OK) and op_tmpfs("/dev/shm")):
            raise RuntimeError("geen tmpfs")
        werk = tempfile.mkdtemp(prefix="bijlfilter-", dir="/dev/shm")
    if not op_tmpfs(werk):
        raise RuntimeError("werkmap niet op tmpfs")
    try:
        os.chmod(werk, 0o700)
        uit = lees(inhoud, werk)
    finally:
        inhoud = None
        if eigen:
            shutil.rmtree(werk, ignore_errors=True)
    uit["filter"] = filter_versie
    sys.stdout.write(json.dumps(uit, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # nooit inhoud of een melding met inhoud; alleen de soort
        sys.stderr.write("fout " + type(e).__name__ + "\n")
        sys.exit(3)
