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
            sent_type = type(getattr(sent, "type", None)).__name__ if getattr(sent, "type", None) else "SentCode"
            return {
                "success": True,
                "phone": phone,
                "phoneCodeHash": sent.phone_code_hash,
                "pendingSessionString": pending_session,
                "deliveryType": sent_type,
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
        from telethon.tl.types import InputPhoneContact

        target = str(req.get("target") or "").strip()
        fallback_username = str(req.get("fallbackUsername") or "").strip().lstrip("@")
        fallback_phone = normalize_phone(req.get("fallbackPhone") or "")
        first_name = str(req.get("firstName") or "Customer").strip() or "Customer"
        text = str(req.get("text") or "").strip()
        parse_mode = req.get("parseMode") or None
        if parse_mode not in ("html", "md", "markdown"):
            parse_mode = None
        if (not target and not fallback_username and not fallback_phone) or not text:
            return {"success": False, "error": "target and text are required."}
        client = TelegramClient(
            StringSession(session_string), api_id, api_hash, proxy=proxy, connection_retries=2, timeout=20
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
