#!/usr/bin/env python3
"""Shared SSRF-safe HTTP download, numeric parsing, and ratio formatting helpers for index sync scripts."""
import atexit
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
DNS_CACHE_TTL_SEC = 15.0
_DNS_CACHE_MAX_ENTRIES = 512
VALID_USD_INR_MIN = 40.0
VALID_USD_INR_MAX = 200.0

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_ORIG_GETADDRINFO = socket.getaddrinfo
_DNS_CACHE = {}  # host -> (expires_monotonic, pinned_ip)
_DNS_CACHE_LOCK = threading.Lock()
_THREAD_LOCAL = threading.local()
_THREAD_PINNED_IPS = threading.local()
_THREAD_SESSIONS = []
_THREAD_SESSIONS_LOCK = threading.Lock()
_PIN_HOOK_INSTALLED = False
_PIN_HOOK_LOCK = threading.Lock()


def _ensure_urllib3_pin_hook():
    """Install a thread-local DNS-pinning hook on urllib3.util.connection.create_connection once."""
    global _PIN_HOOK_INSTALLED
    if _PIN_HOOK_INSTALLED:
        return
    with _PIN_HOOK_LOCK:
        if _PIN_HOOK_INSTALLED:
            return
        try:
            import urllib3.util.connection as u3_conn
            orig_create = u3_conn.create_connection

            def _pinned_create_connection(address, *args, **kwargs):
                pin_map = getattr(_THREAD_PINNED_IPS, "host_map", None)
                if pin_map and isinstance(address, tuple) and len(address) == 2:
                    host_l = str(address[0] or "").strip().rstrip(".").lower()
                    pinned_ips = pin_map.get(host_l)
                    if pinned_ips:
                        ips = (pinned_ips,) if isinstance(pinned_ips, str) else tuple(pinned_ips)
                        fam = u3_conn.allowed_gai_family()
                        candidates = []
                        for ip_s in ips:
                            try:
                                ip_obj = ipaddress.ip_address(ip_s)
                            except ValueError:
                                continue
                            if fam == socket.AF_INET and ip_obj.version != 4:
                                continue
                            if fam == socket.AF_INET6 and ip_obj.version != 6:
                                continue
                            candidates.append(ip_s)
                        if not candidates:
                            raise socket.gaierror(socket.EAI_NONAME, f"No address family compatible pinned IP for {host_l}")
                        # Prefer IPv4 first on dual-stack hosts without IPv6 routing, falling back across all validated public IPs
                        candidates.sort(key=lambda s: 0 if ":" not in s else 1)
                        last_err = None
                        for ip_s in candidates:
                            try:
                                return orig_create((ip_s, address[1]), *args, **kwargs)
                            except OSError as exc:
                                last_err = exc
                        if last_err is not None:
                            raise last_err
                return orig_create(address, *args, **kwargs)

            u3_conn.create_connection = _pinned_create_connection
            _PIN_HOOK_INSTALLED = True
        except (ImportError, AttributeError):
            pass


def close_thread_sessions():
    """Close all tracked thread-local requests.Sessions to prevent socket leaks across worker pools."""
    with _THREAD_SESSIONS_LOCK:
        sessions = list(_THREAD_SESSIONS)
        _THREAD_SESSIONS.clear()
    for s in sessions:
        try:
            s.close()
        except Exception:
            pass
    if hasattr(_THREAD_LOCAL, "session"):
        try:
            delattr(_THREAD_LOCAL, "session")
        except Exception:
            pass


atexit.register(close_thread_sessions)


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


