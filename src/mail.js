'use strict';
// IMAP/SMTP operations. Every function takes a resolved account object from
// src/config.js and opens (or reuses) one IMAP connection.

const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const { simpleParser } = require('mailparser');

const SILENT = { enabled: false }; // imapflow logger off by default

function makeClient(account) {
  return new ImapFlow({
    host: account.imap.host,
    port: account.imap.port || 993,
    secure: account.imap.secure !== false,
    auth: { user: account.user, pass: account.pass },
    logger: SILENT,
    emitLogs: false,
  });
}

/** Open a connection, run fn, always close. */
async function withImap(account, fn) {
  const client = makeClient(account);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

function addr(a) {
  if (!a) return null;
  const list = Array.isArray(a) ? a : a.value || [];
  return list
    .map((x) => (x.name ? `${x.name} <${x.address}>` : x.address))
    .filter(Boolean)
    .join(', ');
}

function envelopeAddr(list) {
  if (!list || !list.length) return null;
  return list
    .map((x) => (x.name ? `${x.name} <${x.address}>` : x.address))
    .join(', ');
}

function summarize(msg, mailbox) {
  const e = msg.envelope || {};
  return {
    uid: msg.uid,
    mailbox,
    date: (e.date || msg.internalDate || null) && new Date(e.date || msg.internalDate).toISOString(),
    from: envelopeAddr(e.from),
    to: envelopeAddr(e.to),
    subject: e.subject || '(no subject)',
    unread: !(msg.flags && msg.flags.has('\\Seen')),
    flagged: !!(msg.flags && msg.flags.has('\\Flagged')),
    messageId: e.messageId || null,
    size: msg.size,
  };
}

/* ------------------------------------------------------------- reading --- */

async function listMailboxes(account) {
  return withImap(account, async (client) => {
    const list = await client.list();
    const out = [];
    for (const box of list) {
      let status = {};
      try {
        status = await client.status(box.path, { messages: true, unseen: true });
      } catch {}
      out.push({
        path: box.path,
        name: box.name,
        specialUse: box.specialUse || null,
        messages: status.messages,
        unread: status.unseen,
      });
    }
    return out;
  });
}

/** Newest messages of a mailbox. */
async function listMessages(account, { mailbox = 'INBOX', limit = 20, unreadOnly = false } = {}) {
  return withImap(account, async (client) => {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const uids = await client.search(unreadOnly ? { seen: false } : { all: true }, { uid: true });
      const take = uids.slice(-limit).reverse();
      if (!take.length) return [];
      const out = [];
      for await (const msg of client.fetch(
        take.join(','),
        { uid: true, envelope: true, flags: true, size: true },
        { uid: true }
      )) {
        out.push(summarize(msg, mailbox));
      }
      return out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    } finally {
      lock.release();
    }
  });
}

/**
 * Search a mailbox. All criteria are optional and combined with AND.
 * from/to/subject/body are substrings, since/before are dates (YYYY-MM-DD).
 */
async function searchMessages(
  account,
  { mailbox = 'INBOX', from, to, subject, body, text, since, before, unreadOnly, flagged, limit = 20 } = {}
) {
  return withImap(account, async (client) => {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const query = {};
      if (from) query.from = from;
      if (to) query.to = to;
      if (subject) query.subject = subject;
      if (body) query.body = body;
      if (text) query.text = text;
      if (since) query.since = new Date(since);
      if (before) query.before = new Date(before);
      if (unreadOnly) query.seen = false;
      if (flagged) query.flagged = true;
      if (!Object.keys(query).length) query.all = true;

      const uids = await client.search(query, { uid: true });
      const take = uids.slice(-limit).reverse();
      if (!take.length) return [];
      const out = [];
      for await (const msg of client.fetch(
        take.join(','),
        { uid: true, envelope: true, flags: true, size: true },
        { uid: true }
      )) {
        out.push(summarize(msg, mailbox));
      }
      return out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    } finally {
      lock.release();
    }
  });
}

/** Full message: headers, text body, attachment list. */
async function readMessage(
  account,
  { uid, mailbox = 'INBOX', markRead = true, maxChars = 20000 } = {}
) {
  if (!uid) throw new Error('uid is required');
  return withImap(account, async (client) => {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const dl = await client.download(String(uid), undefined, { uid: true });
      if (!dl || !dl.content) throw new Error(`message uid ${uid} not found in ${mailbox}`);
      const parsed = await simpleParser(dl.content);
      if (markRead) {
        try {
          await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        } catch {}
      }
      let text = parsed.text || '';
      if (!text && parsed.html) {
        text = String(parsed.html)
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/p>/gi, '\n\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\n{3,}/g, '\n\n');
      }
      const truncated = text.length > maxChars;
      return {
        uid: Number(uid),
        mailbox,
        date: parsed.date ? parsed.date.toISOString() : null,
        from: addr(parsed.from),
        to: addr(parsed.to),
        cc: addr(parsed.cc),
        subject: parsed.subject || '(no subject)',
        messageId: parsed.messageId || null,
        inReplyTo: parsed.inReplyTo || null,
        references: parsed.references || null,
        body: truncated ? text.slice(0, maxChars) + '\n…[truncated]' : text,
        truncated,
        attachments: (parsed.attachments || []).map((a) => ({
          filename: a.filename,
          contentType: a.contentType,
          size: a.size,
        })),
      };
    } finally {
      lock.release();
    }
  });
}

