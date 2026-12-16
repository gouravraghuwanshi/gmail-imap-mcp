'use strict';
// Google OAuth for the Gmail API backend.
//
// Works with a "Personal mode" OAuth client (Google Cloud → Google Auth
// Platform → quick setup for personal use): one step, no consent screen to
// fill in, no app verification, no 100-test-user list, and because the app is
// not in Testing the refresh token does not expire after 7 days.

const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { URL, URLSearchParams } = require('url');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify', // read, label, trash
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
];

/** Read a client_secret_*.json downloaded from Google Cloud. */
function readClientFile(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const c = raw.installed || raw.web || raw;
  if (!c.client_id) throw new Error(`${file} is not an OAuth client JSON (no client_id)`);
  return { clientId: c.client_id, clientSecret: c.client_secret || null };
}

async function post(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `${body.error || res.status}: ${body.error_description || JSON.stringify(body)}`
    );
  }
  return body;
}

function pkce() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function buildAuthUrl({ clientId, redirectUri, challenge, state }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  });
  return `${AUTH_URL}?${q.toString()}`;
}

/**
 * Run the loopback authorization flow.
 * Prints the URL (the caller opens it however it can) and waits for the
 * redirect on 127.0.0.1. Resolves with the token set.
 */
function authorize({ clientId, clientSecret, port = 0, onUrl } = {}) {
  const { verifier, challenge } = pkce();
  const state = crypto.randomBytes(12).toString('hex');

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code');
      const err = url.searchParams.get('error');
      const gotState = url.searchParams.get('state');
      const reply = (msg) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          `<html><body style="font-family:system-ui;padding:3em;text-align:center">
           <h2>${msg}</h2><p>You can close this tab and go back to the terminal.</p></body></html>`
        );
      };
      if (err) {
        reply('Authorization failed: ' + err);
        server.close();
        return reject(new Error('authorization denied: ' + err));
      }
      if (!code || gotState !== state) {
        reply('Unexpected response.');
        return;
      }
      reply('Signed in.');
      server.close();
      try {
        const tokens = await post(TOKEN_URL, {
          code,
          client_id: clientId,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
          redirect_uri: `http://127.0.0.1:${server.address().port}`,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        });
        resolve(normalize(tokens));
      } catch (e) {
        reject(e);
      }
    });

    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const redirectUri = `http://127.0.0.1:${server.address().port}`;
      const url = buildAuthUrl({ clientId, redirectUri, challenge, state });
      if (onUrl) onUrl(url);
    });
  });
}

function normalize(tokens) {
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || null,
    expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000 - 60000,
    scope: tokens.scope,
    tokenType: tokens.token_type,
  };
}

async function refresh({ clientId, clientSecret, refreshToken }) {
  const tokens = await post(TOKEN_URL, {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  return { ...normalize(tokens), refreshToken };
}

/** Who the tokens belong to. */
async function whoami(accessToken) {
  const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const body = await res.json();
  return body.email || null;
}

module.exports = { SCOPES, readClientFile, authorize, refresh, whoami };