def resolve_public_host_ips(hostname):
    """Resolve hostname via socket.getaddrinfo(), verify ALL IPs are globally routable, and return a deduplicated tuple of pinned public IPs."""
    if not isinstance(hostname, str):
        return ()
    host = hostname.strip().rstrip(".")
    if not host or len(host) > 253 or re.search(r"[\s\x00-\x1f\x7f/\\@]", host):
        return ()
    bare = host[1:-1] if (host.startswith("[") and host.endswith("]")) else host
    try:
        ip_lit = ipaddress.ip_address(bare)
        return (str(ip_lit),) if _is_public_ip(ip_lit) else ()
    except ValueError:
        pass
    if ":" in host:
        return ()

    host_key = host.lower()
    use_cache = socket.getaddrinfo is _ORIG_GETADDRINFO
    now = time.monotonic()
    if use_cache:
        with _DNS_CACHE_LOCK:
            cached = _DNS_CACHE.get(host_key)
            if cached is not None:
                exp, cached_ips = cached
                if now < exp and cached_ips:
                    return cached_ips
                _DNS_CACHE.pop(host_key, None)

    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        return ()
    if not infos:
        return ()
    seen_ips = []
    seen_set = set()
    for info in infos:
        sockaddr = info[4]
        if not sockaddr or not sockaddr[0]:
            return ()
        raw_ip = str(sockaddr[0])
        if "%" in raw_ip:
            return ()
        try:
            ip_obj = ipaddress.ip_address(raw_ip)
        except ValueError:
            return ()
        if not _is_public_ip(ip_obj):
            return ()
        ip_s = str(ip_obj)
        if ip_s not in seen_set:
            seen_set.add(ip_s)
            seen_ips.append(ip_s)

    ips_tuple = tuple(seen_ips)
    if ips_tuple and use_cache:
        with _DNS_CACHE_LOCK:
            if len(_DNS_CACHE) >= _DNS_CACHE_MAX_ENTRIES:
                expired = [k for k, v in _DNS_CACHE.items() if v[0] <= now]
                for k in expired:
                    _DNS_CACHE.pop(k, None)
                if len(_DNS_CACHE) >= _DNS_CACHE_MAX_ENTRIES:
                    _DNS_CACHE.clear()
            _DNS_CACHE[host_key] = (now + DNS_CACHE_TTL_SEC, ips_tuple)
    return ips_tuple


def resolve_public_host_ip(hostname):
    """Return the first validated public IP for hostname, or None if invalid/non-public."""
    ips = resolve_public_host_ips(hostname)
    return ips[0] if ips else None


def validate_public_host(hostname):
    """Resolve hostname via socket.getaddrinfo() (with short-TTL positive cache) and verify ALL resolved IPs are globally routable."""
    return bool(resolve_public_host_ips(hostname))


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
    """Return a thread-local pooled requests.Session with trust_env=False and tracked cleanup."""
    import requests
    from requests.adapters import HTTPAdapter

    _ensure_urllib3_pin_hook()
    sess = getattr(_THREAD_LOCAL, "session", None)
    if sess is None:
        sess = requests.Session()
        sess.trust_env = False
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        _THREAD_LOCAL.session = sess
        with _THREAD_SESSIONS_LOCK:
            _THREAD_SESSIONS.append(sess)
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
    _ensure_urllib3_pin_hook()
    cur = url
    budget = float(wall_timeout) if wall_timeout is not None else max(15.0, float(timeout) * 2.5)
    wall_deadline = time.monotonic() + budget
    use_sess = sess if sess is not None else get_thread_session()
    if hasattr(use_sess, "trust_env"):
        use_sess.trust_env = False
    meth = str(method or "GET").upper()
    cur_headers = dict(headers) if isinstance(headers, dict) else headers
    cur_json = json_body

    for _ in range(max_redirects + 1):
        rem = wall_deadline - time.monotonic()
        if rem <= 0:
            return 0, None
        if not is_allowed_url(cur, allowed_hosts):
            return 0, None
        host = (urlparse(cur).hostname or "").lower()
        pinned_ips = resolve_public_host_ips(host)
        if not pinned_ips:
            return 0, None
        req_timeout = (min(float(timeout), rem), min(float(timeout), rem))
        req_kwargs = {
            "timeout": req_timeout,
            "stream": True,
            "allow_redirects": False,
            "verify": True,
        }
        if cur_headers is not None:
            req_kwargs["headers"] = cur_headers
        if cur_json is not None:
            req_kwargs["json"] = cur_json
        prev_pin_map = getattr(_THREAD_PINNED_IPS, "host_map", None)
        _THREAD_PINNED_IPS.host_map = {host: pinned_ips}
        try:
            with use_sess.request(meth, cur, **req_kwargs) as r:
                status = r.status_code
                if status in (301, 302, 303, 307, 308):
                    loc = r.headers.get("Location")
                    if not loc or max_redirects <= 0:
                        return status, None
                    try:
                        next_url = urljoin(cur, loc)
                        next_host = (urlparse(next_url).hostname or "").lower()
                    except (ValueError, TypeError):
                        return 0, None
                    if status == 303 or (status in (301, 302) and meth == "POST"):
                        meth = "GET"
                        cur_json = None
                    if next_host != host and isinstance(cur_headers, dict):
                        cur_headers = {
                            k: v for k, v in cur_headers.items()
                            if str(k).lower() not in ("authorization", "cookie", "proxy-authorization")
                        }
                    cur = next_url
                    continue
                if status != 200 and not allow_non_200_body:
                    return status, None
                body = read_bounded_response(r, max_bytes, deadline=wall_deadline, chunk_size=chunk_size)
                if body is None:
                    return (0 if allow_non_200_body else status), None
                return status, body
        finally:
            _THREAD_PINNED_IPS.host_map = prev_pin_map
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
    """Coerce numeric scalar to a finite float, rejecting booleans and NaN/Inf and normalizing -0.0."""
    if v is None or isinstance(v, bool):
        return None
    try:
        n = float(v)
        if not math.isfinite(n):
            return None
        return 0.0 if n == 0 else n
    except (TypeError, ValueError):
        return None


