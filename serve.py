#!/usr/bin/env python3
"""Serve Aura on http://localhost:8090.

Aura is plain HTML, CSS and JavaScript, so any static web server works. This one adds two small
helpers for the free classics, because Project Gutenberg doesn't let other websites download
its books directly from the browser:

  /proxy/gutenberg/<id>        the book's EPUB from gutenberg.org
  /proxy/gutendex?search=...   catalogue search through gutendex.com

Usage:  python serve.py [port]
"""
import http.server
import socketserver
import sys
import urllib.parse
import urllib.request

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
AGENT = "Aura-Web/1.0 (+local reader)"
TYPES = {
    ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html",
    ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
    ".png": "image/png", ".ttf": "font/ttf", ".pfb": "application/octet-stream", ".bcmap": "application/octet-stream",
    ".wasm": "application/wasm", ".gz": "application/gzip",
}


def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.headers.get("Content-Type", "application/octet-stream")


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path)
        if path.path.startswith("/proxy/gutenberg/"):
            book = path.path.rsplit("/", 1)[-1]
            if not book.isdigit():
                return self.send_error(400, "Not a Project Gutenberg book number")
            for url in (f"https://www.gutenberg.org/cache/epub/{book}/pg{book}-images.epub",
                        f"https://www.gutenberg.org/ebooks/{book}.epub3.images",
                        f"https://www.gutenberg.org/ebooks/{book}.epub.images"):
                try:
                    data, kind = fetch(url)
                    if "html" in kind:
                        continue
                    return self.reply(data, "application/epub+zip")
                except Exception:
                    continue
            return self.send_error(502, "Project Gutenberg didn't send the book")
        if path.path == "/proxy/gutendex":
            query = urllib.parse.parse_qs(path.query).get("search", [""])[0][:120]
            try:
                data, kind = fetch("https://gutendex.com/books/?search=" + urllib.parse.quote(query), timeout=30)
                return self.reply(data, "application/json")
            except Exception as e:
                return self.send_error(502, f"The catalogue search failed: {e}")
        return super().do_GET()

    def reply(self, data, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        if "/proxy/" in (args[0] if args else ""):
            super().log_message(fmt, *args)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    import os
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with Server(("127.0.0.1", PORT), Handler) as httpd:
        print(f"Aura is open at http://localhost:{PORT}  (Ctrl+C to stop)")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
