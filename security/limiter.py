import ipaddress
import os
from typing import List, Optional, Union
from dotenv import load_dotenv
from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address

from security.jwt import decode_token

load_dotenv()

IPNetwork = Union[ipaddress.IPv4Network, ipaddress.IPv6Network]


def _parse_trusted_networks(raw: str) -> List[IPNetwork]:
    """Parse comma-separated proxy IPs or CIDR ranges (e.g. 127.0.0.1,10.0.0.0/8,173.245.48.0/20)."""
    networks: List[IPNetwork] = []
    for item in raw.split(","):
        item = item.strip()
        if not item:
            continue
        try:
            networks.append(ipaddress.ip_network(item, strict=False))
        except ValueError:
            pass
    return networks


TRUSTED_PROXY_IPS_RAW = os.getenv("TRUSTED_PROXY_IPS", "")
TRUSTED_PROXY_NETWORKS: List[IPNetwork] = _parse_trusted_networks(TRUSTED_PROXY_IPS_RAW)

REDIS_URL = os.getenv("REDIS_URL", "").strip()
STORAGE_URI = REDIS_URL if REDIS_URL else "memory://"


def _valid_ip(candidate: str) -> Optional[str]:
    """Validate and normalize an IPv4/IPv6 address string."""
    try:
        return str(ipaddress.ip_address(candidate.strip()))
    except ValueError:
        return None


def _is_trusted_proxy(ip_str: str) -> bool:
    """Return True if ip_str belongs to a configured trusted proxy IP or CIDR."""
    try:
        addr = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return False
    return any(addr in net for net in TRUSTED_PROXY_NETWORKS)


def get_real_client_ip(request: Request) -> str:
    """
    Extract the true client IP only when the direct peer is in TRUSTED_PROXY_IPS.
    Walks X-Forwarded-For from the RIGHT, skipping trusted proxy IPs so spoofed
    leftmost IPs added by an attacker are ignored.
    """
    peer_ip = get_remote_address(request)

    # Ignore all proxy headers unless the socket peer itself is a trusted proxy
    if not _is_trusted_proxy(peer_ip):
        return peer_ip

    xff = request.headers.get("X-Forwarded-For")
    if xff:
        for part in reversed(xff.split(",")):
            valid = _valid_ip(part)
            if valid and not _is_trusted_proxy(valid):
                return valid

    for header in ("CF-Connecting-IP", "X-Real-IP"):
        val = request.headers.get(header)
        if val:
            valid = _valid_ip(val)
            if valid and not _is_trusted_proxy(valid):
                return valid

    return peer_ip


def get_ip_rate_key(request: Request) -> str:
    """Prefixed IP rate-limit key so IP buckets never collide with guest session buckets."""
    return f"ip:{get_real_client_ip(request)}"


def get_guest_or_ip(request: Request) -> str:
    """Rate-limit key: extracts guest UUID from valid JWT header, falls back to real client IP."""
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1]
        try:
            payload = decode_token(token, expected_type="access")
            if payload.get("sub"):
                return str(payload["sub"])
        except Exception:
            pass
    return get_real_client_ip(request)


# Central Redis-backed limiter (falls back to in-memory when REDIS_URL is unset or unreachable)
limiter = Limiter(
    key_func=get_guest_or_ip,
    storage_uri=STORAGE_URI,
    strategy="moving-window",
    in_memory_fallback_enabled=bool(REDIS_URL),
    storage_options={"socket_connect_timeout": 2, "socket_timeout": 2} if REDIS_URL else {},
    key_prefix="tech101_ratelimit",
)
