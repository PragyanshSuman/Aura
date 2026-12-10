#!/usr/bin/env python3
"""Serve Aura on http://localhost:8090.

Aura is plain HTML, CSS and JavaScript, so any static web server works. This one adds two small
helpers for the free classics, because Project Gutenberg doesn't let other websites download
its books directly from the browser:

  /proxy/gutenberg/<id>        the book's EPUB from gutenberg.org
  /proxy/gutendex?search=...   catalogue search through gutendex.com
  /proxy/fetch?url=...         a public web page, for "Save an article" (never local or private
                               addresses, at most 8 MB)

Usage:  python serve.py [port]
"""
import http.server
import ipaddress
import socket
import socketserver
import sys
import urllib.error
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


def public_url(url):
    """Only http(s) pages on the public internet: never this computer or the local network."""
    parts = urllib.parse.urlparse(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return False
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    except OSError:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return False
    return True


class NoLocalRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not public_url(newurl):
            raise urllib.error.HTTPError(newurl, 403, "Redirect to a private address", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_page(url, limit=8 * 1024 * 1024):
    opener = urllib.request.build_opener(NoLocalRedirects)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; Aura-Web reader)", "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8"})
    with opener.open(req, timeout=25) as r:
        data = r.read(limit + 1)
        if len(data) > limit:
            raise ValueError("That page is too large")
        return data, r.headers.get("Content-Type", "text/html")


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
        if path.path == "/proxy/fetch":
            url = urllib.parse.parse_qs(path.query).get("url", [""])[0]
            if not public_url(url):
                return self.send_error(400, "Only public web pages can be saved")
            try:
                data, kind = fetch_page(url)
            except Exception as e:
                return self.send_error(502, f"Couldn't fetch that page: {e}")
            if not any(t in kind for t in ("html", "xml", "text/plain")):
                return self.send_error(415, "That link isn't a web page")
            return self.reply(data, kind)
        return super().do_GET()

    def reply(self, data, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        if "/proxy/" in str(args[0] if args else "") or (args and isinstance(args[0], int) and args[0] >= 400):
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