/** Save one attachment to disk. */
async function saveAttachment(account, { uid, mailbox = 'INBOX', filename, directory = '.' } = {}) {
  const fs = require('fs');
  const path = require('path');
  return withImap(account, async (client) => {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const dl = await client.download(String(uid), undefined, { uid: true });
      const parsed = await simpleParser(dl.content);
      const att = (parsed.attachments || []).find(
        (a) => !filename || a.filename === filename
      );
      if (!att) throw new Error('attachment not found');
      fs.mkdirSync(directory, { recursive: true });
      const target = path.join(directory, att.filename || `attachment-${uid}`);
      fs.writeFileSync(target, att.content);
      return { saved: target, size: att.content.length, contentType: att.contentType };
    } finally {
      lock.release();
    }
  });
}

/* ------------------------------------------------------------- writing --- */

function transport(account) {
  return nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port || 465,
    secure: account.smtp.secure !== false && (account.smtp.port || 465) === 465,
    auth: { user: account.user, pass: account.pass },
  });
}

async function sendMail(account, { to, cc, bcc, subject, text, html, attachments, headers } = {}) {
  if (!to) throw new Error('to is required');
  if (!subject && !text && !html) throw new Error('nothing to send');
  const info = await transport(account).sendMail({
    from: account.from || account.user,
    to: Array.isArray(to) ? to.join(', ') : to,
    cc: Array.isArray(cc) ? cc.join(', ') : cc,
    bcc: Array.isArray(bcc) ? bcc.join(', ') : bcc,
    subject: subject || '(no subject)',
    text: text || undefined,
    html: html || undefined,
    attachments,
    headers,
  });
  // Most providers (Gmail included) file SMTP sends in Sent automatically.
  return { sent: true, messageId: info.messageId, accepted: info.accepted, rejected: info.rejected };
}

/** Reply to a message, keeping the thread headers intact. */
async function replyToMessage(
  account,
  { uid, mailbox = 'INBOX', text, html, replyAll = false, quote = false } = {}
) {
  const msg = await readMessage(account, { uid, mailbox, markRead: false, maxChars: 4000 });
  const to = msg.from;
  const cc = replyAll ? msg.cc : undefined;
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
    headers['References'] = [msg.references, msg.messageId].filter(Boolean).flat().join(' ');
  }
  const res = await sendMail(account, { to, cc, subject, text: bodyText, html, headers });
  return { ...res, to, subject };
}

/* --------------------------------------------------------------- flags --- */

async function flagMessage(account, { uid, mailbox = 'INBOX', action } = {}) {
  const map = {
    read: ['\\Seen', 'add'],
    unread: ['\\Seen', 'remove'],
    star: ['\\Flagged', 'add'],
    unstar: ['\\Flagged', 'remove'],
  };
  const entry = map[action];
  if (!entry) throw new Error('action must be read, unread, star or unstar');
  const [flag, op] = entry;
  return withImap(account, async (client) => {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const uids = String(uid);
      if (op === 'add') await client.messageFlagsAdd(uids, [flag], { uid: true });
      else await client.messageFlagsRemove(uids, [flag], { uid: true });
      return { uid: Number(uid), action, mailbox };
    } finally {
      lock.release();
    }
  });
}

async function moveMessage(account, { uid, mailbox = 'INBOX', target } = {}) {
  if (!target) throw new Error('target mailbox is required');
  return withImap(account, async (client) => {
    const lock = await client.getMailboxLock(mailbox);
    try {
      await client.messageMove(String(uid), target, { uid: true });
      return { uid: Number(uid), from: mailbox, to: target };
    } finally {
      lock.release();
    }
  });
}

async function deleteMessage(account, { uid, mailbox = 'INBOX' } = {}) {
  const trash = (account.folders && account.folders.trash) || 'Trash';
  return moveMessage(account, { uid, mailbox, target: trash });
}

/* --------------------------------------------------------------- misc ---- */

async function checkConnection(account) {
  const imap = await withImap(account, async (client) => {
    const status = await client.status('INBOX', { messages: true, unseen: true });
    return { ok: true, messages: status.messages, unread: status.unseen };
  });
  let smtp = { ok: false };
  try {
    await transport(account).verify();
    smtp = { ok: true };
  } catch (e) {
    smtp = { ok: false, error: e.message };
  }
  return {
    account: account.name,
    user: account.user,
    provider: account.provider,
    imap: { host: account.imap.host, ...imap },
    smtp: { host: account.smtp.host, ...smtp },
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
