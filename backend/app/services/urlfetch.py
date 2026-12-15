"""Download one map image from a URL the DM typed, once, so the app never hotlinks it.

The server is the one fetching, so the URL is checked against server-side request forgery: http(s) only, ports 80
and 443 only, no user:password, and every address the host name resolves to must be a public internet address
(no localhost, private networks, link-local cloud metadata addresses...). The connection goes to the address that
was checked, so a second DNS answer can't swap in a private one. Redirects are followed by hand (3 at most) and
each one is checked the same way.
"""

from __future__ import annotations

import http.client
import ipaddress
import socket
import ssl
from urllib.parse import urljoin, urlsplit

TIMEOUT = 15
MAX_REDIRECTS = 3
USER_AGENT = "CharacterTablet-map-import/1"


class UrlFetchError(ValueError):
    """The URL can't be used. The message is meant for the user."""


def _public_ips(host: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise UrlFetchError(f"Couldn't find the server {host!r}") from None
    ips = sorted({i[4][0] for i in infos})
    for ip in ips:
        addr = ipaddress.ip_address(ip.split("%", 1)[0])
        if not addr.is_global or addr.is_multicast:
            raise UrlFetchError("That address is on a private or local network; only public web addresses work")
    if not ips:
        raise UrlFetchError(f"Couldn't find the server {host!r}")
    return ips


def check_url(url: str) -> tuple[str, str, int, str]:
    """(scheme, host, port, path?query) for a URL that may be fetched, else UrlFetchError."""
    if len(url) > 2000:
        raise UrlFetchError("That URL is too long")
    parts = urlsplit(url.strip())
    if parts.scheme not in ("http", "https"):
        raise UrlFetchError("Only http:// and https:// image links work")
    if parts.username or parts.password:
        raise UrlFetchError("Links with a user name or password aren't allowed")
    host = parts.hostname
    if not host:
        raise UrlFetchError("That URL has no server name")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError:
        raise UrlFetchError("That URL has an invalid port") from None
    if port not in (80, 443):
        raise UrlFetchError("Only links on the standard web ports (80 and 443) work")
    path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
    return parts.scheme, host, port, path


class _PinnedHTTPConnection(http.client.HTTPConnection):
    def __init__(self, host: str, port: int, ip: str):
        super().__init__(host, port, timeout=TIMEOUT)
        self._ip = ip

    def connect(self) -> None:
        self.sock = socket.create_connection((self._ip, self.port), self.timeout)


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host: str, port: int, ip: str):
        super().__init__(host, port, timeout=TIMEOUT, context=ssl.create_default_context())
        self._ip = ip

    def connect(self) -> None:
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def fetch(url: str, max_bytes: int) -> bytes:
    for _ in range(MAX_REDIRECTS + 1):
        scheme, host, port, path = check_url(url)
        ip = _public_ips(host, port)[0]
        cls = _PinnedHTTPSConnection if scheme == "https" else _PinnedHTTPConnection
        conn = cls(host, port, ip)
        try:
            conn.request("GET", path, headers={"User-Agent": USER_AGENT, "Accept": "image/*"})
            resp = conn.getresponse()
            if resp.status in (301, 302, 303, 307, 308):
                location = resp.getheader("Location")
                if not location:
                    raise UrlFetchError("The server redirected without saying where")
                url = urljoin(url, location)
                continue
            if resp.status != 200:
                raise UrlFetchError(f"The server answered {resp.status} {resp.reason}")
            length = resp.getheader("Content-Length")
            if length and length.isdigit() and int(length) > max_bytes:
                raise UrlFetchError(f"That image is too large ({max_bytes // (1024 * 1024)} MB max)")
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise UrlFetchError(f"That image is too large ({max_bytes // (1024 * 1024)} MB max)")
            return data
        except (OSError, http.client.HTTPException, ssl.SSLError) as e:
            raise UrlFetchError(f"Couldn't download the image ({type(e).__name__})") from None
        finally:
            conn.close()
    raise UrlFetchError("Too many redirects")
