'use strict';
// MCP server (stdio, JSON-RPC 2.0) exposing an IMAP/SMTP mailbox as tools.

const mail = require('./backend');
const config = require('./config');
const pkg = require('../package.json');

const PROTOCOL = '2024-11-05';
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });
const bool = (description) => ({ type: 'boolean', description });
const account = () => str('Account name (optional, uses the default account)');

const TOOLS = [
  {
    name: 'check_mail_account',
    description: 'Verify the configured mailbox: IMAP/SMTP connectivity and unread count.',
    inputSchema: { type: 'object', properties: { account: account() } },
    handler: (a, acc) => mail.checkConnection(acc),
  },
  {
    name: 'list_mailboxes',
    description: 'List mail folders with their message and unread counts.',
    inputSchema: { type: 'object', properties: { account: account() } },
    handler: (a, acc) => mail.listMailboxes(acc),
  },
  {
    name: 'list_messages',
    description:
      'List the newest messages of a mailbox (summaries only: uid, from, subject, date, unread).',
    inputSchema: {
      type: 'object',
      properties: {
        mailbox: str('Folder, default INBOX'),
        limit: num('Max messages, default 20'),
        unreadOnly: bool('Only unread messages'),
        account: account(),
      },
    },
    handler: (a, acc) => mail.listMessages(acc, a),
  },
  {
    name: 'search_messages',
    description:
      'Search a mailbox by sender, recipient, subject, body text or date range. All criteria are ANDed.',
    inputSchema: {
      type: 'object',
      properties: {
        mailbox: str('Folder, default INBOX'),
        from: str('Substring of the sender address'),
        to: str('Substring of a recipient address'),
        subject: str('Substring of the subject'),
        body: str('Substring in the body'),
        text: str('Substring anywhere (headers or body)'),
        since: str('Only messages on/after this date (YYYY-MM-DD)'),
        before: str('Only messages before this date (YYYY-MM-DD)'),
        unreadOnly: bool('Only unread messages'),
        flagged: bool('Only starred/flagged messages'),
        limit: num('Max results, default 20'),
        account: account(),
      },
    },
    handler: (a, acc) => mail.searchMessages(acc, a),
  },
  {
    name: 'read_message',
    description:
      'Read one message in full: headers, plain text body and the list of attachments. Marks it read unless markRead is false.',
    inputSchema: {
      type: 'object',
      properties: {
        uid: str('Message uid from list_messages/search_messages'),
        mailbox: str('Folder the uid belongs to, default INBOX'),
        markRead: bool('Mark the message as read, default true'),
        maxChars: num('Truncate the body to this many characters, default 20000'),
        account: account(),
      },
      required: ['uid'],
    },
    handler: (a, acc) => mail.readMessage(acc, a),
  },
  {
    name: 'send_mail',
    description: 'Send an email from the configured account.',
    inputSchema: {
      type: 'object',
      properties: {
        to: {
          oneOf: [str('Recipient'), { type: 'array', items: { type: 'string' } }],
          description: 'Recipient address, or an array of addresses',
        },
        cc: { oneOf: [str('Cc'), { type: 'array', items: { type: 'string' } }] },
        bcc: { oneOf: [str('Bcc'), { type: 'array', items: { type: 'string' } }] },
        subject: str('Subject line'),
        text: str('Plain text body'),
        html: str('HTML body (optional, use instead of or with text)'),
        account: account(),
      },
      required: ['to', 'subject'],
    },
    handler: (a, acc) => mail.sendMail(acc, a),
  },
  {
    name: 'reply_to_message',
    description:
      'Reply to a message, keeping In-Reply-To/References so it stays in the same thread.',
    inputSchema: {
      type: 'object',
      properties: {
        uid: str('Message uid to reply to'),
        mailbox: str('Folder of the message, default INBOX'),
        text: str('Reply body'),
        replyAll: bool('Also reply to the Cc recipients'),
        quote: bool('Append the quoted original message'),
        account: account(),
      },
      required: ['uid', 'text'],
    },
    handler: (a, acc) => mail.replyToMessage(acc, a),
  },
  {
    name: 'flag_message',
    description: 'Mark a message read or unread, or star/unstar it.',
    inputSchema: {
      type: 'object',
      properties: {
        uid: str('Message uid'),
        mailbox: str('Folder, default INBOX'),
        action: { type: 'string', enum: ['read', 'unread', 'star', 'unstar'] },
        account: account(),
      },
      required: ['uid', 'action'],
    },
    handler: (a, acc) => mail.flagMessage(acc, a),
  },
  {
    name: 'move_message',
    description: 'Move a message to another folder (e.g. archive or a label).',
    inputSchema: {
      type: 'object',
      properties: {
        uid: str('Message uid'),
        mailbox: str('Current folder, default INBOX'),
        target: str('Destination folder'),
        account: account(),
      },
      required: ['uid', 'target'],
    },
    handler: (a, acc) => mail.moveMessage(acc, a),
  },
  {
    name: 'delete_message',
    description: 'Move a message to the trash folder.',
    inputSchema: {
      type: 'object',
      properties: {
        uid: str('Message uid'),
        mailbox: str('Folder, default INBOX'),
        account: account(),
      },
      required: ['uid'],
    },
    handler: (a, acc) => mail.deleteMessage(acc, a),
  },
  {
    name: 'save_attachment',
    description: 'Save an attachment of a message to a local directory.',
    inputSchema: {
      type: 'object',
      properties: {
        uid: str('Message uid'),
        mailbox: str('Folder, default INBOX'),
        filename: str('Attachment file name (default: the first attachment)'),
        directory: str('Target directory, default the current directory'),
        account: account(),
      },
      required: ['uid'],
    },
    handler: (a, acc) => mail.saveAttachment(acc, a),
  },
  {
    name: 'list_accounts',
    description: 'List the configured mail accounts and which one is the default.',
    inputSchema: { type: 'object', properties: {} },
    handler: () => config.listAccounts(),
  },
];

