#!/usr/bin/env python3
"""
TelePulse Python Telethon Bridge
Executes real Telethon MTProto operations via JSON stdin/stdout so sensitive
credentials (api_hash, session_string, 2FA password) never appear in process argv.
"""

import asyncio
import json
import os
import platform
import random
import sys
import time
from typing import Any, Dict, Optional

# Ensure workspace-local .pylibs is always discoverable even if system site-packages resets
APP_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCAL_PYLIBS = os.path.join(APP_ROOT, ".pylibs")
if os.path.isdir(LOCAL_PYLIBS) and LOCAL_PYLIBS not in sys.path:
    sys.path.insert(0, LOCAL_PYLIBS)


def json_out(payload: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, default=str) + "\n")
    sys.stdout.flush()


def normalize_phone(raw: str) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    digits = "".join(ch for ch in s if ch.isdigit())
    if not digits:
        return ""
    return f"+{digits}"


def build_proxy(proxy_cfg: Optional[Dict[str, Any]]) -> Optional[tuple]:
    if not proxy_cfg or not proxy_cfg.get("enabled"):
        return None
    host = str(proxy_cfg.get("host") or "").strip()
    port = int(proxy_cfg.get("port") or 0)
    if not host or port <= 0:
        return None
    ptype = str(proxy_cfg.get("type") or "socks5").lower()
    username = str(proxy_cfg.get("username") or "").strip() or None
    password = str(proxy_cfg.get("password") or "").strip() or None
    try:
        import socks  # PySocks if available

        proto = socks.HTTP if ptype == "http" else (socks.SOCKS4 if ptype == "socks4" else socks.SOCKS5)
        if username and password:
            return (proto, host, port, True, username, password)
        return (proto, host, port)
    except ImportError:
        return None


