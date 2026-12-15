import ipaddress
import socket
from urllib.parse import urlparse
from .config import settings

def validate_media_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError("media_url must use HTTPS")
    if not parsed.hostname:
        raise ValueError("media_url hostname is missing")
    host = parsed.hostname.lower().rstrip(".")
    if host not in settings.allowed_hosts:
        raise ValueError("media_url hostname is not allowlisted")
    # Resolve and reject private, loopback, link-local, reserved addresses.
    try:
        addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("media_url hostname cannot be resolved") from exc
    for item in addresses:
        ip = ipaddress.ip_address(item[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_unspecified:
            raise ValueError("media_url resolves to a non-public IP")
    return url
