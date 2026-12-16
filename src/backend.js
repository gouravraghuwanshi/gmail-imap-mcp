'use strict';
// Picks the backend for an account: Gmail API when it was set up with OAuth,
// IMAP/SMTP when it uses an app password. Both expose the same functions.

const imap = require('./mail');
const gmail = require('./gmail-api');

function backendFor(account) {
  return account && account.auth === 'oauth' ? gmail : imap;
}

const NAMES = [
  'listMailboxes',
  'listMessages',
  'searchMessages',
  'readMessage',
  'saveAttachment',
  'sendMail',
  'replyToMessage',
  'flagMessage',
  'moveMessage',
  'deleteMessage',
  'checkConnection',
];

const api = {};
for (const name of NAMES) {
  api[name] = (account, ...args) => backendFor(account)[name](account, ...args);
}

module.exports = { ...api, backendFor };