async def handle_action(req: Dict[str, Any]) -> Dict[str, Any]:
    action = str(req.get("action") or "").strip()

    try:
        import telethon
        from telethon import TelegramClient, errors
        from telethon.sessions import StringSession
    except Exception as exc:
        return {
            "success": False,
            "installed": False,
            "error": f"Telethon import failed: {exc}",
        }

    if action == "status":
        deps = {}
        for pkg in ("telethon", "pyaes", "rsa", "pyasn1", "cryptg"):
            try:
                mod = __import__(pkg)
                deps[pkg] = getattr(mod, "__version__", "installed")
            except Exception:
                deps[pkg] = None
        return {
            "success": True,
            "installed": True,
            "telethonVersion": getattr(telethon, "__version__", "unknown"),
            "telethonPath": getattr(telethon, "__file__", ""),
            "pythonVersion": platform.python_version(),
            "pythonExecutable": sys.executable,
            "localPylibsExists": os.path.isdir(LOCAL_PYLIBS),
            "packages": deps,
        }

    if action == "inspect_session":
        raw_session = str(req.get("sessionString") or "").strip()
        if not raw_session:
            return {"success": False, "error": "sessionString is required."}
        try:
            sess = StringSession(raw_session)
            return {
                "success": True,
                "valid": True,
                "dcId": sess.dc_id,
                "serverAddress": sess.server_address,
                "port": sess.port,
            }
        except Exception as exc:
            return {"success": False, "valid": False, "error": f"Invalid Telethon StringSession: {exc}"}

    api_id_raw = str(req.get("apiId") or "").strip()
    api_hash = str(req.get("apiHash") or "").strip()
    if not api_id_raw.isdigit() or not api_hash:
        return {"success": False, "error": "Valid numeric apiId and apiHash are required."}
    api_id = int(api_id_raw)
    proxy = build_proxy(req.get("proxy"))

    if action == "send_code":
        phone = normalize_phone(req.get("phone") or "")
        if not phone:
            return {"success": False, "error": "Valid international phone number is required."}
        client = TelegramClient(StringSession(), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=15)
        try:
            await client.connect()
            sent = await client.send_code_request(phone)
            pending_session = client.session.save()
            sent_type_obj = getattr(sent, "type", None)
            next_type_obj = getattr(sent, "next_type", None)
            sent_type = type(sent_type_obj).__name__ if sent_type_obj else "SentCode"
            next_type = type(next_type_obj).__name__ if next_type_obj else None
            resend_timeout = int(getattr(sent, "timeout", 0) or 0)
            is_via_app = "App" in sent_type
            if is_via_app:
                delivery_channel = "telegram_app"
                delivery_label = "Telegram App (+42777 Service Chat)"
                user_msg = (
                    f"Telegram sent the 5-digit OTP to your active Telegram app (+42777) for {phone} — NOT via SMS."
                )
            elif "Sms" in sent_type:
                delivery_channel = "sms"
                delivery_label = "SMS Text Message"
                user_msg = f"Telegram sent the OTP via SMS to {phone}."
            elif "Call" in sent_type:
                delivery_channel = "call"
                delivery_label = "Phone Call Verification"
                user_msg = f"Telegram initiated a verification call to {phone}."
            else:
                delivery_channel = "mtproto"
                delivery_label = sent_type
                user_msg = f"Telegram sent the OTP via {sent_type} to {phone}."
            return {
                "success": True,
                "phone": phone,
                "phoneCodeHash": sent.phone_code_hash,
                "pendingSessionString": pending_session,
                "deliveryType": sent_type,
                "deliveryChannel": delivery_channel,
                "deliveryLabel": delivery_label,
                "isCodeViaApp": is_via_app,
                "nextDeliveryType": next_type,
                "resendTimeoutSec": resend_timeout or (60 if is_via_app else 0),
                "message": user_msg,
                "dcId": getattr(client.session, "dc_id", None),
            }
        except errors.FloodWaitError as fw:
            return {"success": False, "error": f"FLOOD_WAIT_{fw.seconds}", "floodWaitSeconds": fw.seconds}
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        finally:
            await client.disconnect()

    if action == "sign_in":
        phone = normalize_phone(req.get("phone") or "")
        code = str(req.get("code") or "").strip()
        phone_code_hash = str(req.get("phoneCodeHash") or "").strip()
        password = str(req.get("password") or "").strip()
        pending_session = str(req.get("pendingSessionString") or "").strip()
        if not pending_session:
            return {"success": False, "error": "pendingSessionString is required to complete Telethon sign-in."}
        client = TelegramClient(
            StringSession(pending_session), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=15
        )
        try:
            await client.connect()
            try:
                if code and phone_code_hash and not req.get("passwordOnly"):
                    await client.sign_in(phone=phone, code=code, phone_code_hash=phone_code_hash)
                elif password:
                    await client.sign_in(password=password)
                else:
                    return {"success": False, "error": "OTP code or 2FA password is required."}
            except errors.SessionPasswordNeededError:
                if password:
                    await client.sign_in(password=password)
                else:
                    return {
                        "success": False,
                        "requires2FA": True,
                        "pendingSessionString": client.session.save(),
                        "error": "Two-Step Verification (2FA) password is required.",
                    }
            me = await client.get_me()
            saved_session = client.session.save()
            return {
                "success": True,
                "sessionString": saved_session,
                "dcId": getattr(client.session, "dc_id", None),
                "account": {
                    "id": str(getattr(me, "id", "")),
                    "firstName": getattr(me, "first_name", "") or "Telegram",
                    "lastName": getattr(me, "last_name", "") or "",
                    "username": getattr(me, "username", "") or "",
                    "phone": normalize_phone(getattr(me, "phone", "") or phone),
                    "isPremium": bool(getattr(me, "premium", False)),
                    "dcId": getattr(client.session, "dc_id", None),
                },
            }
        except errors.FloodWaitError as fw:
            return {"success": False, "error": f"FLOOD_WAIT_{fw.seconds}", "floodWaitSeconds": fw.seconds}
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        finally:
            await client.disconnect()

    session_string = str(req.get("sessionString") or "").strip()
    if not session_string:
        return {"success": False, "error": "Telethon sessionString is required."}

    if action == "verify_session":
        t0 = time.time()
        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=15
        )
        try:
            await client.connect()
            authorized = await client.is_user_authorized()
            if not authorized:
                return {"success": False, "authorized": False, "error": "Session is not authorized (expired or revoked)."}
            me = await client.get_me()
            return {
                "success": True,
                "authorized": True,
                "latencyMs": int((time.time() - t0) * 1000),
                "dcId": getattr(client.session, "dc_id", None),
                "account": {
                    "id": str(getattr(me, "id", "")),
                    "firstName": getattr(me, "first_name", "") or "Telegram",
                    "lastName": getattr(me, "last_name", "") or "",
                    "username": getattr(me, "username", "") or "",
                    "phone": normalize_phone(getattr(me, "phone", "") or ""),
                    "isPremium": bool(getattr(me, "premium", False)),
                    "dcId": getattr(client.session, "dc_id", None),
                },
            }
        except Exception as exc:
            return {"success": False, "authorized": False, "error": str(exc)}
        finally:
            await client.disconnect()

    if action == "send_message":
        from telethon.tl.functions.contacts import ImportContactsRequest, ResolvePhoneRequest
        from telethon.tl.types import (
            DocumentAttributeAnimated,
            DocumentAttributeAudio,
            DocumentAttributeFilename,
            DocumentAttributeSticker,
            DocumentAttributeVideo,
            InputPhoneContact,
            InputStickerSetEmpty,
        )
        import re as _re

        target = str(req.get("target") or "").strip()
        fallback_username = str(req.get("fallbackUsername") or "").strip().lstrip("@")
        fallback_phone = normalize_phone(req.get("fallbackPhone") or "")
        first_name = str(req.get("firstName") or "Customer").strip() or "Customer"
        text = str(req.get("text") or "").strip()
        parse_mode = req.get("parseMode") or None
        if parse_mode not in ("html", "md", "markdown"):
            parse_mode = None

        media_path = str(req.get("mediaPath") or "").strip()
        media_type = str(req.get("mediaType") or "").strip().lower()
        file_name = str(req.get("fileName") or "").strip()
        mime_type = str(req.get("mimeType") or "").strip().lower()
        try:
            duration_sec = int(float(req.get("durationSec") or 0))
        except Exception:
            duration_sec = 0

        has_media = bool(media_path)
        if has_media:
            media_dir = os.path.realpath(os.path.join(APP_ROOT, ".telepulse-media"))
            resolved_media = os.path.realpath(media_path)
            if not resolved_media.startswith(media_dir + os.sep) or not os.path.isfile(resolved_media):
                return {"success": False, "error": "Attachment file is missing or outside the secure media store."}
            media_path = resolved_media

        if (not target and not fallback_username and not fallback_phone) or (not text and not has_media):
            return {"success": False, "error": "target and text (or mediaPath) are required."}
        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=30
        )
        try:
            await client.connect()
            if not await client.is_user_authorized():
                return {"success": False, "error": "Telethon session is not authorized."}

            resolved_entity: Any = None
            last_err: Optional[Exception] = None

            candidates = []
            if fallback_username:
                candidates.append(f"@{fallback_username}")
            if target:
                candidates.append(target)
            if fallback_phone and fallback_phone not in candidates:
                candidates.append(fallback_phone)

            # Warm recent dialogs once if target looks like a numeric UID or direct lookup fails
            dialogs_warmed = False
            dialog_by_uid: Dict[str, Any] = {}

            async def warm_dialogs() -> None:
                nonlocal dialogs_warmed
                if dialogs_warmed:
                    return
                dialogs_warmed = True
                try:
                    async for dlg in client.iter_dialogs(limit=100):
                        ent = dlg.entity
                        ent_id = str(getattr(ent, "id", "") or dlg.id or "")
                        if ent_id:
                            dialog_by_uid[ent_id] = ent
                except Exception:
                    pass

            for cand in candidates:
                try:
                    is_uid = cand.lstrip("-").isdigit() and len(cand) >= 5 and not cand.startswith("+")
                    if is_uid:
                        await warm_dialogs()
                        if cand in dialog_by_uid:
                            resolved_entity = dialog_by_uid[cand]
                            break
                        resolved_entity = await client.get_entity(int(cand))
                        break
                    resolved_entity = await client.get_entity(cand)
                    break
                except Exception as exc:
                    last_err = exc
                    if not dialogs_warmed:
                        await warm_dialogs()
                        clean_cand = cand.lstrip("@")
                        if cand.lstrip("-").isdigit() and cand in dialog_by_uid:
                            resolved_entity = dialog_by_uid[cand]
                            break
                        for ent in dialog_by_uid.values():
                            ent_uname = str(getattr(ent, "username", "") or "").lower()
                            if clean_cand and ent_uname and ent_uname == clean_cand.lower():
                                resolved_entity = ent
                                break
                        if resolved_entity is not None:
                            break

            if resolved_entity is None and fallback_phone:
                try:
                    rp = await client(ResolvePhoneRequest(phone=fallback_phone.lstrip("+")))
                    if getattr(rp, "users", None):
                        resolved_entity = rp.users[0]
                except Exception as exc:
                    last_err = exc

            if resolved_entity is None and fallback_phone:
                try:
                    imp = await client(
                        ImportContactsRequest(
                            [
                                InputPhoneContact(
                                    client_id=random.randint(1, 900000000),
                                    phone=fallback_phone,
                                    first_name=first_name,
                                    last_name="",
                                )
                            ]
                        )
                    )
                    if getattr(imp, "users", None):
                        resolved_entity = imp.users[0]
                except Exception as exc:
                    last_err = exc

            if resolved_entity is None:
                return {
                    "success": False,
                    "error": str(last_err) if last_err else f"Could not resolve Telegram recipient '{target or fallback_phone}'.",
                }

            if has_media:
                is_placeholder = bool(
                    _re.match(r"^\[(Attachment|Photo|Video|Audio|Voice|GIF|Sticker|Document)\b", text, _re.IGNORECASE)
                )
                caption = None if (not text or is_placeholder or media_type == "sticker") else text
                attrs: list[Any] = []
                safe_file_name = _re.sub(r'[\\/:*?"<>|]+', "_", file_name).strip() if file_name else os.path.basename(media_path)
                if media_type == "gif":
                    attrs.append(DocumentAttributeAnimated())
                elif media_type == "sticker":
                    attrs.append(DocumentAttributeSticker(alt="", stickerset=InputStickerSetEmpty()))
                elif media_type == "voice":
                    attrs.append(DocumentAttributeAudio(duration=max(1, duration_sec or 1), voice=True))
                elif media_type == "audio":
                    attrs.append(
                        DocumentAttributeAudio(
                            duration=max(0, duration_sec),
                            voice=False,
                            title=safe_file_name or "Audio",
                        )
                    )
                elif media_type == "video":
                    attrs.append(
                        DocumentAttributeVideo(
                            duration=max(0, duration_sec),
                            w=0,
                            h=0,
                            supports_streaming=True,
                        )
                    )
                if media_type in ("document", "audio", "video") and safe_file_name:
                    attrs.append(DocumentAttributeFilename(file_name=safe_file_name))

                msg = await client.send_file(
                    resolved_entity,
                    file=media_path,
                    caption=caption,
                    parse_mode=parse_mode if caption else None,
                    voice_note=(media_type == "voice"),
                    supports_streaming=(media_type == "video"),
                    force_document=(media_type == "document"),
                    attributes=attrs if attrs else None,
                )
            else:
                msg = await client.send_message(resolved_entity, text, parse_mode=parse_mode)
            return {
                "success": True,
                "messageId": getattr(msg, "id", None),
                "date": str(getattr(msg, "date", "")),
                "target": target or fallback_username or fallback_phone,
                "resolvedUserId": str(getattr(resolved_entity, "id", "") or "") or None,
                "resolvedUsername": str(getattr(resolved_entity, "username", "") or "").lstrip("@") or None,
            }
        except errors.FloodWaitError as fw:
            return {"success": False, "error": f"FLOOD_WAIT_{fw.seconds}", "floodWaitSeconds": fw.seconds}
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        finally:
            await client.disconnect()

    if action == "fetch_recent_messages":
        import hashlib as _hashlib

        dialog_limit = max(1, min(25, int(req.get("dialogLimit") or 12)))
        per_dialog = max(1, min(20, int(req.get("messagesPerDialog") or 8)))
        download_media = bool(req.get("downloadMedia", True))
        max_bytes = 8 * 1024 * 1024
        media_dir = os.path.join(APP_ROOT, ".telepulse-media")
        os.makedirs(media_dir, exist_ok=True)

        mime_to_ext = {
            "image/jpeg": "jpg",
            "image/jpg": "jpg",
            "image/png": "png",
            "image/webp": "webp",
            "image/gif": "gif",
            "image/avif": "avif",
            "video/mp4": "mp4",
            "video/webm": "webm",
            "video/quicktime": "mov",
            "video/3gpp": "3gp",
            "audio/ogg": "ogg",
            "audio/opus": "opus",
            "audio/mpeg": "mp3",
            "audio/mp3": "mp3",
            "audio/mp4": "m4a",
            "audio/x-m4a": "m4a",
            "audio/wav": "wav",
            "audio/webm": "weba",
            "audio/aac": "aac",
            "application/pdf": "pdf",
            "text/plain": "txt",
            "text/csv": "csv",
            "application/zip": "zip",
        }
        blocked_exts = (".html", ".htm", ".svg", ".js", ".mjs", ".php", ".exe", ".bat", ".sh", ".ps1", ".dll")

        def fmt_size(n: int) -> str:
            return f"{n / (1024 * 1024):.1f} MB" if n > 1024 * 1024 else f"{max(1, round(n / 1024))} KB"

        def safe_ext(mime: str, fname: str) -> Optional[str]:
            clean = str(mime or "").split(";")[0].strip().lower()
            if clean in mime_to_ext:
                return mime_to_ext[clean]
            if "." in fname:
                cand = fname.rsplit(".", 1)[-1].lower()
                if cand in mime_to_ext.values():
                    return cand
            return None

        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=25
        )
        try:
            await client.connect()
            if not await client.is_user_authorized():
                return {"success": False, "error": "Telethon session is not authorized."}

            items = []
            async for dlg in client.iter_dialogs(limit=dialog_limit):
                if not dlg.is_user:
                    continue
                ent = dlg.entity
                if getattr(ent, "bot", False) or getattr(ent, "deleted", False):
                    continue
                peer_id = str(getattr(ent, "id", "") or dlg.id or "").strip()
                if not peer_id:
                    continue
                peer_username = str(getattr(ent, "username", "") or "").lstrip("@").strip()
                peer_phone = normalize_phone(str(getattr(ent, "phone", "") or ""))
                first = str(getattr(ent, "first_name", "") or "").strip()
                last = str(getattr(ent, "last_name", "") or "").strip()
                peer_name = f"{first} {last}".strip() or (f"@{peer_username}" if peer_username else "") or peer_phone or f"Telegram User {peer_id}"
                access_hash = getattr(ent, "access_hash", None)

                peer_avatar_url = ""
                if download_media:
                    try:
                        ent_photo = getattr(ent, "photo", None)
                        photo_id = getattr(ent_photo, "photo_id", None) if ent_photo is not None else None
                        if photo_id:
                            av_hex = _hashlib.sha256(f"avatar:tl:{peer_id}:{photo_id}".encode("utf-8")).hexdigest()[:32]
                            av_name = f"{av_hex}.jpg"
                            av_path = os.path.join(media_dir, av_name)
                            if not os.path.isfile(av_path):
                                saved_av = await client.download_profile_photo(ent, file=av_path, download_big=False)
                                if not saved_av or not os.path.isfile(av_path):
                                    if os.path.isfile(av_path):
                                        os.remove(av_path)
                            if os.path.isfile(av_path):
                                av_size = os.path.getsize(av_path)
                                if 0 < av_size <= 2 * 1024 * 1024:
                                    peer_avatar_url = f"/api/media/{av_name}"
                                else:
                                    os.remove(av_path)
                    except Exception:
                        pass

                msgs = await client.get_messages(ent, limit=per_dialog)
                for m in reversed(msgs):
                    if m is None:
                        continue
                    msg_id = getattr(m, "id", None)
                    is_out = bool(getattr(m, "out", False))
                    text_val = str(getattr(m, "message", "") or "").strip()
                    media_obj = getattr(m, "media", None)
                    attachment_info: Optional[Dict[str, Any]] = None

                    if media_obj is not None:
                        cls_name = type(media_obj).__name__
                        att_type = "document"
                        mime = "application/octet-stream"
                        fname = ""
                        dur_sec = 0
                        too_big = False

                        if "Photo" in cls_name:
                            att_type = "photo"
                            mime = "image/jpeg"
                            fname = f"telegram_photo_{msg_id or int(time.time())}.jpg"
                        elif "Document" in cls_name and getattr(media_obj, "document", None) is not None:
                            doc = media_obj.document
                            mime = str(getattr(doc, "mime_type", "") or "application/octet-stream").split(";")[0].strip().lower()
                            doc_size = int(getattr(doc, "size", 0) or 0)
                            if doc_size > max_bytes:
                                too_big = True
                            attrs = list(getattr(doc, "attributes", None) or [])
                            is_sticker = any("Sticker" in type(a).__name__ for a in attrs)
                            is_anim = any("Animated" in type(a).__name__ for a in attrs)
                            audio_attr = next((a for a in attrs if "Audio" in type(a).__name__), None)
                            video_attr = next((a for a in attrs if "Video" in type(a).__name__), None)
                            file_attr = next((a for a in attrs if getattr(a, "file_name", None)), None)
                            fname = str(getattr(file_attr, "file_name", "") or "").strip()

                            if is_sticker:
                                att_type = "sticker"
                                if not fname:
                                    fname = f"sticker_{msg_id}.{'webm' if 'webm' in mime else 'webp'}"
                            elif is_anim or mime == "image/gif":
                                att_type = "gif"
                                if not fname:
                                    fname = f"animation_{msg_id}.{'gif' if 'gif' in mime else 'mp4'}"
                            elif audio_attr is not None:
                                is_voice = bool(getattr(audio_attr, "voice", False))
                                att_type = "voice" if is_voice else "audio"
                                dur_sec = max(1, int(round(float(getattr(audio_attr, "duration", 0) or 0))))
                                if not fname:
                                    fname = f"voice_{msg_id}.ogg" if is_voice else (str(getattr(audio_attr, "title", "") or "") or f"audio_{msg_id}.mp3")
                            elif video_attr is not None or mime.startswith("video/"):
                                att_type = "video"
                                if video_attr is not None:
                                    dur_sec = max(0, int(round(float(getattr(video_attr, "duration", 0) or 0))))
                                if not fname:
                                    fname = f"video_{msg_id}.mp4"
                            elif mime.startswith("image/"):
                                att_type = "photo"
                                if not fname:
                                    fname = f"image_{msg_id}.{safe_ext(mime, fname) or 'jpg'}"
                            elif mime.startswith("audio/"):
                                att_type = "audio"
                                if not fname:
                                    fname = f"audio_{msg_id}.{safe_ext(mime, fname) or 'mp3'}"
                            else:
                                att_type = "document"
                                if not fname:
                                    fname = f"document_{msg_id}"
                        else:
                            if not text_val:
                                if "Geo" in cls_name:
                                    text_val = "[Location]"
                                elif "Contact" in cls_name:
                                    text_val = "[Contact Card]"
                                elif "Poll" in cls_name:
                                    text_val = "[Poll]"
                                else:
                                    text_val = "[Media Attachment]"

                        if not text_val:
                            label_map = {
                                "photo": "[Photo]",
                                "video": "[Video]",
                                "audio": f"[Audio: {fname}]" if fname else "[Audio]",
                                "voice": "[Voice Note]",
                                "gif": "[GIF]",
                                "sticker": "[Sticker]",
                                "document": f"[Document: {fname}]" if fname else "[Document]",
                            }
                            text_val = label_map.get(att_type, "[Media Attachment]")

                        ext = safe_ext(mime, fname)
                        if (
                            download_media
                            and not too_big
                            and ext
                            and not fname.lower().endswith(blocked_exts)
                            and ("Photo" in cls_name or "Document" in cls_name)
                        ):
                            try:
                                # Deterministic ID per message so repeated polls reuse the same file instead of duplicating disk usage
                                stable_hex = _hashlib.sha256(f"tl:{peer_id}:{msg_id}:{fname}".encode("utf-8")).hexdigest()[:32]
                                out_name = f"{stable_hex}.{ext}"
                                out_path = os.path.join(media_dir, out_name)
                                if not os.path.isfile(out_path):
                                    saved_path = await client.download_media(m, file=out_path)
                                    if not saved_path or not os.path.isfile(out_path):
                                        if os.path.isfile(out_path):
                                            os.remove(out_path)
                                if os.path.isfile(out_path):
                                    fsize = os.path.getsize(out_path)
                                    if 0 < fsize <= max_bytes:
                                        attachment_info = {
                                            "type": att_type,
                                            "name": fname or out_name,
                                            "size": fmt_size(fsize),
                                            "url": f"/api/media/{out_name}",
                                            "mimeType": mime if "/" in mime else "application/octet-stream",
                                        }
                                        if dur_sec > 0:
                                            attachment_info["durationSec"] = dur_sec
                                    else:
                                        os.remove(out_path)
                            except Exception:
                                pass

                    if not text_val and attachment_info is None:
                        continue

                    msg_date = getattr(m, "date", None)
                    ts_iso = msg_date.isoformat() if msg_date is not None and hasattr(msg_date, "isoformat") else ""
                    items.append(
                        {
                            "messageId": str(msg_id or ""),
                            "peerId": peer_id,
                            "peerUsername": peer_username,
                            "peerPhone": peer_phone,
                            "peerAccessHash": str(access_hash) if access_hash is not None else "",
                            "peerName": peer_name,
                            "peerAvatarUrl": peer_avatar_url,
                            "outgoing": is_out,
                            "text": text_val,
                            "timestamp": ts_iso,
                            "attachment": attachment_info,
                        }
                    )

            return {"success": True, "messages": items}
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        finally:
            await client.disconnect()

    if action == "fetch_profile_photos":
        import hashlib as _hashlib

        limit = max(1, min(60, int(req.get("limit") or 30)))
        target_ids = {str(x).strip() for x in (req.get("peerIds") or []) if str(x).strip()}
        target_usernames = {str(x).lstrip("@").strip().lower() for x in (req.get("usernames") or []) if str(x).strip()}
        media_dir = os.path.join(APP_ROOT, ".telepulse-media")
        os.makedirs(media_dir, exist_ok=True)
        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=20
        )
        try:
            await client.connect()
            if not await client.is_user_authorized():
                return {"success": False, "error": "Telethon session is not authorized."}
            photos = []
            seen_ids = set()
            async for dlg in client.iter_dialogs(limit=max(limit, 40)):
                if not dlg.is_user:
                    continue
                ent = dlg.entity
                if getattr(ent, "bot", False) or getattr(ent, "deleted", False):
                    continue
                peer_id = str(getattr(ent, "id", "") or dlg.id or "").strip()
                peer_username = str(getattr(ent, "username", "") or "").lstrip("@").strip().lower()
                if not peer_id or peer_id in seen_ids:
                    continue
                if target_ids or target_usernames:
                    if peer_id not in target_ids and (not peer_username or peer_username not in target_usernames):
                        continue
                ent_photo = getattr(ent, "photo", None)
                photo_id = getattr(ent_photo, "photo_id", None) if ent_photo is not None else None
                if not photo_id:
                    continue
                seen_ids.add(peer_id)
                try:
                    av_hex = _hashlib.sha256(f"avatar:tl:{peer_id}:{photo_id}".encode("utf-8")).hexdigest()[:32]
                    av_name = f"{av_hex}.jpg"
                    av_path = os.path.join(media_dir, av_name)
                    if not os.path.isfile(av_path):
                        saved_av = await client.download_profile_photo(ent, file=av_path, download_big=False)
                        if not saved_av or not os.path.isfile(av_path):
                            if os.path.isfile(av_path):
                                os.remove(av_path)
                    if os.path.isfile(av_path):
                        av_size = os.path.getsize(av_path)
                        if 0 < av_size <= 2 * 1024 * 1024:
                            photos.append(
                                {
                                    "peerId": peer_id,
                                    "username": peer_username,
                                    "phone": normalize_phone(str(getattr(ent, "phone", "") or "")),
                                    "avatarUrl": f"/api/media/{av_name}",
                                }
                            )
                        else:
                            os.remove(av_path)
                except Exception:
                    continue
                if len(photos) >= limit:
                    break
            return {"success": True, "photos": photos}
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        finally:
            await client.disconnect()

    if action == "fetch_dialogs":
        limit = max(1, min(50, int(req.get("limit") or 20)))
        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=15
        )
        try:
            await client.connect()
            if not await client.is_user_authorized():
                return {"success": False, "error": "Telethon session is not authorized."}
            dialogs = []
            async for dialog in client.iter_dialogs(limit=limit):
                ent = dialog.entity
                dialogs.append(
                    {
                        "id": str(dialog.id),
                        "name": dialog.name or "Unnamed",
                        "username": getattr(ent, "username", "") or "",
                        "isUser": bool(dialog.is_user),
                        "isGroup": bool(dialog.is_group),
                        "isChannel": bool(dialog.is_channel),
                        "unreadCount": int(dialog.unread_count or 0),
                        "lastMessage": (dialog.message.message[:160] if dialog.message and dialog.message.message else ""),
                        "date": str(dialog.date or ""),
                    }
                )
            return {"success": True, "dialogs": dialogs}
        except Exception as exc:
            return {"success": False, "error": str(exc)}
        finally:
            await client.disconnect()

    if action == "bulk_send":
        from telethon.tl.functions.contacts import ImportContactsRequest, ResolvePhoneRequest
        from telethon.tl.types import InputPhoneContact

        targets = req.get("targets") or []
        text = str(req.get("text") or "").strip()
        delay_sec = max(0.5, min(30.0, float(req.get("delaySeconds") or 1.5)))
        parse_mode = req.get("parseMode") or None
        if parse_mode not in ("html", "md", "markdown"):
            parse_mode = None
        if not isinstance(targets, list) or not targets or not text:
            return {"success": False, "error": "targets list and text are required."}
        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=20
        )
        results = []
        sent_count = 0
        failed_count = 0
        try:
            await client.connect()
            if not await client.is_user_authorized():
                return {"success": False, "error": "Telethon session is not authorized."}
            for idx, raw_target in enumerate(targets[:100]):
                t = str(raw_target or "").strip()
                if not t:
                    continue
                try:
                    entity_arg: Any = int(t) if (t.lstrip("-").isdigit() and len(t) >= 5 and not t.startswith("+")) else t
                    resolved_target: Any = None
                    try:
                        resolved_target = await client.get_entity(entity_arg)
                    except Exception as lookup_exc:
                        digits = "".join(ch for ch in t if ch.isdigit())
                        if digits and (t.startswith("+") or (len(digits) >= 7 and not t.startswith("@"))):
                            e164 = f"+{digits}"
                            try:
                                rp = await client(ResolvePhoneRequest(phone=digits))
                                if getattr(rp, "users", None):
                                    resolved_target = rp.users[0]
                            except Exception:
                                pass
                            if resolved_target is None:
                                imp = await client(
                                    ImportContactsRequest(
                                        [
                                            InputPhoneContact(
                                                client_id=random.randint(1, 900000000),
                                                phone=e164,
                                                first_name="Customer",
                                                last_name="",
                                            )
                                        ]
                                    )
                                )
                                if getattr(imp, "users", None):
                                    resolved_target = imp.users[0]
                        if resolved_target is None:
                            raise lookup_exc

                    msg = await client.send_message(resolved_target, text, parse_mode=parse_mode)
                    sent_count += 1
                    results.append({"target": t, "ok": True, "messageId": getattr(msg, "id", None)})
                except errors.FloodWaitError as fw:
                    failed_count += 1
                    results.append({"target": t, "ok": False, "error": f"FLOOD_WAIT_{fw.seconds}"})
                    break
                except Exception as exc:
                    failed_count += 1
                    results.append({"target": t, "ok": False, "error": str(exc)})
                if idx < len(targets) - 1:
                    await asyncio.sleep(delay_sec)
            return {
                "success": True,
                "sentCount": sent_count,
                "failedCount": failed_count,
                "results": results,
            }
        except Exception as exc:
            return {"success": False, "error": str(exc), "results": results}
        finally:
            await client.disconnect()

    if action == "resolve_and_send":
        from telethon.tl.functions.contacts import (
            DeleteContactsRequest,
            ImportContactsRequest,
            ResolvePhoneRequest,
        )
        from telethon.tl.types import InputPhoneContact

        recipients = req.get("recipients") or []
        template = str(req.get("text") or "").strip()
        resolve_only = bool(req.get("resolveOnly"))
        min_delay = max(0.5, min(60.0, float(req.get("minDelaySeconds") or 4.0)))
        max_delay = max(min_delay, min(60.0, float(req.get("maxDelaySeconds") or 8.0)))
        parse_mode = req.get("parseMode") or None
        if parse_mode not in ("html", "md", "markdown"):
            parse_mode = None
        if not isinstance(recipients, list) or not recipients:
            return {"success": False, "error": "recipients list is required."}
        if not resolve_only and not template:
            return {"success": False, "error": "Message template text is required."}

        async def resolve_active_target(
            client_obj: TelegramClient,
            phone_str: str,
            fname: str,
            lname: str = "",
            fallback_username: str = "",
            fallback_user_id: str = "",
            dialog_phone_map: dict | None = None,
        ):
            # 1. If target itself is @username or numeric user_id, resolve directly
            if phone_str.startswith("@") or (phone_str.lstrip("-").isdigit() and not phone_str.startswith("+") and len(phone_str) >= 5):
                ent_arg: Any = int(phone_str) if phone_str.lstrip("-").isdigit() else phone_str
                return await client_obj.get_entity(ent_arg), "direct_handle"

            # 1b. Match against warmed dialog entities by normalized phone digits
            digits_only = "".join(ch for ch in phone_str if ch.isdigit())
            if dialog_phone_map and digits_only in dialog_phone_map:
                return dialog_phone_map[digits_only], "dialog_cache"

            # 2. Check session cache / existing contacts
            try:
                cached = await client_obj.get_entity(phone_str)
                if cached is not None:
                    return cached, "session_cache"
            except ValueError:
                pass

            # 3. Try contacts.ResolvePhone first (doesn't burn ImportContacts slots)
            try:
                rp = await client_obj(ResolvePhoneRequest(phone=phone_str.lstrip("+")))
                if getattr(rp, "users", None):
                    return rp.users[0], "resolve_phone"
            except errors.PhoneNotOccupiedError:
                pass
            except Exception:
                pass

            # 4. Try contacts.ImportContacts with unique client_id & retry_contacts backoff
            last_reason = "not_found_or_privacy"
            for attempt in range(3):
                cid = random.randint(1, 900000000)
                contact = InputPhoneContact(
                    client_id=cid,
                    phone=phone_str,
                    first_name=fname or "Contact",
                    last_name=lname or "",
                )
                res = await client_obj(ImportContactsRequest([contact]))
                if getattr(res, "users", None):
                    user_obj = res.users[0]
                    if resolve_only:
                        try:
                            await client_obj(DeleteContactsRequest(id=[user_obj]))
                        except Exception:
                            pass
                    return user_obj, "import_contacts"
                retry_ids = getattr(res, "retry_contacts", None) or []
                if retry_ids:
                    last_reason = "retry_contacts_throttled"
                    if attempt < 2:
                        await asyncio.sleep(2.5 * (attempt + 1))
                        continue
                elif getattr(res, "popular_invites", None):
                    last_reason = "phone_not_occupied_or_privacy"
                break

            # 5. Optional fallback to @username or numeric user_id if provided alongside phone number
            if fallback_username:
                handle = fallback_username if fallback_username.startswith("@") else f"@{fallback_username}"
                try:
                    ent = await client_obj.get_entity(handle)
                    if ent is not None:
                        return ent, "username_fallback"
                except Exception:
                    pass

            if fallback_user_id and fallback_user_id.lstrip("-").isdigit():
                try:
                    ent = await client_obj.get_entity(int(fallback_user_id))
                    if ent is not None:
                        return ent, "userid_fallback"
                except Exception:
                    pass

            return None, last_reason

        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=20
        )
        results = []
        sent_count = 0
        resolved_count = 0
        skipped_count = 0
        failed_count = 0
        try:
            await client.connect()
            if not await client.is_user_authorized():
                return {"success": False, "error": "Telethon session is not authorized."}
            dialog_phone_map: dict = {}
            try:
                async for dlg in client.iter_dialogs(limit=80):
                    ent = dlg.entity
                    ent_phone = "".join(ch for ch in str(getattr(ent, "phone", "") or "") if ch.isdigit())
                    if ent_phone:
                        dialog_phone_map[ent_phone] = ent
            except Exception:
                pass

            capped = recipients[:100]
            for idx, item in enumerate(capped):
                if isinstance(item, dict):
                    raw_phone = str(item.get("phone") or item.get("target") or "").strip()
                    first_name = str(item.get("first_name") or item.get("firstName") or "there").strip() or "there"
                    last_name = str(item.get("last_name") or item.get("lastName") or "").strip()
                    fallback_username = str(item.get("username") or item.get("fallbackUsername") or "").strip()
                    fallback_user_id = str(item.get("userId") or item.get("fallbackUserId") or "").strip()
                else:
                    raw_phone = str(item or "").strip()
                    first_name = "there"
                    last_name = ""
                    fallback_username = ""
                    fallback_user_id = ""

                if raw_phone.startswith("@") or (raw_phone.lstrip("-").isdigit() and not raw_phone.startswith("+") and len(raw_phone) >= 5):
                    phone = raw_phone
                else:
                    digits = "".join(ch for ch in raw_phone if ch.isdigit())
                    phone = f"+{digits}" if digits else ""

                if not phone:
                    skipped_count += 1
                    results.append({
                        "phone": raw_phone,
                        "first_name": first_name,
                        "status": "INVALID",
                        "log": f"[INVALID] Empty or malformed phone number '{raw_phone}'.",
                    })
                    continue

                try:
                    user, resolve_via = await resolve_active_target(
                        client,
                        phone,
                        first_name,
                        last_name,
                        fallback_username,
                        fallback_user_id,
                        dialog_phone_map,
                    )
                    if user is None:
                        skipped_count += 1
                        if resolve_via == "retry_contacts_throttled":
                            reason_msg = "Telegram temporarily rate-limited ImportContacts (retry_contacts). Wait and retry or use @username."
                        else:
                            reason_msg = (
                                f"Telegram returned PhoneNotOccupied/popular_invites for {phone} — "
                                "either not registered or user's Privacy ('Who can find me by my number') is set to My Contacts. "
                                "Add @username as 3rd column (phone, name, @username) to message anyway."
                            )
                        results.append({
                            "phone": phone,
                            "first_name": first_name,
                            "status": "SKIP",
                            "reason": resolve_via,
                            "log": f"[SKIP] {reason_msg}",
                        })
                        continue

                    resolved_count += 1
                    uid = str(getattr(user, "id", ""))
                    uname = getattr(user, "username", "") or ""
                    if resolve_only:
                        results.append({
                            "phone": phone,
                            "first_name": first_name,
                            "userId": uid,
                            "username": uname,
                            "resolvedVia": resolve_via,
                            "status": "ACTIVE",
                            "log": f"[ACTIVE] Resolved {phone} via {resolve_via} (user_id={uid}{', @' + uname if uname else ''})",
                        })
                    else:
                        msg_text = (
                            template.replace("{first_name}", first_name)
                            .replace("{last_name}", last_name)
                            .replace("{phone}", phone)
                        )
                        msg = await client.send_message(user, msg_text, parse_mode=parse_mode)
                        sent_count += 1
                        results.append({
                            "phone": phone,
                            "first_name": first_name,
                            "userId": uid,
                            "username": uname,
                            "resolvedVia": resolve_via,
                            "messageId": getattr(msg, "id", None),
                            "status": "SENT",
                            "log": f"[SENT] Message sent to {phone} via {resolve_via} (user_id={uid})",
                        })

                    if idx < len(capped) - 1:
                        await asyncio.sleep(random.uniform(min_delay, max_delay))

                except errors.FloodWaitError as fw:
                    failed_count += 1
                    results.append({
                        "phone": phone,
                        "first_name": first_name,
                        "status": "RATE_LIMIT",
                        "floodWaitSeconds": fw.seconds,
                        "log": f"[RATE LIMIT] FloodWaitError: Please wait {fw.seconds} seconds before retrying.",
                    })
                    break
                except errors.PhoneNumberInvalidError:
                    failed_count += 1
                    results.append({
                        "phone": phone,
                        "first_name": first_name,
                        "status": "INVALID",
                        "log": f"[INVALID] The phone number format for {phone} is incorrect.",
                    })
                except errors.UserIsBlockedError:
                    failed_count += 1
                    results.append({
                        "phone": phone,
                        "first_name": first_name,
                        "status": "BLOCKED",
                        "log": f"[BLOCKED] The recipient at {phone} has blocked your account.",
                    })
                except Exception as exc:
                    failed_count += 1
                    results.append({
                        "phone": phone,
                        "first_name": first_name,
                        "status": "ERROR",
                        "log": f"[ERROR] An error occurred for {phone}: {type(exc).__name__}: {exc}",
                    })

            return {
                "success": True,
                "resolveOnly": resolve_only,
                "resolvedCount": resolved_count,
                "sentCount": sent_count,
                "skippedCount": skipped_count,
                "failedCount": failed_count,
                "results": results,
            }
        except Exception as exc:
            return {"success": False, "error": str(exc), "results": results}
        finally:
            await client.disconnect()

    return {"success": False, "error": f"Unknown Telethon action: {action}"}


async def main() -> None:
    raw = sys.stdin.read()
    try:
        req = json.loads(raw or "{}")
    except Exception as exc:
        json_out({"success": False, "error": f"Invalid JSON input: {exc}"})
        return
    res = await handle_action(req)
    json_out(res)


if __name__ == "__main__":
    asyncio.run(main())
