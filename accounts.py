"""Aura accounts: sign up, log in, and an encrypted copy of your library kept on this server.

Your password never reaches the server. The browser stretches it into two keys:

  auth key   sent when you sign up or log in; the server keeps only a scrypt hash of it
  wrap key   stays in the browser; it locks a random data key that encrypts your library

So your library, notes, reading places and book files arrive here already encrypted, and
whoever runs the server can't read them. The flip side: if you forget your password, only the
recovery code you were shown at sign-up can get your data back.

Sign in with Google is offered too. Google only proves who you are: the server checks Google's
signed ID token itself (RS256, against Google's published keys) and never sees a Google
password. Your library is still locked by your Aura password, which Google sign-in users choose
as a "library passphrase" and type once on each new device.

Everything lives in one SQLite file, aura-data/aura.db (or $AURA_DATA/aura.db).
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.request

DATA = os.environ.get("AURA_DATA") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "aura-data")
QUOTA = int(os.environ.get("AURA_QUOTA_MB", "2048")) * 1024 * 1024
MAX_JSON = 64 * 1024
MAX_VAULT = 48 * 1024 * 1024
MAX_FILE = 200 * 1024 * 1024
SESSION_SECONDS = 90 * 24 * 3600
EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)+$")
FILE_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
GOOGLE_CLIENT_ID = os.environ.get("AURA_GOOGLE_CLIENT_ID", "844785129079-992b555pmhqjfs1ima0q8j4a13quhbh7.apps.googleusercontent.com").strip()
GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")
SHA256_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")  # DER DigestInfo for SHA-256
SCRYPT = dict(n=2 ** 14, r=8, p=1, dklen=32, maxmem=64 * 1024 * 1024)

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  auth_salt BLOB NOT NULL, auth_hash BLOB NOT NULL, wrapped_key TEXT NOT NULL,
  recovery_salt BLOB NOT NULL, recovery_hash BLOB NOT NULL, created INTEGER NOT NULL,
  google_sub TEXT);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, token_hash BLOB UNIQUE NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vaults (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data BLOB NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS files (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
  data BLOB NOT NULL, size INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user_id, id));
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
"""


class ApiError(Exception):
    def __init__(self, status, message, extra=None):
        super().__init__(message)
        self.status, self.message, self.extra = status, message, extra or {}


def now():
    return int(time.time())


def stretch(key, salt):
    return hashlib.scrypt(key, salt=salt, **SCRYPT)


def key32(value, what):
    """A base64 32-byte key from the browser."""
    try:
        raw = base64.b64decode(value or "", validate=True)
    except Exception:
        raw = b""
    if len(raw) != 32:
        raise ApiError(400, f"The {what} is malformed.")
    return raw


def wrapped(value):
    if not isinstance(value, str) or not re.fullmatch(r"v1\.[A-Za-z0-9+/=]{8,64}\.[A-Za-z0-9+/=]{16,200}", value):
        raise ApiError(400, "The locked data key is malformed.")
    return value


def clean_email(value):
    email = str(value or "").strip().lower()
    if len(email) > 254 or not EMAIL.match(email):
        raise ApiError(400, "That doesn't look like an email address.")
    return email


def clean_name(value, email=""):
    name = re.sub(r"\s+", " ", str(value or "")).strip()[:60]
    return name or email.split("@")[0][:60] or "Reader"


def clean_device(value):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:80] or "A browser"


class Limiter:
    """Slows down password guessing: a few failures per email, more per address, per 15 minutes."""

    def __init__(self):
        self.lock, self.fails = threading.Lock(), {}

    def check(self, *keys):
        cutoff = time.time() - 900
        with self.lock:
            for key, limit in keys:
                hits = [t for t in self.fails.get(key, []) if t > cutoff]
                self.fails[key] = hits
                if len(hits) >= limit:
                    wait = int(hits[0] - cutoff) // 60 + 1
                    raise ApiError(429, f"Too many attempts. Try again in {wait} minute{'s' if wait != 1 else ''}.")

    def fail(self, *keys):
        with self.lock:
            for key, _ in keys:
                self.fails.setdefault(key, []).append(time.time())

    def clear(self, key):
        with self.lock:
            self.fails.pop(key, None)


