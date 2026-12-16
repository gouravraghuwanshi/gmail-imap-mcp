'use strict';
// Gmail API backend. Same function signatures as src/mail.js (the IMAP
// backend), so the CLI and the MCP server do not care which one is in use.
//
// Message ids here are Gmail message ids (strings) instead of IMAP uids.

const fs = require('fs');
const path = require('path');
const oauth = require('./oauth');

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/* ----------------------------------------------------------- transport --- */

async function token(account) {
  const t = account.tokens || {};
  if (t.accessToken && t.expiresAt && Date.now() < t.expiresAt) return t.accessToken;
  if (!t.refreshToken) throw new Error('not signed in - run: mailctl login --oauth');
  const fresh = await oauth.refresh({
    clientId: account.client.clientId,
    clientSecret: account.client.clientSecret,
    refreshToken: t.refreshToken,
  });
  account.tokens = fresh;
  if (account.saveTokens) account.saveTokens(fresh);
  return fresh.accessToken;
}

async function api(account, pathname, { method = 'GET', query, body } = {}) {
  const url = new URL(API + pathname);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    }
  }
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${await token(account)}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      msg = JSON.parse(text).error.message;
    } catch {}
    throw new Error(`Gmail API ${res.status}: ${msg}`);
  }
  return res.status === 204 ? null : res.json();
}

/* ------------------------------------------------------------- helpers --- */

const header = (msg, name) => {
  const h = ((msg.payload && msg.payload.headers) || []).find(
    (x) => x.name.toLowerCase() === name.toLowerCase()
  );
  return h ? h.value : null;
};

