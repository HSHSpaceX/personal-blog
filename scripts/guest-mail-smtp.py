#!/usr/bin/env python3
"""Guest reply reminder mailer over SMTP (GitHub Actions scheduled job).

Reads the same guest_reply_mail_queue as functions/api/guest-mail.js, but sends through a
normal SMTP mailbox (for example the SMTP account configured for Supabase Auth) instead of
an HTTP email API. Only the Python standard library is used.

Required Actions secrets / environment:
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (already available as repo Actions secrets)
  SMTP_HOST, SMTP_USER, SMTP_PASS
Optional:
  SMTP_PORT (default 465; 587 usually needs STARTTLS), SMTP_FROM (default SMTP_USER),
  SMTP_SECURITY (ssl | starttls | none), SITE_BASE_URL
"""
import html
import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage
from email.utils import formataddr, parseaddr
from urllib import error, parse, request

SITE_BASE_URL = (os.environ.get("SITE_BASE_URL") or "https://hsh-personal-blog.pages.dev/").rstrip("/") + "/"
MAX_BATCH = 10
MAX_ATTEMPTS = 3


def env(name):
    return (os.environ.get(name) or "").strip()


def api_headers(key):
    headers = {"apikey": key, "Accept": "application/json"}
    # 新式 sb_ 密钥只用 apikey 头；旧式 service_role JWT 需要 Bearer。
    if not key.startswith("sb_"):
        headers["Authorization"] = "Bearer " + key
    return headers


def api(method, path, key, body=None, prefer=None):
    headers = api_headers(key)
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if prefer:
        headers["Prefer"] = prefer
    req = request.Request(SUPABASE_URL + "/rest/v1/" + path, data=data, headers=headers, method=method)
    with request.urlopen(req, timeout=25) as res:
        raw = res.read().decode("utf-8") or "null"
        return json.loads(raw) if raw.strip() else None


def comment_link(slug, comment_id):
    if slug == "friends":
        path = "friends.html"
    elif slug == "about":
        path = "about.html"
    elif slug.startswith("moment-"):
        path = "moments.html#" + slug
    elif slug.startswith("album-"):
        path = "gallery.html?album=" + parse.quote(slug[6:], safe="")
    elif slug.startswith("community-"):
        path = "posts/c-" + slug[10:] + ".html"
    else:
        path = "posts/" + slug + ".html"
    return SITE_BASE_URL + path + "#comment-" + comment_id


def from_header(value):
    name, address = parseaddr(value)
    if not address:
        return value
    return formataddr((name, address)) if name else address


def open_smtp():
    host, port = SMTP_HOST, int(SMTP_PORT or 465)
    security = SMTP_SECURITY or ("ssl" if port == 465 else "starttls")
    context = ssl.create_default_context()
    if security == "ssl":
        server = smtplib.SMTP_SSL(host, port, timeout=30, context=context)
    else:
        server = smtplib.SMTP(host, port, timeout=30)
        server.ehlo()
        if security != "none":
            server.starttls(context=context)
            server.ehlo()
    if SMTP_USER and SMTP_PASS:
        server.login(SMTP_USER, SMTP_PASS)
    return server