def b64url(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class Google:
    """Checks a Google ID token: signature, audience, issuer, expiry and a verified email."""

    def __init__(self, client_id):
        self.client_id, self.keys, self.expires, self.lock = client_id, {}, 0, threading.Lock()

    def load_keys(self, force=False):
        with self.lock:
            if self.keys and not force and time.time() < self.expires:
                return
            req = urllib.request.Request(GOOGLE_CERTS, headers={"User-Agent": "Aura-Web accounts"})
            try:
                with urllib.request.urlopen(req, timeout=15) as r:
                    data, cache = json.loads(r.read()), r.headers.get("Cache-Control", "")
            except Exception:
                if self.keys:
                    return
                raise ApiError(502, "Couldn't reach Google to check your sign-in. Try again.")
            age = re.search(r"max-age=(\d+)", cache)
            self.keys = {k["kid"]: (int.from_bytes(b64url(k["n"]), "big"), int.from_bytes(b64url(k["e"]), "big"))
                         for k in data.get("keys", []) if k.get("kty") == "RSA" and k.get("kid")}
            self.expires = time.time() + min(int(age.group(1)) if age else 3600, 86400)

    def verify(self, token):
        if not self.client_id:
            raise ApiError(404, "Sign in with Google isn't set up on this server.")
        try:
            head, body, sig = str(token).split(".")
            header, claims, signature = json.loads(b64url(head)), json.loads(b64url(body)), b64url(sig)
        except Exception:
            raise ApiError(400, "Google's sign-in answer was malformed.")
        if header.get("alg") != "RS256":
            raise ApiError(401, "Google's sign-in couldn't be verified.")
        self.load_keys()
        if header.get("kid") not in self.keys:
            self.load_keys(force=True)
        key = self.keys.get(header.get("kid"))
        if not key:
            raise ApiError(401, "Google's sign-in couldn't be verified.")
        n, e = key
        size = (n.bit_length() + 7) // 8
        digest = SHA256_PREFIX + hashlib.sha256(f"{head}.{body}".encode()).digest()
        expected = b"\x00\x01" + b"\xff" * (size - len(digest) - 3) + b"\x00" + digest
        if len(signature) != size or not hmac.compare_digest(pow(int.from_bytes(signature, "big"), e, n).to_bytes(size, "big"), expected):
            raise ApiError(401, "Google's sign-in couldn't be verified.")
        t = time.time()
        if claims.get("aud") != self.client_id or claims.get("iss") not in GOOGLE_ISSUERS:
            raise ApiError(401, "That Google sign-in was meant for a different app.")
        if not isinstance(claims.get("exp"), (int, float)) or claims["exp"] < t - 60 or claims.get("iat", 0) > t + 300:
            raise ApiError(401, "That Google sign-in has expired. Try again.")
        if claims.get("email_verified") not in (True, "true") or not claims.get("email") or not claims.get("sub"):
            raise ApiError(403, "Your Google account's email address isn't verified.")
        return {"sub": str(claims["sub"]), "email": clean_email(claims["email"]), "name": clean_name(claims.get("name"), claims["email"])}


class Accounts:
    def __init__(self, folder=DATA, google_client_id=GOOGLE_CLIENT_ID):
        os.makedirs(folder, exist_ok=True)
        self.path = os.path.join(folder, "aura.db")
        self.limiter = Limiter()
        self.write = threading.Lock()
        self.google = Google(google_client_id)
        with self.db() as c:
            c.execute("PRAGMA journal_mode=WAL")
            c.executescript(SCHEMA)
            if "google_sub" not in [r["name"] for r in c.all("PRAGMA table_info(users)")]:
                c.execute("ALTER TABLE users ADD COLUMN google_sub TEXT")
            c.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub) WHERE google_sub IS NOT NULL")

    def db(self):
        c = sqlite3.connect(self.path, timeout=15)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        return Connection(c)

    # ---- the HTTP side -------------------------------------------------------------------------
    def handle(self, method, path, headers, read_body, client_ip):
        """Returns (status, content_type, body_bytes, extra_headers)."""
        try:
            parts = [p for p in path.split("/") if p][1:]  # drop "api"
            route = "/".join(parts[:1])
            arg = parts[1] if len(parts) > 1 else None
            if len(parts) > 2:
                raise ApiError(404, "No such address.")
            if route == "health" and method == "GET":
                return self.json({"accounts": True, "quota": QUOTA, "google": self.google.client_id or None})
            if route in ("signup", "login", "recover") and method == "POST":
                body = self.body_json(headers, read_body)
                return self.json(getattr(self, route)(body, client_ip))
            if route == "google" and method == "POST" and arg in (None, "signup"):
                body = self.body_json(headers, read_body)
                return self.json(self.google_signup(body, client_ip) if arg else self.google_login(body, client_ip))
            user, session = self.authenticate(headers)
            if route == "google" and arg == "link" and method == "POST":
                return self.json(self.google_link(user, self.body_json(headers, read_body), client_ip))
            if route == "google" and not arg and method == "DELETE":
                with self.write, self.db() as c:
                    c.execute("UPDATE users SET google_sub=NULL WHERE id=?", (user,))
                return self.json({"ok": True})
            if route == "me":
                if method == "GET":
                    return self.json(self.me(user, session))
                if method == "PATCH":
                    return self.json(self.rename(user, self.body_json(headers, read_body)))
                if method == "DELETE":
                    return self.json(self.delete_account(user, self.body_json(headers, read_body), client_ip))
            if route == "logout" and method == "POST":
                with self.write, self.db() as c:
                    c.execute("DELETE FROM sessions WHERE id=?", (session,))
                return self.json({"ok": True})
            if route == "password" and method == "POST":
                return self.json(self.change_password(user, session, self.body_json(headers, read_body), client_ip))
            if route == "recovery" and method == "POST":
                return self.json(self.new_recovery(user, self.body_json(headers, read_body), client_ip))
            if route == "sessions":
                if method == "GET" and not arg:
                    return self.json(self.sessions(user, session))
                if method == "DELETE":
                    with self.write, self.db() as c:
                        if arg:
                            c.execute("DELETE FROM sessions WHERE id=? AND user_id=? AND id<>?", (arg, user, session))
                        else:
                            c.execute("DELETE FROM sessions WHERE user_id=? AND id<>?", (user, session))
                    return self.json(self.sessions(user, session))
            if route == "vault":
                if method == "GET":
                    return self.get_vault(user)
                if method == "PUT":
                    return self.json(self.put_vault(user, headers, self.body_raw(headers, read_body, MAX_VAULT)))
            if route == "files":
                if method == "GET" and not arg:
                    return self.json(self.list_files(user))
                if arg and FILE_ID.match(arg):
                    if method == "GET":
                        return self.get_file(user, arg)
                    if method == "PUT":
                        return self.json(self.put_file(user, arg, self.body_raw(headers, read_body, MAX_FILE)))
                    if method == "DELETE":
                        with self.write, self.db() as c:
                            c.execute("DELETE FROM files WHERE user_id=? AND id=?", (user, arg))
                        return self.json(self.usage(user))
            raise ApiError(404, "No such address.")
        except ApiError as e:
            return self.json({"error": e.message, **e.extra}, e.status)
        except Exception as e:  # never leak a traceback to the browser
            print("accounts:", repr(e))
            return self.json({"error": "The server ran into a problem."}, 500)

    @staticmethod
    def json(obj, status=200):
        return status, "application/json", json.dumps(obj).encode(), {}

    @staticmethod
    def length(headers, limit):
        try:
            n = int(headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "Bad request.")
        if n > limit:
            raise ApiError(413, "That's too large to keep on the server.")
        return n

    def body_json(self, headers, read_body):
        n = self.length(headers, MAX_JSON)
        try:
            data = json.loads(read_body(n) or b"{}")
        except ValueError:
            raise ApiError(400, "Bad request.")
        if not isinstance(data, dict):
            raise ApiError(400, "Bad request.")
        return data

    def body_raw(self, headers, read_body, limit):
        n = self.length(headers, limit)
        data = read_body(n)
        if len(data) != n:
            raise ApiError(400, "The upload was cut short.")
        return data

    def authenticate(self, headers):
        auth = headers.get("Authorization") or ""
        if not auth.startswith("Bearer ") or len(auth) > 200:
            raise ApiError(401, "Log in first.")
        token_hash = hashlib.sha256(auth[7:].strip().encode()).digest()
        with self.db() as c:
            row = c.one("SELECT id, user_id, seen, created FROM sessions WHERE token_hash=?", (token_hash,))
        if not row or now() - row["seen"] > SESSION_SECONDS:
            raise ApiError(401, "Your session has ended. Log in again.")
        if now() - row["seen"] > 60:
            with self.write, self.db() as c:
                c.execute("UPDATE sessions SET seen=? WHERE id=?", (now(), row["id"]))
        return row["user_id"], row["id"]

    # ---- signing up, logging in and recovering -------------------------------------------------
    def new_session(self, c, user, device):
        token = secrets.token_urlsafe(32)
        sid = secrets.token_hex(8)
        c.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?)", (sid, hashlib.sha256(token.encode()).digest(), user, clean_device(device), now(), now()))
        return token

    def public_user(self, row):
        return {"id": row["id"], "email": row["email"], "name": row["name"], "created": row["created"], "google": bool(row["google_sub"])}

    def signup(self, b, ip):
        email = clean_email(b.get("email"))
        auth = key32(b.get("authKey"), "sign-in key")
        recovery = key32(b.get("recoveryKey"), "recovery check")
        wk = wrapped(b.get("wrappedKey"))
        limits = (("signup:" + ip, 20),)
        self.limiter.check(*limits)
        auth_salt, rec_salt = secrets.token_bytes(16), secrets.token_bytes(16)
        user = secrets.token_hex(12)
        row = {"id": user, "email": email, "name": clean_name(b.get("name"), email), "created": now(), "google": False}
        with self.write, self.db() as c:
            if c.one("SELECT 1 FROM users WHERE email=?", (email,)):
                self.limiter.fail(*limits)
                raise ApiError(409, "There's already an account with this email. Log in instead.")
            c.execute("INSERT INTO users (id, email, name, auth_salt, auth_hash, wrapped_key, recovery_salt, recovery_hash, created) VALUES (?,?,?,?,?,?,?,?,?)",
                      (user, email, row["name"], auth_salt, stretch(auth, auth_salt), wk, rec_salt, stretch(recovery, rec_salt), row["created"]))
            token = self.new_session(c, user, b.get("device"))
        return {"token": token, "user": row, "wrappedKey": wk}

    def login(self, b, ip):
        email = clean_email(b.get("email"))
        auth = key32(b.get("authKey"), "sign-in key")
        limits = (("ip:" + ip, 40), ("email:" + email, 10))
        self.limiter.check(*limits)
        with self.db() as c:
            row = c.one("SELECT * FROM users WHERE email=?", (email,))
        # Hash even when there's no such account, so the answer takes as long either way.
        good = hmac.compare_digest(stretch(auth, row["auth_salt"] if row else b"\0" * 16), row["auth_hash"] if row else b"\1" * 32)
        if not good:
            self.limiter.fail(*limits)
            raise ApiError(401, "That email and password don't match an account.")
        self.limiter.clear("email:" + email)
        with self.write, self.db() as c:
            token = self.new_session(c, row["id"], b.get("device"))
        return {"token": token, "user": self.public_user(row), "wrappedKey": row["wrapped_key"]}

    # ---- Sign in with Google ----------------------------------------------------------------
    def google_identity(self, b, ip):
        limits = (("google:" + ip, 40),)
        self.limiter.check(*limits)
        try:
            return self.google.verify(b.get("credential"))
        except ApiError:
            self.limiter.fail(*limits)
            raise

    def google_login(self, b, ip):
        """An existing account (by Google ID, or by the same verified email, which links it) gets a
        session and its locked data key; the browser unlocks it with the passphrase. A new Google
        user is asked to choose a library passphrase first."""
        g = self.google_identity(b, ip)
        with self.write, self.db() as c:
            row = c.one("SELECT * FROM users WHERE google_sub=?", (g["sub"],)) or c.one("SELECT * FROM users WHERE email=?", (g["email"],))
            if not row:
                return {"needsSetup": True, "email": g["email"], "name": g["name"]}
            if not row["google_sub"]:
                c.execute("UPDATE users SET google_sub=? WHERE id=?", (g["sub"], row["id"]))
            token = self.new_session(c, row["id"], b.get("device"))
            row = c.one("SELECT * FROM users WHERE id=?", (row["id"],))
        return {"token": token, "user": self.public_user(row), "wrappedKey": row["wrapped_key"]}

    def google_signup(self, b, ip):
        g = self.google_identity(b, ip)
        auth = key32(b.get("authKey"), "sign-in key")
        recovery = key32(b.get("recoveryKey"), "recovery check")
        wk = wrapped(b.get("wrappedKey"))
        auth_salt, rec_salt = secrets.token_bytes(16), secrets.token_bytes(16)
        user = secrets.token_hex(12)
        row = {"id": user, "email": g["email"], "name": clean_name(b.get("name") or g["name"], g["email"]), "created": now(), "google": True}
        with self.write, self.db() as c:
            if c.one("SELECT 1 FROM users WHERE email=? OR google_sub=?", (g["email"], g["sub"])):
                raise ApiError(409, "There's already an account for this Google account. Sign in instead.")
            c.execute("INSERT INTO users (id, email, name, auth_salt, auth_hash, wrapped_key, recovery_salt, recovery_hash, created, google_sub) VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (user, g["email"], row["name"], auth_salt, stretch(auth, auth_salt), wk, rec_salt, stretch(recovery, rec_salt), row["created"], g["sub"]))
            token = self.new_session(c, user, b.get("device"))
        return {"token": token, "user": row, "wrappedKey": wk}

    def google_link(self, user, b, ip):
        g = self.google_identity(b, ip)
        with self.write, self.db() as c:
            other = c.one("SELECT id FROM users WHERE google_sub=?", (g["sub"],))
            if other and other["id"] != user:
                raise ApiError(409, "That Google account already signs in to a different Aura account.")
            c.execute("UPDATE users SET google_sub=? WHERE id=?", (g["sub"], user))
        return {"ok": True, "googleEmail": g["email"]}

    def recover(self, b, ip):
        """A forgotten password: the recovery code proves who you are and unlocks your data key."""
        email = clean_email(b.get("email"))
        recovery = key32(b.get("recoveryKey"), "recovery check")
        auth = key32(b.get("authKey"), "sign-in key")
        wk = wrapped(b.get("wrappedKey"))
        limits = (("ip:" + ip, 40), ("recover:" + email, 6))
        self.limiter.check(*limits)
        with self.db() as c:
            row = c.one("SELECT * FROM users WHERE email=?", (email,))
        good = hmac.compare_digest(stretch(recovery, row["recovery_salt"] if row else b"\0" * 16), row["recovery_hash"] if row else b"\1" * 32)
        if not good:
            self.limiter.fail(*limits)
            raise ApiError(401, "That recovery code doesn't match this email.")
        salt = secrets.token_bytes(16)
        with self.write, self.db() as c:
            c.execute("UPDATE users SET auth_salt=?, auth_hash=?, wrapped_key=? WHERE id=?", (salt, stretch(auth, salt), wk, row["id"]))
            c.execute("DELETE FROM sessions WHERE user_id=?", (row["id"],))
            token = self.new_session(c, row["id"], b.get("device"))
        return {"token": token, "user": self.public_user(row), "wrappedKey": wk}

    def verify(self, user, b, ip, field="authKey"):
        auth = key32(b.get(field), "current password key")
        limits = (("ip:" + ip, 40), ("user:" + user, 10))
        self.limiter.check(*limits)
        with self.db() as c:
            row = c.one("SELECT * FROM users WHERE id=?", (user,))
        if not row or not hmac.compare_digest(stretch(auth, row["auth_salt"]), row["auth_hash"]):
            self.limiter.fail(*limits)
            raise ApiError(403, "That password isn't right.")
        return row

    # ---- your account --------------------------------------------------------------------------
    def usage(self, user):
        with self.db() as c:
            f = c.one("SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE user_id=?", (user,))
            v = c.one("SELECT LENGTH(data) AS bytes, version, updated FROM vaults WHERE user_id=?", (user,))
        return {"files": f["n"], "bytes": f["bytes"] + (v["bytes"] if v else 0), "quota": QUOTA,
                "vaultVersion": v["version"] if v else 0, "vaultUpdated": v["updated"] if v else 0}

    def me(self, user, session):
        with self.db() as c:
            row = c.one("SELECT * FROM users WHERE id=?", (user,))
        if not row:
            raise ApiError(401, "This account no longer exists.")
        return {"user": self.public_user(row), "session": session, "usage": self.usage(user), "wrappedKey": row["wrapped_key"]}

    def rename(self, user, b):
        with self.write, self.db() as c:
            row = c.one("SELECT * FROM users WHERE id=?", (user,))
            name = clean_name(b.get("name"), row["email"])
            c.execute("UPDATE users SET name=? WHERE id=?", (name, user))
        return {"user": {**self.public_user(row), "name": name}}

    def change_password(self, user, session, b, ip):
        self.verify(user, b, ip)
        auth = key32(b.get("newAuthKey"), "new sign-in key")
        wk = wrapped(b.get("wrappedKey"))
        salt = secrets.token_bytes(16)
        with self.write, self.db() as c:
            c.execute("UPDATE users SET auth_salt=?, auth_hash=?, wrapped_key=? WHERE id=?", (salt, stretch(auth, salt), wk, user))
            c.execute("DELETE FROM sessions WHERE user_id=? AND id<>?", (user, session))
        return {"ok": True}

    def new_recovery(self, user, b, ip):
        self.verify(user, b, ip)
        recovery = key32(b.get("recoveryKey"), "recovery check")
        salt = secrets.token_bytes(16)
        with self.write, self.db() as c:
            c.execute("UPDATE users SET recovery_salt=?, recovery_hash=? WHERE id=?", (salt, stretch(recovery, salt), user))
        return {"ok": True}

    def delete_account(self, user, b, ip):
        self.verify(user, b, ip)
        with self.write, self.db() as c:
            c.execute("DELETE FROM users WHERE id=?", (user,))
        return {"ok": True}

    def sessions(self, user, session):
        with self.db() as c:
            rows = c.all("SELECT id, device, created, seen FROM sessions WHERE user_id=? ORDER BY seen DESC", (user,))
        return {"sessions": [{**dict(r), "current": r["id"] == session} for r in rows]}

    # ---- the encrypted library -----------------------------------------------------------------
    def get_vault(self, user):
        with self.db() as c:
            row = c.one("SELECT data, version FROM vaults WHERE user_id=?", (user,))
        if not row:
            return 200, "application/octet-stream", b"", {"X-Aura-Version": "0"}
        return 200, "application/octet-stream", bytes(row["data"]), {"X-Aura-Version": str(row["version"])}

    def put_vault(self, user, headers, data):
        """Only replaces the copy the browser merged with; otherwise it merges again (409)."""
        try:
            base = int(headers.get("X-Aura-Base") or "-1")
        except ValueError:
            base = -1
        if not data.startswith(b"AURASYNC1"):
            raise ApiError(400, "That isn't an Aura library.")
        with self.write, self.db() as c:
            row = c.one("SELECT version FROM vaults WHERE user_id=?", (user,))
            version = row["version"] if row else 0
            if base != version:
                raise ApiError(409, "Another device synced first.", {"version": version})
            self.check_quota(c, user, len(data) - (self.vault_size(c, user)))
            c.execute("INSERT INTO vaults VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, version=excluded.version, updated=excluded.updated",
                      (user, data, version + 1, now()))
        return {"version": version + 1}

    @staticmethod
    def vault_size(c, user):
        row = c.one("SELECT LENGTH(data) AS n FROM vaults WHERE user_id=?", (user,))
        return row["n"] if row else 0

    @staticmethod
    def check_quota(c, user, extra):
        f = c.one("SELECT COALESCE(SUM(size),0) AS n FROM files WHERE user_id=?", (user,))["n"]
        v = c.one("SELECT COALESCE(SUM(LENGTH(data)),0) AS n FROM vaults WHERE user_id=?", (user,))["n"]
        if extra > 0 and f + v + extra > QUOTA:
            raise ApiError(413, "Your account's storage is full.", {"quota": QUOTA})

    def list_files(self, user):
        with self.db() as c:
            rows = c.all("SELECT id, size, updated FROM files WHERE user_id=?", (user,))
        return {**self.usage(user), "files": [dict(r) for r in rows]}

    def get_file(self, user, fid):
        with self.db() as c:
            row = c.one("SELECT data FROM files WHERE user_id=? AND id=?", (user, fid))
        if not row:
            raise ApiError(404, "That book isn't on the server.")
        return 200, "application/octet-stream", bytes(row["data"]), {}

    def put_file(self, user, fid, data):
        if not data.startswith(b"AURAF1"):
            raise ApiError(400, "That isn't an encrypted Aura book.")
        with self.write, self.db() as c:
            had = c.one("SELECT size FROM files WHERE user_id=? AND id=?", (user, fid))
            self.check_quota(c, user, len(data) - (had["size"] if had else 0))
            c.execute("INSERT INTO files VALUES (?,?,?,?,?) ON CONFLICT(user_id, id) DO UPDATE SET data=excluded.data, size=excluded.size, updated=excluded.updated",
                      (user, fid, data, len(data), now()))
        return self.usage(user)


class Connection:
    """sqlite3 connection that commits on success and always closes."""

    def __init__(self, c):
        self.c = c

    def __enter__(self):
        return self

    def __exit__(self, kind, *_):
        try:
            if kind is None:
                self.c.commit()
            else:
                self.c.rollback()
        finally:
            self.c.close()

    def execute(self, *a):
        return self.c.execute(*a)

    def executescript(self, s):
        return self.c.executescript(s)

    def one(self, *a):
        return self.c.execute(*a).fetchone()

    def all(self, *a):
        return self.c.execute(*a).fetchall()