const b64 = (data) => Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function htmlToText(html) {
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Walk the MIME tree for the best text body and the attachment list. */
function extractBody(payload) {
  let text = '';
  let html = '';
  const attachments = [];
  (function walk(part) {
    if (!part) return;
    const type = part.mimeType || '';
    const filename = part.filename;
    if (filename && part.body && part.body.attachmentId) {
      attachments.push({
        filename,
        contentType: type,
        size: part.body.size,
        attachmentId: part.body.attachmentId,
      });
    } else if (type === 'text/plain' && part.body && part.body.data) {
      text += b64(part.body.data).toString('utf8');
    } else if (type === 'text/html' && part.body && part.body.data) {
      html += b64(part.body.data).toString('utf8');
    }
    for (const p of part.parts || []) walk(p);
  })(payload);
  return { text: text || htmlToText(html), attachments };
}

function summarize(msg) {
  const labels = msg.labelIds || [];
  return {
    uid: msg.id,
    threadId: msg.threadId,
    mailbox: labels.includes('INBOX') ? 'INBOX' : labels[0] || 'ALL',
    date: msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : null,
    from: header(msg, 'From'),
    to: header(msg, 'To'),
    subject: header(msg, 'Subject') || '(no subject)',
    unread: labels.includes('UNREAD'),
    flagged: labels.includes('STARRED'),
    messageId: header(msg, 'Message-ID'),
    snippet: msg.snippet,
  };
}

/** Folder name -> Gmail search scope. IMAP-style names are accepted too. */
function mailboxQuery(mailbox) {
  if (!mailbox || mailbox === 'INBOX') return 'in:inbox';
  const m = String(mailbox).replace(/^\[Gmail\]\//i, '').toLowerCase();
  if (m === 'all mail' || m === 'all') return '';
  if (m === 'sent' || m === 'sent mail') return 'in:sent';
  if (m === 'trash' || m === 'bin') return 'in:trash';
  if (m === 'spam' || m === 'junk') return 'in:spam';
  if (m === 'drafts' || m === 'draft') return 'in:drafts';
  if (m === 'starred') return 'is:starred';
  return `label:${JSON.stringify(mailbox)}`;
}

async function fetchMetadata(account, ids) {
  const out = [];
  for (const { id } of ids) {
    const msg = await api(account, `/messages/${id}`, {
      query: {
        format: 'metadata',
        metadataHeaders: ['From', 'To', 'Subject', 'Date', 'Message-ID'].join(','),
      },
    });
    out.push(summarize(msg));
  }
  return out;
}

async function query(account, q, limit) {
  const res = await api(account, '/messages', {
    query: { q, maxResults: Math.min(limit, 100) },
  });
  return fetchMetadata(account, res.messages || []);
}

/* ------------------------------------------------------------- reading --- */

async function listMailboxes(account) {
  const res = await api(account, '/labels');
  const out = [];
  for (const label of res.labels || []) {
    const detail = await api(account, `/labels/${label.id}`);
    out.push({
      path: detail.name,
      name: detail.name,
      specialUse: detail.type === 'system' ? detail.id : null,
      messages: detail.messagesTotal,
      unread: detail.messagesUnread,
    });
  }
  return out;
}

async function listMessages(account, { mailbox = 'INBOX', limit = 20, unreadOnly = false } = {}) {
  const q = [mailboxQuery(mailbox), unreadOnly ? 'is:unread' : ''].filter(Boolean).join(' ');
  return query(account, q, limit);
}

async function searchMessages(
  account,
  {
    mailbox = 'INBOX',
    from,
    to,
    subject,
    body,
    text,
    since,
    before,
    unreadOnly,
    flagged,
    limit = 20,
  } = {}
) {
  const date = (d) => new Date(d).toISOString().slice(0, 10).replace(/-/g, '/');
  const q = [
    mailboxQuery(mailbox),
    from && `from:${from}`,
    to && `to:${to}`,
    subject && `subject:${JSON.stringify(subject)}`,
    body && JSON.stringify(body),
    text && JSON.stringify(text),
    since && `after:${date(since)}`,
    before && `before:${date(before)}`,
    unreadOnly && 'is:unread',
    flagged && 'is:starred',
  ]
    .filter(Boolean)
    .join(' ');
  return query(account, q, limit);
}

async function readMessage(
  account,
  { uid, mailbox = 'INBOX', markRead = true, maxChars = 20000 } = {}
) {
  if (!uid) throw new Error('uid is required');
  const msg = await api(account, `/messages/${uid}`, { query: { format: 'full' } });
  const { text, attachments } = extractBody(msg.payload);
  if (markRead && (msg.labelIds || []).includes('UNREAD')) {
    await api(account, `/messages/${uid}/modify`, {
      method: 'POST',
      body: { removeLabelIds: ['UNREAD'] },
    });
  }
  const truncated = text.length > maxChars;
  return {
    uid: msg.id,
    threadId: msg.threadId,
    mailbox,
    date: msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : null,
    from: header(msg, 'From'),
    to: header(msg, 'To'),
    cc: header(msg, 'Cc'),
    subject: header(msg, 'Subject') || '(no subject)',
    messageId: header(msg, 'Message-ID'),
    inReplyTo: header(msg, 'In-Reply-To'),
    references: header(msg, 'References'),
    body: truncated ? text.slice(0, maxChars) + '\n…[truncated]' : text,
    truncated,
    attachments: attachments.map(({ attachmentId, ...a }) => a),
    _attachments: attachments,
  };
}

async function saveAttachment(account, { uid, filename, directory = '.' } = {}) {
  const msg = await api(account, `/messages/${uid}`, { query: { format: 'full' } });
  const { attachments } = extractBody(msg.payload);
  const att = attachments.find((a) => !filename || a.filename === filename);
  if (!att) throw new Error('attachment not found');
  const data = await api(account, `/messages/${uid}/attachments/${att.attachmentId}`);
  const buf = b64(data.data);
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, att.filename || `attachment-${uid}`);
  fs.writeFileSync(target, buf);
  return { saved: target, size: buf.length, contentType: att.contentType };
}

/* ------------------------------------------------------------- writing --- */

function encodeHeader(value) {
  // RFC 2047 for non-ASCII subjects
  return /[^\x00-\x7F]/.test(value)
    ? `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
    : value;
}

function buildMime({ from, to, cc, bcc, subject, text, html, headers = {} }) {
  const lines = [
    `From: ${from}`,
    `To: ${[].concat(to).join(', ')}`,
    cc ? `Cc: ${[].concat(cc).join(', ')}` : null,
    bcc ? `Bcc: ${[].concat(bcc).join(', ')}` : null,
    `Subject: ${encodeHeader(subject || '(no subject)')}`,
    'MIME-Version: 1.0',
    ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    `Content-Type: ${html ? 'text/html' : 'text/plain'}; charset="UTF-8"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(html || text || '', 'utf8').toString('base64'),
  ].filter((l) => l !== null);
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

async function sendMail(account, { to, cc, bcc, subject, text, html, headers, threadId } = {}) {
  if (!to) throw new Error('to is required');
  const raw = buildMime({
    from: account.from || account.user,
    to,
    cc,
    bcc,
    subject,
    text,
    html,
    headers,
  });
  const res = await api(account, '/messages/send', {
    method: 'POST',
    body: threadId ? { raw, threadId } : { raw },
  });
  return {
    sent: true,
    messageId: res.id,
    threadId: res.threadId,
    accepted: [].concat(to),
    rejected: [],
  };
}

async function replyToMessage(
  account,
  { uid, mailbox = 'INBOX', text, html, replyAll = false, quote = false } = {}
) {
  const msg = await readMessage(account, { uid, mailbox, markRead: false, maxChars: 4000 });
  const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
  let bodyText = text;
  if (quote && text) {
    const quoted = String(msg.body || '')
      .split('\n')
      .map((l) => '> ' + l)
      .join('\n');
    bodyText = `${text}\n\nOn ${msg.date}, ${msg.from} wrote:\n${quoted}`;
  }
  const headers = {};
  if (msg.messageId) {
    headers['In-Reply-To'] = msg.messageId;
    headers['References'] = [msg.references, msg.messageId].filter(Boolean).join(' ');
  }
  const res = await sendMail(account, {
    to: msg.from,
    cc: replyAll ? msg.cc : undefined,
    subject,
    text: bodyText,
    html,
    headers,
    threadId: msg.threadId,
  });
  return { ...res, to: msg.from, subject };
}

/* --------------------------------------------------------------- flags --- */

async function flagMessage(account, { uid, action } = {}) {
  const map = {
    read: { removeLabelIds: ['UNREAD'] },
    unread: { addLabelIds: ['UNREAD'] },
    star: { addLabelIds: ['STARRED'] },
    unstar: { removeLabelIds: ['STARRED'] },
  };
  if (!map[action]) throw new Error('action must be read, unread, star or unstar');
  await api(account, `/messages/${uid}/modify`, { method: 'POST', body: map[action] });
  return { uid, action };
}

async function moveMessage(account, { uid, target } = {}) {
  if (!target) throw new Error('target mailbox is required');
  const name = String(target).replace(/^\[Gmail\]\//i, '');
  if (/^all mail$/i.test(name)) {
    await api(account, `/messages/${uid}/modify`, {
      method: 'POST',
      body: { removeLabelIds: ['INBOX'] },
    });
    return { uid, to: 'All Mail (archived)' };
  }
  const labels = await api(account, '/labels');
  const label = (labels.labels || []).find(
    (l) => l.name.toLowerCase() === name.toLowerCase() || l.id === name.toUpperCase()
  );
  if (!label) throw new Error(`no label named "${target}" - use list_mailboxes to see them`);
  await api(account, `/messages/${uid}/modify`, {
    method: 'POST',
    body: { addLabelIds: [label.id], removeLabelIds: ['INBOX'] },
  });
  return { uid, to: label.name };
}

async function deleteMessage(account, { uid } = {}) {
  await api(account, `/messages/${uid}/trash`, { method: 'POST' });
  return { uid, to: 'TRASH' };
}

async function checkConnection(account) {
  const profile = await api(account, '/profile');
  const inbox = await api(account, '/labels/INBOX');
  return {
    account: account.name,
    user: profile.emailAddress,
    provider: 'gmail',
    auth: 'oauth',
    api: { ok: true, messages: inbox.messagesTotal, unread: inbox.messagesUnread },
    historyId: profile.historyId,
  };
}

module.exports = {
  listMailboxes,
  listMessages,
  searchMessages,
  readMessage,
  saveAttachment,
  sendMail,
  replyToMessage,
  flagMessage,
  moveMessage,
  deleteMessage,
  checkConnection,
};
