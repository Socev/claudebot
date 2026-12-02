# -*- coding: utf-8 -*-
"""bijlage-filter.py (wv4501, 2-12-2026) — het strenge bijlagefilter van de meeleespod, op de pod, voor bijlagen die de werk-pc
uit de offline-cache van de nieuwe Outlook stuurt (pc → n8n /outlook-bijlage → pod POST /outlook-bijlage/filter → dit script).

Zelfde code als de meeleespod: meelees-bijlagen.py is een letterlijke kopie van meeleespod/meeleespod/bijlagen.py (toets
test/bijlage-filter.sh vergelijkt hem met de meeleespod-werkboom als die er is). pypdf 6.21.4 (zelfde hash als de meeleespod)
staat in BIJLAGE_FILTER_PYLIB (standaard /opt/data/bijlage-filter/pylib); pdftotext/pdfinfo uit poppler in het image.

Invoer (stdin, JSON): {"naam": str, "bytes_b64": str}. Uitvoer (stdout, JSON): {"door", "reden", "soort", "tekst", "sha256",
"filter"} — filter = eerste 12 hex van de sha256 van meelees-bijlagen.py. Bytes alleen in het geheugen; pdftotext krijgt een
bestand in een eigen map op /dev/shm (tmpfs; geen tmpfs = fout, nooit schijf) die na afloop weg is. Nooit iets naar stderr behalve een foutsoort.
"""
import base64
import hashlib
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import types
from pathlib import Path

HIER = Path(__file__).resolve().parent
BRON = HIER / "meelees-bijlagen.py"
PYLIB = os.environ.get("BIJLAGE_FILTER_PYLIB", "/opt/data/bijlage-filter/pylib")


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


def laad(werk):
    """Laadt meelees-bijlagen.py als meeleespod.bijlagen met een eigen instellingen-module (alleen WERK wordt gebruikt)."""
    if PYLIB and os.path.isdir(PYLIB) and PYLIB not in sys.path:
        sys.path.insert(0, PYLIB)
    pakket = types.ModuleType("meeleespod")
    pakket.__path__ = []
    inst = types.ModuleType("meeleespod.instellingen")
    inst.WERK = Path(werk)
    pakket.instellingen = inst
    sys.modules["meeleespod"] = pakket
    sys.modules["meeleespod.instellingen"] = inst
    spec = importlib.util.spec_from_file_location("meeleespod.bijlagen", str(BRON))
    mod = importlib.util.module_from_spec(spec)
    sys.modules["meeleespod.bijlagen"] = mod
    spec.loader.exec_module(mod)
    return mod


def main():
    filter_versie = hashlib.sha256(BRON.read_bytes()).hexdigest()[:12]
    try:
        d = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        naam = d.get("naam") if isinstance(d, dict) else None
        b64 = d.get("bytes_b64") if isinstance(d, dict) else None
        if not isinstance(naam, str) or not isinstance(b64, str):
            raise ValueError("vorm")
        inhoud = base64.b64decode(b64, validate=True)
    except Exception:
        sys.stdout.write(json.dumps({"door": False, "reden": "vorm", "soort": "onbekend", "tekst": "", "sha256": "",
                                     "filter": filter_versie}))
        return 0
    # review wv4501 MOET 2/3: alleen op tmpfs (/dev/shm), nooit terugvallen op schijf. De pod-route maakt de map zelf
    # (BIJLAGE_FILTER_WERK) en ruimt hem na afloop op, ook als dit proces op de time-out wordt gedood.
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
        mod = laad(werk)
        uit = mod.beoordeel(naam[:300], inhoud)
    finally:
        inhoud = None
        if eigen:
            shutil.rmtree(werk, ignore_errors=True)
    uit = {k: uit.get(k) for k in ("door", "reden", "soort", "tekst", "sha256")}
    uit["filter"] = filter_versie
    sys.stdout.write(json.dumps(uit, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:   # nooit inhoud of een melding met inhoud; alleen de soort
        sys.stderr.write("fout " + type(e).__name__ + "\n")
        sys.exit(3)
