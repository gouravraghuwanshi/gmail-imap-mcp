#!/usr/bin/env node
'use strict';
// mailctl - IMAP/SMTP mailbox from the terminal.

const mail = require('../src/backend');
const config = require('../src/config');
const oauth = require('../src/oauth');

const USAGE = `mailctl - your mailbox from the terminal (IMAP/SMTP, no OAuth)

Setup - pick one
  mailctl login --user you@gmail.com --password <app password> [--name work]
      IMAP/SMTP with an app password. Gmail/Outlook/Yahoo/Fastmail/iCloud/Zoho
      are detected from the address; otherwise add --imap-host H --imap-port 993
      --smtp-host H --smtp-port 465.
  mailctl login --oauth --credentials client_secret.json [--name gmail]
      Official Gmail API with your own OAuth client. Create it in one step with
      Google Cloud "Personal mode" (no consent screen, no app verification):
      https://console.cloud.google.com/auth/overview
  mailctl accounts                       list configured accounts
  mailctl logout <name>                  remove an account
  mailctl check                          test IMAP + SMTP

Reading
  mailctl list [-m INBOX] [-l 20] [--unread]
  mailctl search [--from x] [--subject y] [--text z] [--since 2026-01-01] [--unread] [-l 20]
  mailctl read <uid> [-m INBOX] [--keep-unread]
  mailctl folders
  mailctl attachment <uid> [--file name] [--dir .]

Writing
  mailctl send --to a@b.com --subject "hi" [--cc c@d.com] <body text>
  mailctl reply <uid> [--all] [--quote] <body text>

Organising
  mailctl flag <uid> <read|unread|star|unstar>
  mailctl move <uid> <folder>
  mailctl delete <uid>

MCP
  mailctl mcp                            run as an MCP server on stdio

Options: -m/--mailbox  -l/--limit  -a/--account  --json
`;

function parseArgs(argv) {
  const o = { rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '--user': o.user = next(); break;
      case '--password': case '--pass': o.pass = next(); break;
      case '--name': o.name = next(); break;
      case '--provider': o.provider = next(); break;
      case '--from': o.from = next(); break;
      case '--imap-host': o.imapHost = next(); break;
      case '--imap-port': o.imapPort = Number(next()); break;
      case '--smtp-host': o.smtpHost = next(); break;
      case '--smtp-port': o.smtpPort = Number(next()); break;
      case '-m': case '--mailbox': o.mailbox = next(); break;
      case '-l': case '--limit': o.limit = Number(next()); break;
      case '-a': case '--account': o.account = next(); break;
      case '--to': o.to = next(); break;
      case '--cc': o.cc = next(); break;
      case '--bcc': o.bcc = next(); break;
      case '--subject': o.subject = next(); break;
      case '--sender': o.senderFilter = next(); break;
      case '--text': o.text = next(); break;
      case '--body': o.body = next(); break;
      case '--since': o.since = next(); break;
      case '--before': o.before = next(); break;
      case '--file': o.file = next(); break;
      case '--dir': o.dir = next(); break;
      case '--unread': o.unread = true; break;
      case '--starred': o.flagged = true; break;
      case '--keep-unread': o.keepUnread = true; break;
      case '--all': o.replyAll = true; break;
      case '--quote': o.quote = true; break;
      case '--json': o.json = true; break;
      case '--oauth': o.oauth = true; break;
      case '--credentials': case '--creds': o.credentials = next(); break;
      case '-h': case '--help': o.help = true; break;
      default: o.rest.push(a);
    }
  }
  return o;
}

const line = (m) =>
  `${String(m.uid).padStart(6)} ${m.unread ? '•' : ' '} ${(m.date || '').replace('T', ' ').slice(0, 16)}  ${String(
    m.from || ''
  ).slice(0, 34).padEnd(34)}  ${String(m.subject || '').replace(/\s+/g, ' ').slice(0, 70)}`;