/* ----------------------------------------------------------- transport --- */

const write = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const result = (id, value) => write({ jsonrpc: '2.0', id, result: value });
const error = (id, code, message) => write({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(req) {
  const { id, method, params } = req;
  switch (method) {
    case 'initialize':
      return result(id, {
        protocolVersion: PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'mail', version: pkg.version },
      });
    case 'notifications/initialized':
    case 'initialized':
      return;
    case 'ping':
      return result(id, {});
    case 'tools/list':
      return result(id, {
        tools: TOOLS.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
        })),
      });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === (params && params.name));
      if (!tool) return error(id, -32602, `unknown tool: ${params && params.name}`);
      const args = (params && params.arguments) || {};
      try {
        const acc = tool.name === 'list_accounts' ? null : config.getAccount(args.account);
        const value = await tool.handler(args, acc);
        return result(id, { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
      } catch (e) {
        return result(id, {
          content: [{ type: 'text', text: `error: ${e.message}` }],
          isError: true,
        });
      }
    }
    default:
      if (id === undefined) return;
      return error(id, -32601, `method not found: ${method}`);
  }
}

function start() {
  try {
    config.getAccount();
  } catch (e) {
    process.stderr.write('gmail-imap-mcp: ' + e.message + '\n');
  }
  let buf = '';
  let pending = 0;
  let ended = false;
  const maybeExit = () => {
    if (ended && pending === 0) process.exit(0);
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let req;
      try {
        req = JSON.parse(line);
      } catch {
        error(null, -32700, 'parse error');
        continue;
      }
      pending++;
      Promise.resolve(handle(req))
        .catch((e) => {
          if (req.id !== undefined) error(req.id, -32603, e.message);
        })
        .finally(() => {
          pending--;
          maybeExit();
        });
    }
  });
  process.stdin.on('end', () => {
    ended = true;
    maybeExit();
  });
}

module.exports = { start, TOOLS };
