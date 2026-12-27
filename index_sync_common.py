#!/usr/bin/env python3
"""Shared SSRF-safe HTTP download, numeric parsing, and ratio formatting helpers for index sync scripts."""
import ipaddress
import json
import math
import os
import re
import socket
import stat
import threading
import time
from urllib.parse import urljoin, urlparse

MAX_JSON_BYTES = 20 * 1024 * 1024
DNS_CACHE_TTL_SEC = 60.0
_DNS_CACHE_MAX_ENTRIES = 512

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_ORIG_GETADDRINFO = socket.getaddrinfo
_DNS_CACHE = {}
_DNS_CACHE_LOCK = threading.Lock()
_THREAD_LOCAL = threading.local()


def clear_dns_cache():
    """Clear the short-TTL public-host DNS verification cache."""
    with _DNS_CACHE_LOCK:
        _DNS_CACHE.clear()


def is_allowed_url(url, allowed_hosts):
    """Return True only for plain HTTPS (port 443, no userinfo) URLs targeting allowlisted hosts."""
    if not isinstance(url, str) or not url.strip():
        return False
    try:
        u = urlparse(url)
        port = u.port
    except (ValueError, AttributeError, TypeError):
        return False
    return (
        u.scheme == "https"
        and "@" not in (u.netloc or "")
        and not u.username
        and not u.password
        and (port is None or port == 443)
        and (u.hostname or "").lower() in allowed_hosts
    )


