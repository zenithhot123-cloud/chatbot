import json
import logging
import os
from typing import Dict, List
from dotenv import load_dotenv

from security.jwt import get_optional_redis_client

load_dotenv()

logger = logging.getLogger("tech101.chat.history")

CHAT_HISTORY_MAX_TURNS = max(1, int(os.getenv("CHAT_HISTORY_MAX_TURNS", 8)))
CHAT_HISTORY_MAX_MESSAGES = CHAT_HISTORY_MAX_TURNS * 2
CHAT_HISTORY_MAX_CHARS = 4000


def _history_key(guest_id: str) -> str:
    return f"chat_history:{guest_id}"


def _truncate_text(text: str) -> str:
    cleaned = text.strip()
    if len(cleaned) <= CHAT_HISTORY_MAX_CHARS:
        return cleaned
    return cleaned[:CHAT_HISTORY_MAX_CHARS]


async def get_chat_history(guest_id: str) -> List[Dict[str, str]]:
    """
    Fetch recent guest conversation turns from Redis.
    Fails open to empty history if Redis is unconfigured or temporarily unavailable.
    """
    client = get_optional_redis_client()
    if client is None:
        return []

    try:
        raw_items = await client.lrange(_history_key(guest_id), -CHAT_HISTORY_MAX_MESSAGES, -1)
        messages: List[Dict[str, str]] = []
        for raw in raw_items or []:
            try:
                parsed = json.loads(raw)
            except (TypeError, json.JSONDecodeError):
                continue
            role = parsed.get("role")
            text = parsed.get("text")
            if role in ("user", "model") and isinstance(text, str) and text:
                messages.append({"role": role, "text": text})
        return messages
    except Exception:
        logger.warning("Failed to load chat history from Redis for guest_id=%s; continuing statelessly", guest_id)
        return []


async def append_chat_turn(
    guest_id: str,
    user_text: str,
    model_text: str,
    ttl_seconds: int,
) -> None:
    """Atomically append a (user, model) turn pair, trim to the sliding window, and refresh TTL."""
    client = get_optional_redis_client()
    if client is None:
        return

    ttl = max(60, int(ttl_seconds))
    user_entry = json.dumps({"role": "user", "text": _truncate_text(user_text)})
    model_entry = json.dumps({"role": "model", "text": _truncate_text(model_text)})
    h_key = _history_key(guest_id)

    try:
        async with client.pipeline(transaction=True) as pipe:
            pipe.rpush(h_key, user_entry, model_entry)
            pipe.ltrim(h_key, -CHAT_HISTORY_MAX_MESSAGES, -1)
            pipe.expire(h_key, ttl)
            await pipe.execute()
    except Exception:
        logger.warning("Failed to persist chat turn in Redis for guest_id=%s", guest_id)


async def clear_chat_history(guest_id: str) -> bool:
    """Delete stored chat history for a guest session."""
    client = get_optional_redis_client()
    if client is None:
        return False

    try:
        await client.delete(_history_key(guest_id))
        return True
    except Exception:
        logger.warning("Failed to clear chat history in Redis for guest_id=%s", guest_id)
        return False
