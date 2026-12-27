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


FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif"


def build_email_text(guest_name, original_text, reply_text, replier, link):
    lines = [f"{guest_name}，你好：", "", "你在拾光手记的评论收到了新回复。", ""]
    if original_text:
        lines += ["【你之前的评论】", original_text, ""]
    lines += ["【新回复" + (f" · {replier}" if replier else "") + "】", reply_text, "", f"查看回复：{link}", "", "—— 拾光手记",
              "这封邮件由系统自动发送，请到网站评论区继续交流。"]
    return "\n".join(lines)


def build_email_html(guest_name, original_text, reply_text, replier, link):
    esc = html.escape
    site = SITE_BASE_URL.rstrip("/")
    original_block = ""
    if original_text:
        original_block = (
            '<tr><td style="padding:18px 30px 0;">'
            f'<div style="font-family:{FONT};font-size:12px;font-weight:600;color:#8a95a8;letter-spacing:.02em;margin:0 0 6px;">你之前的评论</div>'
            f'<div style="font-family:{FONT};font-size:14px;line-height:1.75;color:#5a6475;background:#f5f8fc;border-left:3px solid #a9c1e0;border-radius:0 10px 10px 0;padding:10px 14px;white-space:pre-wrap;overflow-wrap:anywhere;">{esc(original_text)}</div>'
            '</td></tr>'
        )
    reply_label = "新回复" + (" · " + esc(replier) if replier else "")
    reply_block = (
        '<tr><td style="padding:16px 30px 0;">'
        f'<div style="font-family:{FONT};font-size:12px;font-weight:600;color:#8a95a8;letter-spacing:.02em;margin:0 0 6px;">{reply_label}</div>'
        f'<div style="font-family:{FONT};font-size:15.5px;line-height:1.8;color:#1d1d1f;background:#f2f7ff;border:1px solid #d8e6f8;border-radius:12px;padding:13px 16px;white-space:pre-wrap;overflow-wrap:anywhere;">{esc(reply_text)}</div>'
        '</td></tr>'
    )
    return (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>你的评论收到了新回复</title></head>'
        '<body style="margin:0;padding:0;background:#eef2f7;">'
        '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">你的评论收到了来自拾光手记的新回复</div>'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f7;padding:28px 14px;">'
        '<tr><td align="center">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e3e9f2;border-radius:18px;border-collapse:separate;overflow:hidden;">'
        f'<tr><td style="padding:20px 30px 14px;border-bottom:1px solid #eef1f6;font-family:{FONT};">'
        '<span style="display:inline-block;font-size:16px;font-weight:800;color:#1d1d1f;letter-spacing:.01em;">拾光手记</span>'
        '<span style="display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;background:#e8f2ff;color:#0066cc;font-size:11px;font-weight:700;vertical-align:2px;">回复提醒</span>'
        '</td></tr>'
        f'<tr><td style="padding:22px 30px 0;font-family:{FONT};">'
        '<h1 style="margin:0 0 10px;font-size:21px;line-height:1.35;font-weight:700;color:#1d1d1f;">你的评论收到了新回复</h1>'
        f'<p style="margin:0;font-size:14.5px;line-height:1.75;color:#4a5160;">{esc(guest_name)}，你好：</p>'
        '</td></tr>'
        + original_block + reply_block +
        f'<tr><td style="padding:22px 30px 0;font-family:{FONT};">'
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
        f'<td style="border-radius:999px;background:#0071e3;"><a href="{esc(link)}" style="display:inline-block;padding:11px 30px;border-radius:999px;font-family:{FONT};font-size:14.5px;font-weight:700;color:#ffffff;text-decoration:none;">查看回复</a></td>'
        '</tr></table>'
        f'<p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#8a95a8;word-break:break-all;">按钮打不开？复制链接到浏览器：<a href="{esc(link)}" style="color:#0066cc;text-decoration:none;">{esc(link)}</a></p>'
        '</td></tr>'
        f'<tr><td style="padding:22px 30px 24px;font-family:{FONT};font-size:12px;line-height:1.7;color:#8a95a8;">'
        f'这封邮件由 <a href="{esc(site)}" style="color:#0066cc;text-decoration:none;font-weight:600;">拾光手记</a> 自动发送，因为你在本站的评论收到了新回复。<br>直接回复这封邮件不会送达，请到网站评论区继续交流。'
        '</td></tr>'
        '</table></td></tr></table></body></html>'
    )


def send_one(server, mail_from, row, key):
    comment_id = row["comment_id"]
    comment_rows = api("GET", "comments?id=eq." + parse.quote(comment_id, safe="") +
                       "&select=id,post_slug,parent_id,content,user_id,guest_author_id", key)
    comment = (comment_rows or [None])[0]
    if not comment:
        raise RuntimeError("comment missing")
    parent_text = ""
    if comment.get("parent_id"):
        parents = api("GET", "comments?id=eq." + parse.quote(comment["parent_id"], safe="") + "&select=content", key)
        parent_text = ((parents or [{}])[0].get("content") or "")[:200]
    guests = api("GET", "guest_authors?id=eq." + parse.quote(row["guest_author_id"], safe="") + "&select=display_name", key)
    guest_name = ((guests or [{}])[0].get("display_name") or "访客")[:80]
    replier = ""
    if comment.get("user_id"):
        prof = api("GET", "profiles?id=eq." + parse.quote(comment["user_id"], safe="") + "&select=display_name,username", key)
        person = (prof or [{}])[0]
        replier = person.get("display_name") or person.get("username") or ""
    elif comment.get("guest_author_id"):
        ga = api("GET", "guest_authors?id=eq." + parse.quote(comment["guest_author_id"], safe="") + "&select=display_name", key)
        replier = ((ga or [{}])[0].get("display_name") or "")
    replier = (replier or ("站内读者" if comment.get("user_id") else "访客"))[:40]
    reply_text = (comment.get("content") or "")[:600]
    link = comment_link(comment.get("post_slug") or "", comment.get("id") or comment_id)

    subject = "拾光手记：你的评论收到了新回复"
    text = build_email_text(guest_name, parent_text, reply_text, replier, link)
    body = build_email_html(guest_name, parent_text, reply_text, replier, link)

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
