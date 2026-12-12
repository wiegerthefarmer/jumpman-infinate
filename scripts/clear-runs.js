#!/usr/bin/env node
// Developer tool, not part of the game: clear one player's runs from the world
// tables for one day (test runs, say), with their favourites.
//
//   node scripts/clear-runs.js --name WAV --date 2026-12-12          (lists only)
//   node scripts/clear-runs.js --name WAV --date 2026-12-12 --yes    (deletes)
//
// The game's security rules let nobody delete anything, so this signs in as the
// project's admin with a Firebase service-account key, which the rules don't
// apply to. Download the key once (Firebase console > Project settings > Service
// accounts > Generate new private key) and keep it OUTSIDE the repo; this looks
// for it at --key, $BOTMAN_ADMIN_KEY, or ~/.config/botman/admin.json.
//
// "That day" is the daily run's day (Eastern time): runs created then, and any
// run of that day's daily code. For each run it deletes runs/<id> and its rows in
// scores/, endless/, daily-<date>/ and endless-<date>/; and the player's favourites
// created that day.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--yes') out.yes = true;
    else if (a[i].startsWith('--')) out[a[i].slice(2)] = a[++i];
  }
  return out;
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function token(key) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: key.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const signature = b64url(crypto.createSign('RSA-SHA256').update(head + '.' + claims).sign(key.private_key));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${signature}` }),
  });
  if (!res.ok) throw new Error('sign-in failed: ' + res.status + ' ' + (await res.text()));
  return (await res.json()).access_token;
}

// The daily day (Eastern standard time) a timestamp falls on.
const dayOf = (iso) => new Date(Date.parse(iso) - 5 * 3600e3).toISOString().slice(0, 10);

async function main() {
  const o = args();
  const name = String(o.name || '').toUpperCase();
  if (!/^[A-Z0-9.! ]{1,3}$/.test(name) || !/^\d{4}-\d{2}-\d{2}$/.test(o.date || '')) {
    console.error('usage: node scripts/clear-runs.js --name WAV --date YYYY-MM-DD [--key admin.json] [--yes]');
    process.exit(2);
  }
  const keyPath = o.key || process.env.BOTMAN_ADMIN_KEY || path.join(os.homedir(), '.config/botman/admin.json');
  if (!fs.existsSync(keyPath)) { console.error('no service-account key at ' + keyPath + ' (see the top of this file)'); process.exit(2); }
  const key = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  const project = key.project_id;
  const db = `projects/${project}/databases/(default)`;
  const base = `https://firestore.googleapis.com/v1/${db}/documents`;
  const auth = { Authorization: 'Bearer ' + (await token(key)) };

  const query = async (collectionId) => {
    const res = await fetch(`${base}:runQuery`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId }], where: { fieldFilter: { field: { fieldPath: 'name' }, op: 'EQUAL', value: { stringValue: name } } }, limit: 2000 } }),
    });
    if (!res.ok) throw new Error(collectionId + ' query failed: ' + res.status + ' ' + (await res.text()));
    return (await res.json()).filter((r) => r.document).map((r) => r.document);
  };
  const exists = async (p) => (await fetch(`${base}/${p}`, { headers: auth })).ok;

  const field = (doc, k) => doc.fields && doc.fields[k] && (doc.fields[k].stringValue ?? doc.fields[k].timestampValue);
  const runs = (await query('runs')).filter((d) => field(d, 'code') === 'DAILY-' + o.date || (field(d, 'created') && dayOf(field(d, 'created')) === o.date));
  const doomed = [];
  for (const run of runs) {
    const id = run.name.split('/').pop();
    console.log(`run ${id}  ${field(run, 'code')}  score ${run.fields.score && run.fields.score.integerValue}  created ${field(run, 'created')}`);
    doomed.push(`runs/${id}`);
    for (const table of ['scores', 'endless', `daily-${o.date}`, `endless-${o.date}`]) if (await exists(`${table}/${id}`)) doomed.push(`${table}/${id}`);
  }
  let favs = [];
  try { favs = (await query('favs')).filter((d) => field(d, 'created') && dayOf(field(d, 'created')) === o.date); } catch (e) { /* no favourites yet */ }
  for (const f of favs) { console.log(`favourite ${f.name.split('/').pop()}  ${field(f, 'kind')} ${field(f, 'title') || ''}`); doomed.push('favs/' + f.name.split('/').pop()); }

  if (!doomed.length) { console.log(`nothing of ${name}'s from ${o.date}`); return; }
  console.log('\n' + doomed.length + ' documents:\n  ' + doomed.join('\n  '));
  if (!o.yes) { console.log('\n(nothing deleted: run again with --yes to delete these)'); return; }
  for (let i = 0; i < doomed.length; i += 400) {
    const res = await fetch(`${base}:commit`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: doomed.slice(i, i + 400).map((p) => ({ delete: `${db}/documents/${p}` })) }),
    });
    if (!res.ok) throw new Error('delete failed: ' + res.status + ' ' + (await res.text()));
  }
  console.log('\ndeleted ' + doomed.length + ' documents');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
