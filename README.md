# gmail-imap-mcp

**Gmail for your AI agent** — and any other IMAP mailbox.

Your mailbox for AI agents — over plain **IMAP/SMTP**, with an **app password**.
No Google Cloud project, no OAuth consent screen, no 100-test-user cap, no
tokens that expire after 7 days. Set it up once and it keeps working.

Two entry points:

- **`gmail-imap-mcp`** — an MCP server (stdio) with 12 tools, for Claude Code, Saturn,
  Cursor, Cline, or anything else that speaks MCP.
- **`mailctl`** — the same thing as a CLI.

Works with Gmail, Outlook/Office 365, Yahoo, Fastmail, iCloud, Zoho out of the
box (host settings are inferred from your address), and with any other IMAP
server if you pass the hosts yourself. Runs anywhere Node ≥ 18 runs, including
Android (Termux / Saturn).

## Install

```bash
npm install -g gmail-imap-mcp     # or: npx gmail-imap-mcp
```

## Log in (once)

Create an **app password** — not your normal password:

| Provider | Where |
| --- | --- |
| Gmail | https://myaccount.google.com/apppasswords (needs 2-Step Verification) |
| Outlook | account.microsoft.com → Security → Advanced → App passwords |
| Yahoo | account.yahoo.com → Account security → Generate app password |
| Fastmail / iCloud / Zoho | account settings → app passwords |

```bash
mailctl login --user you@gmail.com --password "abcd efgh ijkl mnop"
mailctl check
```

Credentials are stored in `~/.config/gmail-imap-mcp/accounts.json` (mode 600). You can
keep several accounts (`--name work`) and pick one per command with `-a work`.

Prefer environment variables? Set `MAIL_USER` and `MAIL_PASSWORD` (plus
`IMAP_HOST`/`SMTP_HOST` for unknown providers) and skip `login` entirely — handy
when configuring the MCP server in an agent.

## CLI

```bash
mailctl list -l 20 --unread            # newest messages (uid • date from subject)
mailctl search --sender amazon --since 2026-12-01
mailctl search --subject "invoice" --unread
mailctl read 19805                     # full message, marks it read
mailctl read 19805 --keep-unread
mailctl send --to a@b.com --subject "hi" "body text"
mailctl reply 19805 --quote "sounds good"
mailctl flag 19805 star                # read | unread | star | unstar
mailctl move 19805 "[Gmail]/All Mail"  # archive
mailctl delete 19805                   # move to trash
mailctl folders                        # mailboxes + unread counts
mailctl attachment 19805 --dir ~/downloads
mailctl <command> --json               # machine readable
```

## MCP server

```bash
gmail-imap-mcp        # speaks MCP over stdio
```

```json
{
  "mcpServers": {
    "mail": {
      "command": "npx",
      "args": ["-y", "gmail-imap-mcp"]
    }
  }
}
```

In Pi: `pi mcp add mail -- npx -y gmail-imap-mcp`. In Saturn: *Connectors → add MCP
server*, command `gmail-imap-mcp`.

### Tools

| tool | what it does |
| --- | --- |
| `check_mail_account` | verify IMAP/SMTP, show unread count |
| `list_mailboxes` | folders with message/unread counts |
| `list_messages` | newest messages of a folder (summaries) |
| `search_messages` | by sender, recipient, subject, body, date range, unread, starred |
| `read_message` | full headers + plain text body + attachment list |
| `send_mail` | send a new message |
| `reply_to_message` | reply in-thread (In-Reply-To/References kept) |
| `flag_message` | read / unread / star / unstar |
| `move_message` | move to another folder |
| `delete_message` | move to trash |
| `save_attachment` | write an attachment to disk |
| `list_accounts` | configured accounts and the default |

Message bodies are returned as plain text (HTML is stripped) and truncated at
20k characters by default, so a long newsletter does not blow up the context.

## Notes

- Gmail folder names are `[Gmail]/All Mail`, `[Gmail]/Sent Mail`,
  `[Gmail]/Trash`; `mailctl folders` lists the real names.
- Gmail files SMTP-sent mail in *Sent* automatically, so sent messages are not
  uploaded twice.
- App passwords are revocable at any time from the provider's security page, and
  they only unlock mail — not your whole account.

## License

MIT