function out(opts, value, human) {
  if (opts.json) console.log(JSON.stringify(value, null, 2));
  else console.log(typeof human === 'function' ? human(value) : human);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv.shift();
  const o = parseArgs(argv);

  if (!cmd || o.help || cmd === 'help') {
    console.log(USAGE);
    return 0;
  }
  if (cmd === 'mcp') {
    require('../src/mcp-server').start();
    return new Promise(() => {});
  }

  if (cmd === 'login' && (o.oauth || o.credentials)) {
    if (!o.credentials) {
      console.error(
        'usage: mailctl login --oauth --credentials <client_secret.json>\n' +
          'Create the client in one step at https://console.cloud.google.com/auth/overview (Personal mode).'
      );
      return 2;
    }
    const client = oauth.readClientFile(o.credentials);
    const tokens = await oauth.authorize({
      ...client,
      onUrl: (url) => {
        process.stderr.write('\nOpen this URL and approve access:\n\n' + url + '\n\n');
        for (const opener of ['termux-open-url', 'xdg-open', 'open']) {
          try {
            require('child_process').execFileSync(opener, [url], { stdio: 'ignore' });
            break;
          } catch {}
        }
        process.stderr.write('Waiting for the redirect...\n');
      },
    });
    const email = (await oauth.whoami(tokens.accessToken)) || o.user;
    if (!email) throw new Error('could not determine the account address');
    const acc = config.saveAccount({
      name: o.name || email,
      user: email,
      auth: 'oauth',
      provider: 'gmail',
      from: o.from || email,
      client,
      tokens,
    });
    process.stderr.write(`Signed in as ${acc.user}. Checking...\n`);
    const check = await mail.checkConnection(config.getAccount(acc.name));
    out(o, check, JSON.stringify(check, null, 2));
    return 0;
  }

  if (cmd === 'login') {
    if (!o.user || !o.pass) {
      console.error('usage: mailctl login --user you@gmail.com --password <app password>');
      return 2;
    }
    const acc = config.saveAccount({
      name: o.name || o.user,
      user: o.user,
      pass: o.pass,
      provider: o.provider,
      from: o.from,
      imap: o.imapHost ? { host: o.imapHost, port: o.imapPort || 993, secure: true } : {},
      smtp: o.smtpHost
        ? { host: o.smtpHost, port: o.smtpPort || 465, secure: (o.smtpPort || 465) === 465 }
        : {},
    });
    process.stderr.write(`Saved ${acc.name} (${acc.provider}). Checking...\n`);
    const check = await mail.checkConnection(config.getAccount(acc.name));
    out(o, check, JSON.stringify(check, null, 2));
    return check.imap.ok && check.smtp.ok ? 0 : 1;
  }
  if (cmd === 'accounts') {
    const list = config.listAccounts();
    out(o, list, () =>
      list.accounts.map((a) => `${a.name === list.default ? '*' : ' '} ${a.name}  ${a.user}  (${a.provider})`).join('\n') ||
      '(no accounts - run mailctl login)'
    );
    return 0;
  }
  if (cmd === 'logout') {
    const ok = config.removeAccount(o.rest[0]);
    out(o, { removed: ok }, ok ? 'Removed.' : 'No such account.');
    return ok ? 0 : 1;
  }

  const acc = config.getAccount(o.account);
  const mailbox = o.mailbox || 'INBOX';

  switch (cmd) {
    case 'check': {
      const r = await mail.checkConnection(acc);
      out(o, r, JSON.stringify(r, null, 2));
      return r.api ? 0 : r.imap.ok && r.smtp.ok ? 0 : 1;
    }
    case 'folders': {
      const r = await mail.listMailboxes(acc);
      out(o, r, () =>
        r.map((b) => `${String(b.unread ?? '').padStart(5)} unread  ${b.path}`).join('\n')
      );
      return 0;
    }
    case 'list': {
      const r = await mail.listMessages(acc, {
        mailbox,
        limit: o.limit || 20,
        unreadOnly: !!o.unread,
      });
      out(o, r, () => r.map(line).join('\n') || '(empty)');
      return 0;
    }
    case 'search': {
      const r = await mail.searchMessages(acc, {
        mailbox,
        from: o.senderFilter,
        to: o.to,
        subject: o.subject,
        body: o.body,
        text: o.text || (o.rest.length ? o.rest.join(' ') : undefined),
        since: o.since,
        before: o.before,
        unreadOnly: !!o.unread,
        flagged: !!o.flagged,
        limit: o.limit || 20,
      });
      out(o, r, () => r.map(line).join('\n') || '(no matches)');
      return 0;
    }
    case 'read': {
      const r = await mail.readMessage(acc, {
        uid: uidOf(acc, o.rest[0]),
        mailbox,
        markRead: !o.keepUnread,
      });
      out(
        o,
        r,
        () =>
          `From:    ${r.from}\nTo:      ${r.to}\nDate:    ${r.date}\nSubject: ${r.subject}` +
          (r.attachments.length
            ? `\nFiles:   ${r.attachments.map((a) => `${a.filename} (${a.size}b)`).join(', ')}`
            : '') +
          `\n\n${r.body}`
      );
      return 0;
    }
    case 'send': {
      const r = await mail.sendMail(acc, {
        to: o.to || o.rest.shift(),
        cc: o.cc,
        bcc: o.bcc,
        subject: o.subject,
        text: o.rest.join(' '),
      });
      out(o, r, `Sent to ${r.accepted.join(', ')}.`);
      return 0;
    }
    case 'reply': {
      const uid = uidOf(acc, o.rest.shift());
      const r = await mail.replyToMessage(acc, {
        uid,
        mailbox,
        text: o.rest.join(' '),
        replyAll: !!o.replyAll,
        quote: !!o.quote,
      });
      out(o, r, `Replied to ${r.to}.`);
      return 0;
    }
    case 'flag': {
      const r = await mail.flagMessage(acc, {
        uid: uidOf(acc, o.rest[0]),
        mailbox,
        action: o.rest[1],
      });
      out(o, r, `uid ${r.uid}: ${r.action}.`);
      return 0;
    }
    case 'move': {
      const r = await mail.moveMessage(acc, {
        uid: uidOf(acc, o.rest[0]),
        mailbox,
        target: o.rest.slice(1).join(' '),
      });
      out(o, r, `Moved uid ${r.uid} to ${r.to}.`);
      return 0;
    }
    case 'delete': {
      const r = await mail.deleteMessage(acc, { uid: uidOf(acc, o.rest[0]), mailbox });
      out(o, r, `Trashed uid ${r.uid}.`);
      return 0;
    }
    case 'attachment': {
      const r = await mail.saveAttachment(acc, {
        uid: uidOf(acc, o.rest[0]),
        mailbox,
        filename: o.file,
        directory: o.dir || '.',
      });
      out(o, r, `Saved ${r.saved} (${r.size} bytes).`);
      return 0;
    }
    default:
      console.error(`unknown command: ${cmd}\n`);
      console.log(USAGE);
      return 2;
  }
}

// IMAP uses numeric uids, the Gmail API uses string message ids
function uidOf(account, value) {
  return account.auth === 'oauth' ? String(value) : Number(value);
}

main().then(
  (c) => process.exit(c || 0),
  (e) => {
    console.error('error: ' + e.message);
    process.exit(1);
  }
);
