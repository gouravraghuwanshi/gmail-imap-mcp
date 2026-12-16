---
name: mail
description: Read and send the user's email over IMAP/SMTP with the `mailctl` CLI or the `mail` MCP server - check the inbox, search for a message or an OTP/receipt, read a message in full, send mail, reply in-thread, star, archive or delete. Use whenever the user asks about their inbox, a specific email, or wants something sent by email.
---

# Mail (IMAP/SMTP)

`mailctl` talks to the user's mailbox directly over IMAP/SMTP with an app
password. Install: `npm i -g gmail-imap-mcp`.

## Check it is configured

```bash
mailctl accounts      # none -> ask the user for an app password, then:
mailctl login --user you@gmail.com --password "<16 char app password>"
# or the official Gmail API path (Google Cloud "Personal mode" OAuth client):
mailctl login --oauth --credentials ~/Downloads/client_secret.json
```

## Reading

```bash
mailctl list -l 20 --unread          # uid, date, from, subject
mailctl search --sender amazon --since 2026-12-01 -l 10
mailctl search --subject invoice --unread
mailctl read <uid>                   # full body; --keep-unread to not mark read
mailctl folders                      # real folder names (Gmail: [Gmail]/All Mail)
mailctl attachment <uid> --dir ~/downloads
```

Work from `list`/`search` first to get a `uid`, then `read` that one message.
Add `--json` when you need to parse the output.

## Writing

```bash
mailctl send --to a@b.com --subject "subject" "body text"
mailctl reply <uid> --quote "reply text"      # stays in the thread, --all for reply-all
mailctl flag <uid> star|read|unread|unstar
mailctl move <uid> "[Gmail]/All Mail"         # archive
mailctl delete <uid>                          # trash
```

## Rules

- Show the user the draft (recipient, subject, body) and get an explicit yes
  before sending or replying. Never invent an address - ask if unsure.
- The inbox is private: read only what was asked for, summarise rather than
  dumping full messages, and never repeat OTPs or passwords into a shared
  channel beyond what the user asked for.
- Deleting or moving mail is destructive: confirm first, prefer archive
  (`move` to All Mail) over `delete`.
- Large mailboxes: always pass `-l`/`--limit` and a `--since` date instead of
  listing everything.
