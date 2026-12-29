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


SITE_LOGO = "https://hsh-personal-blog.pages.dev/assets/icon-big.jpg"
REPO_URL = "https://github.com/HSHSpaceX/personal-blog"
REPO_LABEL = "github.com/HSHSpaceX/personal-blog"


def build_email_text(guest_name, original_text, reply_text, replier, link):
    lines = [f"{guest_name}，你好：", "", "你的评论有新回复了。", ""]
    if original_text:
        lines += ["你之前说：", original_text, ""]
    lines += [f"{(replier or '访客')} 回复你：", reply_text, "", f"查看这条回复：{link}", "", "—— 拾光手记",
              SITE_BASE_URL.rstrip("/"), "源码：" + REPO_URL, "这封邮件由系统自动发送。"]
    return "\n".join(lines)


def build_email_html(guest_name, original_text, reply_text, replier, link):
    esc = html.escape
    site = SITE_BASE_URL.rstrip("/")
    original = ""
    if original_text:
        original = (
            '<div style="margin:0 0 16px;padding:2px 0 2px 12px;border-left:2px solid #dcdcdc;font-size:14px;line-height:1.75;color:#777;">'
            f'你之前说：{esc(original_text)}</div>'
        )
    return (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>你的评论有新回复</title></head>'
        '<body style="margin:0;padding:0;background:#ffffff;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;">'
        '<tr><td style="padding:28px 20px;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;margin:0 auto;">'
        '<tr><td style="padding-bottom:16px;border-bottom:1px solid #eaeaea;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'PingFang SC\',\'Microsoft YaHei\',sans-serif;">'
        f'<a href="{esc(site)}" style="text-decoration:none;color:#111111;">'
        f'<img src="{SITE_LOGO}" width="26" height="26" alt="拾光手记" style="vertical-align:middle;border-radius:6px;margin-right:8px;">'
        '<span style="font-size:15px;font-weight:700;vertical-align:middle;letter-spacing:.03em;color:#111111;">拾光手记</span>'
        '</a></td></tr>'
        '<tr><td style="padding-top:22px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'PingFang SC\',\'Microsoft YaHei\',sans-serif;font-size:15px;line-height:1.8;color:#222222;">'
        f'<p style="margin:0 0 14px;">{esc(guest_name)}：</p>'
        '<p style="margin:0 0 16px;">你的评论有新回复了。</p>'
        + original +
        f'<div style="margin:0 0 6px;font-size:13px;color:#999999;">{esc(replier or "访客")} 回复你：</div>'
        f'<div style="margin:0 0 20px;white-space:pre-wrap;overflow-wrap:anywhere;">{esc(reply_text)}</div>'
        f'<p style="margin:0 0 26px;"><a href="{esc(link)}" style="color:#0066cc;text-decoration:underline;">查看这条回复</a></p>'
        '</td></tr>'
        '<tr><td style="padding-top:16px;border-top:1px solid #eaeaea;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'PingFang SC\',\'Microsoft YaHei\',sans-serif;font-size:12px;line-height:1.8;color:#999999;">'
        '<p style="margin:0;">这封邮件由拾光手记自动发送，因为你的评论收到了新回复。</p>'
        f'<p style="margin:4px 0 0;">拾光手记 <a href="{esc(site)}" style="color:#999999;text-decoration:underline;">{esc(site)}</a><br>'
        f'源码 <a href="{REPO_URL}" style="color:#999999;text-decoration:underline;">{REPO_LABEL}</a></p>'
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