_EXTRA_NON_PUBLIC_NETS = (
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("192.88.99.0/24"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("100::/64"),
    ipaddress.ip_network("64:ff9b::/96"),
    ipaddress.ip_network("64:ff9b:1::/48"),
    ipaddress.ip_network("2001:10::/28"),
    ipaddress.ip_network("2001:20::/28"),
)


def _is_public_ip(ip_obj):
    """Return True only for globally routable unicast IPs (rejecting private, loopback, link-local, CGNAT, 6to4 relay, reserved, etc.)."""
    if ip_obj is None:
        return False
    if isinstance(ip_obj, ipaddress.IPv6Address):
        if ip_obj.ipv4_mapped is not None:
            return _is_public_ip(ip_obj.ipv4_mapped)
        if ip_obj.sixtofour is not None and not _is_public_ip(ip_obj.sixtofour):
            return False
        if ip_obj.teredo is not None:
            server_ip, client_ip = ip_obj.teredo
            if not _is_public_ip(server_ip) or not _is_public_ip(client_ip):
                return False
    for net in _EXTRA_NON_PUBLIC_NETS:
        if ip_obj.version == net.version and ip_obj in net:
            return False
    return (
        bool(ip_obj.is_global)
        and not ip_obj.is_private
        and not ip_obj.is_loopback
        and not ip_obj.is_link_local
        and not ip_obj.is_multicast
        and not ip_obj.is_reserved
        and not ip_obj.is_unspecified
    )


def validate_public_host(hostname):
    """Resolve hostname via socket.getaddrinfo() (with short-TTL positive cache) and verify ALL resolved IPs are globally routable."""
    if not isinstance(hostname, str):
        return False
    host = hostname.strip().rstrip(".")
    if not host or len(host) > 253 or re.search(r"[\s\x00-\x1f\x7f/\\@]", host):
        return False
    # Direct IP literal check (IPv4 or IPv6)
    bare = host[1:-1] if (host.startswith("[") and host.endswith("]")) else host
    try:
        return _is_public_ip(ipaddress.ip_address(bare))
    except ValueError:
        pass
    if ":" in host:
        return False

    host_key = host.lower()
    use_cache = socket.getaddrinfo is _ORIG_GETADDRINFO
    now = time.monotonic()
    if use_cache:
        with _DNS_CACHE_LOCK:
            exp = _DNS_CACHE.get(host_key)
            if exp is not None:
                if now < exp:
                    return True
                _DNS_CACHE.pop(host_key, None)

    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        return False
    if not infos:
        return False
    for info in infos:
        sockaddr = info[4]
        if not sockaddr or not sockaddr[0]:
            return False
        raw_ip = str(sockaddr[0])
        if "%" in raw_ip:
            return False
        try:
            ip_obj = ipaddress.ip_address(raw_ip)
        except ValueError:
            return False
        if not _is_public_ip(ip_obj):
            return False

    if use_cache:
        with _DNS_CACHE_LOCK:
            if len(_DNS_CACHE) >= _DNS_CACHE_MAX_ENTRIES:
                expired = [k for k, v in _DNS_CACHE.items() if v <= now]
                for k in expired:
                    _DNS_CACHE.pop(k, None)
                if len(_DNS_CACHE) >= _DNS_CACHE_MAX_ENTRIES:
                    _DNS_CACHE.clear()
            _DNS_CACHE[host_key] = now + DNS_CACHE_TTL_SEC
    return True


def open_regular_nofollow(path, mode="r", encoding="utf-8", errors=None, max_bytes=None):
    """Open an existing regular file read-only without following symlinks (O_NOFOLLOW + S_ISREG + optional byte cap)."""
    if mode not in ("r", "rb"):
        raise ValueError(f"Unsupported mode for open_regular_nofollow: {mode}")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    fd = os.open(path, flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise ValueError(f"Refusing to open non-regular file: {path}")
        if max_bytes is not None and st.st_size > max_bytes:
            raise ValueError(f"File exceeds {max_bytes} byte limit")
        if "b" in mode:
            return os.fdopen(fd, mode)
        kw = {"encoding": encoding}
        if errors is not None:
            kw["errors"] = errors
        return os.fdopen(fd, mode, **kw)
    except Exception:
        try:
            os.close(fd)
        except OSError:
            pass
        raise


def read_regular_bytes_nofollow(path, max_bytes):
    """Read an existing regular file as bounded raw bytes without following symlinks."""
    with open_regular_nofollow(path, "rb", max_bytes=max_bytes) as f:
        raw = f.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError(f"File exceeds {max_bytes} byte limit")
    return raw


def get_thread_session():
    """Return a thread-local pooled requests.Session with trust_env=False for HTTP keep-alive reuse."""
    import requests
    from requests.adapters import HTTPAdapter

    sess = getattr(_THREAD_LOCAL, "session", None)
    if sess is None:
        sess = requests.Session()
        sess.trust_env = False
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        _THREAD_LOCAL.session = sess
    sess.trust_env = False
    return sess


def clone_session(src_sess):
    """Create a fresh thread-safe requests.Session cloning headers and cookies from src_sess."""
    import requests
    from requests.adapters import HTTPAdapter

    s = requests.Session()
    s.trust_env = False
    adapter = HTTPAdapter(pool_connections=8, pool_maxsize=8)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    if src_sess is not None:
        if getattr(src_sess, "headers", None):
            s.headers.update(dict(src_sess.headers))
        if getattr(src_sess, "cookies", None) is not None:
            s.cookies.update(src_sess.cookies)
    return s


def read_bounded_response(resp, max_bytes, deadline=None, chunk_size=65536):
    """Stream response body up to max_bytes and optional monotonic deadline; return bytes or None if exceeded."""
    cl = resp.headers.get("Content-Length") if getattr(resp, "headers", None) else None
    if cl:
        try:
            if int(cl) > max_bytes:
                return None
        except ValueError:
            pass
    chunks = []
    total = 0
    for chunk in resp.iter_content(chunk_size=chunk_size):
        if deadline is not None and time.monotonic() > deadline:
            return None
        if not chunk:
            continue
        total += len(chunk)
        if total > max_bytes:
            return None
        chunks.append(chunk)
    return b"".join(chunks)


def request_bounded(
    method,
    url,
    allowed_hosts,
    headers=None,
    max_bytes=MAX_JSON_BYTES,
    timeout=12,
    max_redirects=3,
    sess=None,
    json_body=None,
    chunk_size=65536,
    wall_timeout=None,
    allow_non_200_body=False,
):
    """Execute an SSRF-safe streaming HTTPS request against allowlisted public hosts with bounded body size."""
    if (
        isinstance(max_bytes, bool)
        or not isinstance(max_bytes, (int, float))
        or not math.isfinite(max_bytes)
        or max_bytes <= 0
        or isinstance(timeout, bool)
        or not isinstance(timeout, (int, float))
        or not math.isfinite(timeout)
        or timeout <= 0
        or (
            wall_timeout is not None
            and (
                isinstance(wall_timeout, bool)
                or not isinstance(wall_timeout, (int, float))
                or not math.isfinite(wall_timeout)
                or wall_timeout <= 0
            )
        )
        or isinstance(max_redirects, bool)
        or not isinstance(max_redirects, int)
        or max_redirects < 0
    ):
        return 0, None
    cur = url
    budget = float(wall_timeout) if wall_timeout is not None else max(15.0, float(timeout) * 2.5)
    wall_deadline = time.monotonic() + budget
    use_sess = sess if sess is not None else get_thread_session()
    if hasattr(use_sess, "trust_env"):
        use_sess.trust_env = False
    meth = str(method or "GET").upper()

    for _ in range(max_redirects + 1):
        rem = wall_deadline - time.monotonic()
        if rem <= 0:
            return 0, None
        if not is_allowed_url(cur, allowed_hosts):
            return 0, None
        host = (urlparse(cur).hostname or "").lower()
        if not validate_public_host(host):
            return 0, None
        req_timeout = (min(float(timeout), rem), min(float(timeout), rem))
        req_kwargs = {
            "timeout": req_timeout,
            "stream": True,
            "allow_redirects": False,
            "verify": True,
        }
        if headers is not None:
            req_kwargs["headers"] = headers
        if json_body is not None:
            req_kwargs["json"] = json_body
        with use_sess.request(meth, cur, **req_kwargs) as r:
            status = r.status_code
            if status in (301, 302, 303, 307, 308):
                loc = r.headers.get("Location")
                if not loc or max_redirects <= 0:
                    return status, None
                cur = urljoin(cur, loc)
                continue
            if status != 200 and not allow_non_200_body:
                return status, None
            body = read_bounded_response(r, max_bytes, deadline=wall_deadline, chunk_size=chunk_size)
            if body is None:
                return (0 if allow_non_200_body else status), None
            return status, body
    return 0, None


def download_bounded(url, allowed_hosts, headers, max_bytes, timeout=12, max_redirects=3, sess=None):
    """Stream an HTTPS GET response from an allowlisted public host and abort if bytes exceed max_bytes."""
    return request_bounded(
        "GET",
        url,
        allowed_hosts,
        headers=headers,
        max_bytes=max_bytes,
        timeout=timeout,
        max_redirects=max_redirects,
        sess=sess,
    )


def safe_float(v):
    """Coerce numeric scalar to a finite float, rejecting booleans and NaN/Inf."""
    if v is None or isinstance(v, bool):
        return None
    try:
        n = float(v)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None


_NUM_CORE_RE = r"[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?"
_CURR_PREFIX_RE = re.compile(r"^(?:rs\.?|inr|usd|₹|\$)\s*", re.IGNORECASE)
_PAREN_NUM_RE = re.compile(
    rf"^\(\s*(?:rs\.?|inr|usd|₹|\$)?\s*({_NUM_CORE_RE})\s*%?\s*\)",
    re.IGNORECASE,
)
_SIGNED_CURR_RE = re.compile(
    r"^([+-])\s*(?:rs\.?|inr|usd|₹|\$)\s*((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)",
    re.IGNORECASE,
)
_PLAIN_NUM_RE = re.compile(rf"^({_NUM_CORE_RE})", re.IGNORECASE)
_PROSE_REJECT_RE = re.compile(r"\b(?:tba|pending|nil|none|nan|inf|infinity)\b|n/a", re.IGNORECASE)


def _parse_formatted_float(v):
    """Parse formatted financial strings (currency, commas, %, parens, leading decimals, scientific notation) to finite float."""
    if v is None or isinstance(v, bool) or v == "":
        return None
    if isinstance(v, (int, float)):
        fv = float(v)
        return fv if math.isfinite(fv) else None
    s = str(v).strip()
    if not s or s in ("-", "--") or _PROSE_REJECT_RE.search(s):
        return None
    s = s.replace(",", "").replace("\u2212", "-").replace("\u2013", "-").strip()
    # Strip currency prefixes BEFORE checking accounting parentheses (handles ₹(420.25), $(12.5), Rs. (500))
    s = _CURR_PREFIX_RE.sub("", s).strip()
    m_paren = _PAREN_NUM_RE.match(s)
    if m_paren:
        try:
            n = float(m_paren.group(1))
        except ValueError:
            return None
        return -abs(n) if math.isfinite(n) else None
    m_sc = _SIGNED_CURR_RE.match(s)
    if m_sc:
        try:
            n = float(m_sc.group(2))
        except ValueError:
            return None
        if not math.isfinite(n):
            return None
        return -n if m_sc.group(1) == "-" else n
    m_plain = _PLAIN_NUM_RE.match(s)
    if not m_plain:
        return None
    try:
        n = float(m_plain.group(1))
    except ValueError:
        return None
    return n if math.isfinite(n) else None


def parse_numeric(v):
    """Parse formatted financial strings ($, ₹, commas, %, +, parens, scientific notation, Unicode minus) into a finite float."""
    return _parse_formatted_float(v)


def fmt_ratio(v, suffix="", digits=1, plus=False, parser=safe_float):
    """Format a financial ratio/percentage with optional sign prefix, returning 'N/A' when invalid."""
    n = parser(v)
    if n is None:
        return "N/A"
    # Normalize negative zero (-0.0%) to 0.0%
    if abs(round(n, digits)) == 0:
        n = 0.0
    sign = "+" if plus and n > 0 else ""
    return f"{sign}{n:.{digits}f}{suffix}"


def opt_float(v):
    """Extract an optional finite float from numbers or currency/formatted strings, rejecting TBA/N/A prose."""
    return _parse_formatted_float(v)


def load_json(path, default, max_bytes=MAX_JSON_BYTES, require_dict=False, missing_ok=True):
    """Load a UTF-8 JSON regular file bounded by true max_bytes without following symlinks, else return default."""
    if not path:
        if missing_ok:
            return default
        raise ValueError("JSON file path is required")
    try:
        raw_bytes = read_regular_bytes_nofollow(path, max_bytes)
    except FileNotFoundError:
        if missing_ok:
            return default
        raise
    parsed = json.loads(raw_bytes.decode("utf-8"))
    if require_dict and not isinstance(parsed, dict):
        raise ValueError("JSON file must contain a JSON object")
    return parsed
