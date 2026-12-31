#!/usr/bin/env python3
"""The text to paste into itch.io: python3 itch/build.py [demo] [0.7.0]

description.html has parts between <!-- name --> and <!-- /name -->. Without its name here, such a part is left out:
demo once the browser demo is on the page, 0.7.0 once that version is out."""
import os, re, sys
text = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "description.html"), encoding="utf-8").read()
parts = set(re.findall(r"<!-- ([\w.]+) -->", text))
if set(sys.argv[1:]) - parts: sys.exit(f"there is only: {', '.join(sorted(parts))}")
for p in parts:
    text = re.sub(rf"[ \t]*<!-- {re.escape(p)} -->\n(.*?)[ \t]*<!-- /{re.escape(p)} -->\n", (lambda m: m[1]) if p in sys.argv[1:] else "", text, flags=re.S)
assert "<!--" not in text
sys.stdout.write(text)
