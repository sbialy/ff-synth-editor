#!/usr/bin/env python3
"""Editor overlay on vendor/FIRMWARE.json: engines that arrive as runtime modules and that the pinned firmware tag does not know yet.

OXIDE (tracker-ce's tape oscillator through the psyn2plg shim, tracker-engines-os v1.6.1, published 2026-12-16) is an engine of a later firmware than the pin. The editor is still
pinned to tracker-ff 1.4.0, whose codec already reads and writes the wave file references (.patch field 101) and whose engine list takes a
plugin engine at run time (open::engineListAdd, as ALCO does). So the engine is added here, not by the tag: scripts/vendor.sh runs this after it
wrote FIRMWARE.json, and moving the pin to a tag that lists OXIDE makes this file unnecessary. Idempotent.
"""
import json
import os
import sys

OVERLAY = [{"name": "OXIDE", "id": "oxide", "stored": 25, "patchEngine": 145, "typeId": 145}]

path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "vendor", "FIRMWARE.json")
lines = open(path).read().split("\n")
out = []
for ln in lines:
    for key in ("engines", "releaseEngines"):
        if ln.startswith('  "%s": [' % key):
            names = json.loads(ln.strip().rstrip(",").split(": ", 1)[1])
            for o in OVERLAY:
                if o["name"] not in names:
                    names.append(o["name"])
            ln = '  "%s": %s,' % (key, json.dumps(names))
    if ln.startswith('  "unlisted": ['):
        rows = json.loads(ln.strip().rstrip(",").split(": ", 1)[1])
        for o in OVERLAY:
            if not any(u["name"] == o["name"] for u in rows):
                rows.append(o)
        ln = '  "unlisted": %s,' % json.dumps(rows)
    if ln.startswith('  "runtimeOnly"'):
        continue
    out.append(ln)
    if ln.startswith('  "unlisted": ['):
        # public engines the native host does not link: only the wasm host plays them
        out.append('  "runtimeOnly": %s,' % json.dumps([o["name"] for o in OVERLAY]))
open(path, "w").write("\n".join(out))
