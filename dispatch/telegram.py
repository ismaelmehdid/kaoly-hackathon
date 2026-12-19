"""Telegram bot: ask the technician which part was fitted, then send the quote as a PDF in the chat."""
import hashlib
import hmac
import json
import logging
import os
import urllib.error
import urllib.request
import uuid

from dispatch import quote_pdf, state

log = logging.getLogger(__name__)

# Both live in memory and reset on restart: technicians then press Start again.
chats: set[int] = set()
# (chat id, message id) of a question: (job id, job createdAt). Job ids restart at JOB-0001 after a reset,
# so this keeps an old button from closing a new job.
_asked: dict[tuple[int, int], tuple[str, str]] = {}
_username: dict[str, str] = {}


def _token() -> str:
    return os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()


def _require_token() -> None:
    if not _token():
        raise ValueError("Telegram is not connected")


def _secret() -> str:
    return hashlib.sha256(f"webhook:{_token()}".encode()).hexdigest()


def _form(params: dict, document: tuple[str, bytes]) -> tuple[bytes, str]:
    """multipart/form-data, which Telegram requires for a file."""
    boundary, (name, content) = uuid.uuid4().hex, document
    fields = "".join(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in params.items())
    head = f'{fields}--{boundary}\r\nContent-Disposition: form-data; name="document"; filename="{name}"\r\nContent-Type: application/pdf\r\n\r\n'
    return head.encode() + content + f"\r\n--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"


def call(method: str, params: dict, document: tuple[str, bytes] | None = None) -> dict:
    """One Bot API call. Never raises: a failure is Telegram's own { ok: false, description }."""
    data, kind = _form(params, document) if document else (json.dumps(params).encode(), "application/json")
    request = urllib.request.Request(
        f"https://api.telegram.org/bot{_token()}/{method}", data=data,
        headers={"content-type": kind}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            answer = json.load(response)
    except urllib.error.HTTPError as e:
        try:
            answer = json.load(e)
        except ValueError:
            answer = {"ok": False, "description": f"HTTP {e.code}"}
    except (OSError, ValueError) as e:
        answer = {"ok": False, "description": type(e).__name__}
    if not answer.get("ok"):
        log.error("telegram %s: %s", method, answer.get("description"))  # the URL holds the token, never log it
    return answer


def username() -> str | None:
    token = _token()
    if token and token not in _username:
        name = call("getMe", {}).get("result", {}).get("username")
        if name:
            _username[token] = name
    return _username.get(token)


def status() -> dict:
    return {"configured": bool(_token()), "username": username(), "chats": len(chats)}


def setup(base: str) -> dict:
    _require_token()
    return call("setWebhook", {
        "url": f"{base}/api/telegram", "secret_token": _secret(), "allowed_updates": ["message", "callback_query"]})


def webhook_info() -> dict:
    _require_token()
    answer = call("getWebhookInfo", {})
    if not answer.get("ok"):
        raise ValueError(f"Telegram refused: {answer.get('description')}")
    keys = ("url", "pending_update_count", "last_error_date", "last_error_message", "allowed_updates")
    return {k: answer["result"].get(k) for k in keys}


def authorized(header: str | None) -> bool:
    # Without a token the secret could be computed by anyone, so nothing is accepted.
    return bool(_token()) and hmac.compare_digest((header or "").encode(), _secret().encode())


def ask(job_id: str) -> dict:
    _require_token()
    job = state.get_job(job_id)
    if job["status"] != "scheduled":
        raise ValueError(f"Cannot ask about {job_id}: its status is {job['status']}, it must be scheduled")
    if not chats:
        raise ValueError(f"Open @{username() or 'the bot'} in Telegram and press Start")
    customer, machine = job["plan"]["customer"], job["plan"]["machine"]
    buttons = [(p["name"], p["ref"]) for p in job["plan"]["parts"]] + [("Aucune pièce", "none")]
    sent = 0
    for chat in list(chats):
        answer = call("sendMessage", {
            "chat_id": chat,
            "text": f"Intervention terminée : {customer['name']}, {machine['type']} {machine['brand']}. Quelle pièce avez-vous posée ?",
            "reply_markup": {"inline_keyboard": [[{"text": name, "callback_data": f"p|{job_id}|{ref}"}] for name, ref in buttons]},
        })
        if answer.get("ok"):
            _asked[chat, answer["result"]["message_id"]] = (job_id, job["createdAt"])
            sent += 1
    if not sent:
        raise ValueError("Telegram did not deliver the message, press Start in the bot again")
    state.note(job_id, "asked", "Asked on Telegram which part was fitted")
    return {"sent": sent, "username": username()}


def _choose(callback: dict) -> None:
    def notice(text=None):
        call("answerCallbackQuery", {"callback_query_id": callback["id"], **({"text": text} if text else {})})

    message = callback.get("message") or {}
    chat, message_id = message.get("chat", {}).get("id"), message.get("message_id")
    kind, job_id, ref = (str(callback.get("data")).split("|") + ["", ""])[:3]
    job = next((j for j in state.list_jobs() if j["id"] == job_id), None)
    if kind != "p" or not job or _asked.get((chat, message_id)) != (job_id, job["createdAt"]):
        return notice("Cette question n'est plus valable.")
    names = {p["ref"]: p["name"] for p in job["plan"]["parts"]} | {"none": "Aucune pièce"}
    if ref not in names:
        return notice("Pièce inconnue.")
    try:
        job = state.complete_visit(job_id, [] if ref == "none" else [ref])
    except ValueError:  # another phone or the office was faster
        return notice("Cette intervention est déjà clôturée.")
    notice()
    call("editMessageText", {"chat_id": chat, "message_id": message_id, "text": f"{message.get('text', '')}\n\n✅ {names[ref]}"})
    caption = f"Devis {job_id}, {quote_pdf.euro(job['quote']['totalInclVat'])} TTC. À valider par le bureau."
    document = f"Devis-{job_id}.pdf", quote_pdf.render(job, state.get_evidence(job_id))
    if call("sendDocument", {"chat_id": chat, "caption": caption}, document).get("ok"):
        state.note(job_id, "sent", "Quote sent to the technician on Telegram")


def handle(update: dict) -> None:
    """One webhook update. Runs after the 200 answer, so errors are logged, not raised."""
    kind = next((k for k in ("message", "callback_query") if update.get(k)), "other")
    # print, not log.info: nothing configures an info-level logger on the server.
    print(f"telegram update {update.get('update_id')}: {kind}", flush=True)
    try:
        if kind == "callback_query":
            return _choose(update["callback_query"])
        message = update.get("message") or {}
        # Any private message registers: after a restart the Start button is gone from an open chat.
        if message.get("chat", {}).get("type") == "private" or str(message.get("text", "")).startswith("/start"):
            chat = message["chat"]["id"]
            chats.add(chat)
            call("sendMessage", {"chat_id": chat, "text": "C'est noté : les fins d'intervention arriveront ici."})
    except Exception:
        log.exception("telegram update failed")