def valid_usd_inr(v):
    """Return finite USD/INR rate strictly within [40.0, 200.0], else None."""
    n = safe_float(v)
    return n if (n is not None and VALID_USD_INR_MIN <= n <= VALID_USD_INR_MAX) else None


_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]+")


def clean_str(v, default=None, max_len=2000):
    """Sanitize a scalar value to a bounded control-char-free string, rejecting dicts/lists/bools."""
    if v is None or isinstance(v, (dict, list, bool)):
        return default
    s = _CTRL_RE.sub(" ", str(v)).strip()
    return s[:max_len] if s else default


def clean_sub(raw_sub):
    """Sanitize a user subject key by stripping ASCII control characters and whitespace."""
    if raw_sub is None or isinstance(raw_sub, (dict, list, bool)):
        return ""
    return _CTRL_RE.sub("", str(raw_sub)).strip()


def sanitize_str_list(raw_val, max_items=20, max_len=300):
    """Filter a list strictly to bounded, non-empty, control-char-free plain strings."""
    if not isinstance(raw_val, list):
        return []
    out = []
    for elem in raw_val:
        if not isinstance(elem, str):
            continue
        cleaned = _CTRL_RE.sub(" ", elem).strip()
        if not cleaned:
            continue
        out.append(cleaned[:max_len])
        if len(out) >= max_items:
            break
    return out


def sanitize_sym(raw_sym, max_len=24):
    """Normalize a ticker symbol, stripping unsafe chars, leading punctuation, '..' runs, and trailing dots."""
    s = re.sub(r"[^A-Z0-9.&_-]+", "", str(raw_sym or "").upper().strip())
    s = re.sub(r"^[^A-Z0-9]+", "", s)
    while ".." in s:
        s = s.replace("..", ".")
    return s.strip(".")[:max_len].rstrip(".")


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
        if not math.isfinite(fv):
            return None
        return 0.0 if fv == 0 else fv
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
        if not math.isfinite(n):
            return None
        return 0.0 if n == 0 else -abs(n)
    m_sc = _SIGNED_CURR_RE.match(s)
    if m_sc:
        try:
            n = float(m_sc.group(2))
        except ValueError:
            return None
        if not math.isfinite(n):
            return None
        res = -n if m_sc.group(1) == "-" else n
        return 0.0 if res == 0 else res
    m_plain = _PLAIN_NUM_RE.match(s)
    if not m_plain:
        return None
    try:
        n = float(m_plain.group(1))
    except ValueError:
        return None
    if not math.isfinite(n):
        return None
    return 0.0 if n == 0 else n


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
