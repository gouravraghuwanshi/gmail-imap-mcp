# gmail-imap-mcp

IMAP/SMTP MCP server + `mailctl` CLI. Published as npm `gmail-imap-mcp`
(the name `mail-mcp` is blocked: "too similar to existing package mailmcp"),
MCP Registry `io.github.gouravraghuwanshi/mail`, GitHub gouravraghuwanshi/gmail-imap-mcp.

- Config/credentials: `~/.config/gmail-imap-mcp/accounts.json` (0600) or MAIL_USER/MAIL_PASSWORD env.
- Auth is an app password (Gmail: myaccount.google.com/apppasswords); no OAuth, nothing expires.
- src/config.js: provider presets (gmail/outlook/yahoo/fastmail/icloud/zoho) inferred from the address.
- src/mail.js: imapflow + nodemailer + mailparser; every call opens and closes one IMAP connection.
- src/mcp-server.js: same hand-rolled JSON-RPC stdio server as kdeconnect-mcp, 12 tools.
- Bumping a version means package.json AND server.json; republish npm first, then
  `linux sh -c 'cd <repo> && mcp-publisher login github && mcp-publisher publish'`
  (registry tokens expire fast, so login immediately before publishing).
- npm bin paths must be "bin/x.js" (no "./" prefix) or npm strips them.