def send_one(server, mail_from, row, key):
    comment_id = row["comment_id"]
    comment_rows = api("GET", "comments?id=eq." + parse.quote(comment_id, safe="") +
                       "&select=id,post_slug,parent_id,content", key)
    comment = (comment_rows or [None])[0]
    if not comment:
        raise RuntimeError("comment missing")
    parent_text = ""
    if comment.get("parent_id"):
        parents = api("GET", "comments?id=eq." + parse.quote(comment["parent_id"], safe="") + "&select=content", key)
        parent_text = ((parents or [{}])[0].get("content") or "")[:200]
    guests = api("GET", "guest_authors?id=eq." + parse.quote(row["guest_author_id"], safe="") + "&select=display_name", key)
    guest_name = ((guests or [{}])[0].get("display_name") or "访客")[:80]
    reply_text = (comment.get("content") or "")[:600]
    link = comment_link(comment.get("post_slug") or "", comment.get("id") or comment_id)

    subject = "拾光手记：你的评论收到了新回复"
    text = (f"{guest_name} 你好：\n\n你在拾光手记的评论收到了新回复"
            + (f"：\n\n「{parent_text}」" if parent_text else "")
            + f"\n\n回复内容：\n{reply_text}\n\n查看回复：{link}\n\n—— 拾光手记（这封邮件由系统自动发送，可直接到网站评论区继续交流）")
    body = (f"<p>{html.escape(guest_name)} 你好：</p>"
            + (f"<p>你在拾光手记的评论收到了新回复：</p><blockquote style=\"margin:0 0 12px;padding:8px 12px;border-left:3px solid #ccc;color:#555\">{html.escape(parent_text)}</blockquote>"
               if parent_text else "<p>你在拾光手记的评论收到了新回复：</p>")
            + f"<p style=\"white-space:pre-wrap\">{html.escape(reply_text)}</p>"
            + f"<p><a href=\"{html.escape(link)}\">查看回复</a></p>"
            + "<p style=\"color:#888;font-size:12px\">—— 拾光手记 · 系统自动发送</p>")

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = mail_from
    message["To"] = row["recipient_email"]
    message.set_content(text)
    message.add_alternative(body, subtype="html")
    server.send_message(message)


def main():
    global SUPABASE_URL, SMTP_HOST, SMTP_PORT, SMTP_SECURITY, SMTP_USER, SMTP_PASS
    SUPABASE_URL = env("SUPABASE_URL").rstrip("/")
    key = env("SUPABASE_SERVICE_ROLE_KEY")
    SMTP_HOST = env("SMTP_HOST")
    SMTP_PORT = env("SMTP_PORT")
    SMTP_SECURITY = env("SMTP_SECURITY").lower()
    SMTP_USER = env("SMTP_USER")
    SMTP_PASS = env("SMTP_PASS")
    missing = [name for name, value in (("SUPABASE_URL", SUPABASE_URL), ("SUPABASE_SERVICE_ROLE_KEY", key),
                                        ("SMTP_HOST", SMTP_HOST), ("SMTP_USER", SMTP_USER), ("SMTP_PASS", SMTP_PASS)) if not value]
    if missing:
        print("Guest mail SMTP not configured (missing GitHub Actions secrets: " + ", ".join(missing) + "); skipped.")
        return 0
    if key.startswith("sb_publishable_"):
        print("SUPABASE_SERVICE_ROLE_KEY is a publishable key; skipped.")
        return 0
    mail_from = from_header(env("SMTP_FROM") or SMTP_USER)

    rows = api("GET", "guest_reply_mail_queue?sent_at=is.null&attempts=lt." + str(MAX_ATTEMPTS) +
               "&order=created_at.asc&limit=" + str(MAX_BATCH) +
               "&select=id,comment_id,guest_author_id,recipient_email,reply_excerpt,attempts", key)
    if not rows:
        print("No pending guest reply reminders.")
        return 0

    sent = failed = 0
    server = None
    try:
        for row in rows:
            try:
                if server is None:
                    server = open_smtp()
                send_one(server, mail_from, row, key)
                api("PATCH", "guest_reply_mail_queue?id=eq." + parse.quote(row["id"], safe=""), key,
                    {"sent_at": time_now(), "last_error": None})
                sent += 1
            except Exception as exc:  # noqa: BLE001 - keep going for the rest of the batch
                failed += 1
                try:
                    if server is not None:
                        try:
                            server.quit()
                        except Exception:  # noqa: BLE001
                            pass
                        server = None
                    api("PATCH", "guest_reply_mail_queue?id=eq." + parse.quote(row["id"], safe=""), key,
                        {"attempts": int(row.get("attempts") or 0) + 1, "last_error": (str(exc) or "send failed")[:300]})
                except Exception:  # noqa: BLE001
                    pass
    finally:
        if server is not None:
            try:
                server.quit()
            except Exception:  # noqa: BLE001
                pass
    print(json.dumps({"sent": sent, "failed": failed}))
    return 0


def time_now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except error.URLError as exc:
        print("Supabase request failed: " + type(exc).__name__)
        sys.exit(1)
