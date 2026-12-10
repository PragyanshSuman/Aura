#!/usr/bin/env python3
"""Starts Aura on http://localhost:8090.

Aura's server is now server/node.js: the same code that runs Aura on Cloudflare, so what you
test here is exactly what goes live. This file is kept so `python serve.py` still works; it
just starts that server (you need Node.js 22.13 or later). Same arguments as before:

    python serve.py [port] [--host 0.0.0.0]

Accounts from the earlier Python server (aura-data/aura.db) move over by themselves the first
time it starts.
"""
import os
import shutil
import subprocess
import sys

node = shutil.which("node")
if not node:
    sys.exit("Aura's server needs Node.js 22.13 or later (https://nodejs.org). Then run: npm start")
os.chdir(os.path.dirname(os.path.abspath(__file__)))
try:
    sys.exit(subprocess.call([node, "server/node.js", *sys.argv[1:]]))
except KeyboardInterrupt:
    pass
