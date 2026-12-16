'use strict';
// Account configuration for mail-mcp.
//
// Credentials come from (in order): environment variables, then the config
// file ~/.config/mail-mcp/accounts.json written by `mailctl login`.

const fs = require('fs');
const os = require('os');
const path = require('path');

const CONFIG_DIR =
  process.env.GMAIL_MCP_HOME || path.join(os.homedir(), '.config', 'gmail-imap-mcp');
const CONFIG_FILE = path.join(CONFIG_DIR, 'accounts.json');

// Known providers so users only have to give an address and an app password.
const PROVIDERS = {
  gmail: {
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    // Gmail's IMAP folder names live under [Gmail]/
    folders: { sent: '[Gmail]/Sent Mail', trash: '[Gmail]/Trash', archive: null },
  },
  outlook: {
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    folders: { sent: 'Sent Items', trash: 'Deleted Items', archive: 'Archive' },
  },
  yahoo: {
    imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
    folders: { sent: 'Sent', trash: 'Trash', archive: 'Archive' },
  },
  fastmail: {
    imap: { host: 'imap.fastmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.fastmail.com', port: 465, secure: true },
    folders: { sent: 'Sent', trash: 'Trash', archive: 'Archive' },
  },
  icloud: {
    imap: { host: 'imap.mail.me.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
    folders: { sent: 'Sent Messages', trash: 'Deleted Messages', archive: 'Archive' },
  },
  zoho: {
    imap: { host: 'imap.zoho.com', port: 993, secure: true },
    smtp: { host: 'smtp.zoho.com', port: 465, secure: true },
    folders: { sent: 'Sent', trash: 'Trash', archive: 'Archive' },
  },
};

function guessProvider(user) {
  const domain = String(user).split('@')[1] || '';
  if (/gmail\.com|googlemail\.com/i.test(domain)) return 'gmail';
  if (/outlook\.|hotmail\.|live\.|office365/i.test(domain)) return 'outlook';
  if (/yahoo\./i.test(domain)) return 'yahoo';
  if (/fastmail\./i.test(domain)) return 'fastmail';
  if (/icloud\.com|me\.com|mac\.com/i.test(domain)) return 'icloud';
  if (/zoho\./i.test(domain)) return 'zoho';
  return null;
}

function readFileConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return { accounts: {}, default: null };
  }
}

function writeFileConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return cfg;
}

/** Build a full account object from a partial one (provider defaults + overrides). */
function materialize(partial) {
  const provider = partial.provider || guessProvider(partial.user);
  const preset = (provider && PROVIDERS[provider]) || {};
  const acc = {
    name: partial.name || partial.user,
    user: partial.user,
    pass: partial.pass,
    auth: partial.auth || (partial.tokens ? 'oauth' : 'app-password'),
    provider: provider || 'custom',
    from: partial.from || partial.user,
    imap: { ...(preset.imap || {}), ...(partial.imap || {}) },
    smtp: { ...(preset.smtp || {}), ...(partial.smtp || {}) },
    folders: { ...(preset.folders || {}), ...(partial.folders || {}) },
  };
  if (acc.auth === 'oauth') {
    acc.client = partial.client;
    acc.tokens = partial.tokens;
    // the Gmail API backend refreshes tokens and writes them back
    acc.saveTokens = (tokens) => saveTokens(acc.name, tokens);
  }
  return acc;
}

/** Persist refreshed OAuth tokens for an account. */
function saveTokens(name, tokens) {
  const cfg = readFileConfig();
  if (!cfg.accounts || !cfg.accounts[name]) return;
  cfg.accounts[name].tokens = tokens;
  writeFileConfig(cfg);
}

function envAccount() {
  const user = process.env.MAIL_USER || process.env.IMAP_USER;
  const pass = process.env.MAIL_PASSWORD || process.env.IMAP_PASSWORD;
  if (!user || !pass) return null;
  const imap = {};
  const smtp = {};
  if (process.env.IMAP_HOST) imap.host = process.env.IMAP_HOST;
  if (process.env.IMAP_PORT) imap.port = Number(process.env.IMAP_PORT);
  if (process.env.SMTP_HOST) smtp.host = process.env.SMTP_HOST;
  if (process.env.SMTP_PORT) {
    smtp.port = Number(process.env.SMTP_PORT);
    smtp.secure = Number(process.env.SMTP_PORT) === 465;
  }
  return materialize({
    name: 'env',
    user,
    pass,
    provider: process.env.MAIL_PROVIDER,
    from: process.env.MAIL_FROM,
    imap,
    smtp,
  });
}

/** Resolve an account by name (or the default one). Throws when none exists. */
function getAccount(name) {
  const env = envAccount();
  if (env && (!name || name === 'env')) return env;

  const cfg = readFileConfig();
  const key = name || cfg.default || Object.keys(cfg.accounts || {})[0];
  const acc = key && cfg.accounts && cfg.accounts[key];
  if (!acc) {
    throw new Error(
      name
        ? `no account named "${name}" - run: mailctl login --user you@gmail.com --password <app password>`
        : 'no mail account configured - run: mailctl login --user you@gmail.com --password <app password>'
    );
  }
  return materialize({ name: key, ...acc });
}

function listAccounts() {
  const cfg = readFileConfig();
  const names = Object.keys(cfg.accounts || {});
  const env = envAccount();
  return {
    default: cfg.default || names[0] || (env ? 'env' : null),
    accounts: [
      ...(env ? [{ name: 'env', user: env.user, provider: env.provider, source: 'environment' }] : []),
      ...names.map((n) => ({
        name: n,
        user: cfg.accounts[n].user,
        provider: cfg.accounts[n].provider || guessProvider(cfg.accounts[n].user) || 'custom',
        source: CONFIG_FILE,
      })),
    ],
  };
}

function saveAccount(partial, { makeDefault = true } = {}) {
  const acc = materialize(partial);
  if (acc.auth !== 'oauth' && !acc.imap.host) {
    throw new Error(
      'unknown provider - pass --imap-host and --smtp-host (or --provider gmail|outlook|yahoo|fastmail|icloud|zoho)'
    );
  }
  const cfg = readFileConfig();
  cfg.accounts = cfg.accounts || {};
  cfg.accounts[acc.name] = {
    user: acc.user,
    pass: acc.pass,
    auth: acc.auth,
    client: acc.client,
    tokens: acc.tokens,
    provider: acc.provider,
    from: acc.from,
    imap: acc.imap,
    smtp: acc.smtp,
    folders: acc.folders,
  };
  if (makeDefault || !cfg.default) cfg.default = acc.name;
  writeFileConfig(cfg);
  return acc;
}

function removeAccount(name) {
  const cfg = readFileConfig();
  if (!cfg.accounts || !cfg.accounts[name]) return false;
  delete cfg.accounts[name];
  if (cfg.default === name) cfg.default = Object.keys(cfg.accounts)[0] || null;
  writeFileConfig(cfg);
  return true;
}

module.exports = {
  CONFIG_DIR,
  CONFIG_FILE,
  PROVIDERS,
  saveTokens,
  guessProvider,
  getAccount,
  listAccounts,
  saveAccount,
  removeAccount,
};
