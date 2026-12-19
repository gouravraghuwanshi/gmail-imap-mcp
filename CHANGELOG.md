# Changelog

## 0.3.2 - 2026-12-19

- Fix all README/Pi install snippets: `npx -y gmail-imap-mcp` fails with
  "could not determine executable to run" (package ships two bins).
  Correct form: `npx -y -p gmail-imap-mcp gmail-mcp`.

## 0.3.1 - 2026-12-16

- README documents Google-s Workspace AI Tools Addendum (Nov 24, 2026): from
  February 1, 2027 agent-driven tools must reach Workspace data through a Google
  MCP server, which affects the OAuth/REST path rather than IMAP.

## 0.3.0 - 2026-12-16

- Second authentication option: the official Gmail API with your own OAuth
  client, created in one step through Google Cloud Personal mode
  (`mailctl login --oauth --credentials client_secret.json`). No consent screen,
  no app verification, no 100-test-user cap, no 7-day token expiry.
- The CLI, the MCP tools and the Pi skill are identical on both backends.
- README documents how each path stands against Google-s published auth policy.

## 0.2.0 - 2026-12-16

- Renamed to **gmail-imap-mcp** so it is obvious this is the Gmail/IMAP server
  (published earlier as `inbox-mcp`, which stays as an alias of 0.1.1).
- MCP Registry id is now `io.github.gouravraghuwanshi/gmail`.
- Config moved to `~/.config/gmail-imap-mcp/`.

## 0.1.0 - 2026-12-16

- First release: IMAP/SMTP MCP server (12 tools) and `mailctl` CLI, with
  provider presets for Gmail, Outlook, Yahoo, Fastmail, iCloud and Zoho.
