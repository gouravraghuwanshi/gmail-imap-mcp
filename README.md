# gmail-imap-mcp

**Gmail for your AI agent** — and any other IMAP mailbox.

Read, search, send and reply to your email from Claude Code, Cursor, Cline,
Saturn or any MCP client. Authentication is a Google **app password**, so there
is no Google Cloud project, no OAuth consent screen, no 100-test-user cap and
no token that expires after 7 days. Set it up once and it keeps working.

Nothing is hosted: the server runs locally on your own machine and talks
straight to Gmail over IMAP/SMTP. Your credentials stay on your device.

Two entry points:

- **`gmail-imap-mcp`** — an MCP server (stdio) with 12 tools, for Claude Code, Saturn,
  Cursor, Cline, or anything else that speaks MCP.
- **`mailctl`** — the same thing as a CLI.

Works with Gmail, Outlook/Office 365, Yahoo, Fastmail, iCloud, Zoho out of the
box (host settings are inferred from your address), and with any other IMAP
server if you pass the hosts yourself. Runs anywhere Node ≥ 18 runs, including
Android (Termux / Saturn).

## Quick start (Gmail, 3 minutes)

**1. Turn on 2-Step Verification** — Google only offers app passwords to accounts that have it:
<https://myaccount.google.com/signinoptions/twosv>

**2. Create an app password** — a 16-character code just for mail, not your real
password, revocable at any time:
<https://myaccount.google.com/apppasswords>

Type any name (for example `agent`), press **Create**, and copy the code — it
looks like `abcd efgh ijkl mnop`.

**3. Install and log in.** Everything runs on your own machine; nothing is
hosted, and your password never leaves your computer:

```bash
npm install -g gmail-imap-mcp
mailctl login --user you@gmail.com --password "abcd efgh ijkl mnop"
mailctl check        # should print imap ok + smtp ok
```

**4. Add it to your agent** (Claude Code / Claude Desktop / Cursor / Cline style):

```json
{
  "mcpServers": {
    "gmail": { "command": "npx", "args": ["-y", "gmail-imap-mcp"] }
  }
}
```

Pi: `pi mcp add gmail -- npx -y gmail-imap-mcp` · Saturn: *Connectors → add MCP
server*, command `gmail-mcp`.

If you would rather not store anything on disk, skip `mailctl login` and give
the server the credentials as environment variables instead:

```json
{
  "mcpServers": {
    "gmail": {
      "command": "npx",
      "args": ["-y", "gmail-imap-mcp"],
      "env": { "MAIL_USER": "you@gmail.com", "MAIL_PASSWORD": "abcd efgh ijkl mnop" }
    }
  }
}
```

That is the whole setup. **Everyone uses their own mailbox and their own app
password**, so there is no shared OAuth client: no Google Cloud project, no
consent screen, no "100 test users" cap, no verification review, and no refresh
token that dies after 7 days.

### Not using Gmail?

Outlook/Office 365, Yahoo, Fastmail, iCloud and Zoho are detected from your
address. Any other IMAP server works too — pass `--imap-host`, `--imap-port`,
`--smtp-host`, `--smtp-port` to `mailctl login`.

| Provider | Where to create an app password |
| --- | --- |
| Gmail | <https://myaccount.google.com/apppasswords> |
| Outlook / Microsoft | <https://account.microsoft.com/security> → Advanced security options → App passwords |
| Yahoo | <https://login.yahoo.com/account/security> → Generate app password |
| Fastmail | <https://app.fastmail.com/settings/security/apppasswords> |
| iCloud | <https://account.apple.com/account/manage> → App-Specific Passwords |
| Zoho | <https://accounts.zoho.com/home#security/device_password> |

### Troubleshooting

| Message | Fix |
| --- | --- |
| `Invalid credentials (Failure)` | You used your normal password — create an **app password** (step 2). |
| `Application-specific password required` | Same: 2-Step Verification is on, so Gmail needs an app password. |
| `no mail account configured` | Run `mailctl login …`, or set `MAIL_USER`/`MAIL_PASSWORD`. |
| Folder not found on Gmail | Gmail's folders are `[Gmail]/All Mail`, `[Gmail]/Sent Mail`, `[Gmail]/Trash` — run `mailctl folders` to see the real names. |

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

## Try it online

Browse the tools, check the quality score and test the server with the
[MCP Inspector](https://glama.ai/mcp/inspector) on its
[Glama listing](https://glama.ai/mcp/servers/gouravraghuwanshi/gmail-imap-mcp):

[![gmail-imap-mcp MCP server](https://glama.ai/mcp/servers/gouravraghuwanshi/gmail-imap-mcp/badges/score.svg)](https://glama.ai/mcp/servers/gouravraghuwanshi/gmail-imap-mcp)

Also listed in the official [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.gouravraghuwanshi/gmail)
as `io.github.gouravraghuwanshi/gmail`.

## License

MIT
