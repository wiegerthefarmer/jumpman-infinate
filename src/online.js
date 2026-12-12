// World leaderboard and replay store on Google Firebase (Cloud Firestore), through
// its REST API. Each finished run is stored once under its replay code, a
// 12-digit number like a friend code ("runs/482109375512"), with its recording
// and the robot's path (for ghosts). Its score goes on the all-time table
// ("scores") and, for daily runs, that day's table ("daily-YYYY-MM-DD"), each
// row naming the replay code. Tables are small; a run is fetched only when
// someone wants to watch or race it.
// Turned off until src/online-config.js names a Firebase project (see docs/ONLINE.md).
(function (root) {
  'use strict';

  const TIMEOUT_MS = 8000;
  const PRESENT_MS = 150000; // seen in the last two and a half minutes: playing now

  // Favourites weights from favourite documents' fields ({kind, style, threats}).
  function weightsFrom(list) {
    const style = {}, threat = {};
    for (const f of list) {
      if (f.kind !== 'level') continue;
      if (f.style) style[f.style] = (style[f.style] || 0) + 1;
      for (const t of String(f.threats || '').split(',').filter(Boolean)) threat[t] = (threat[t] || 0) + 1;
    }
    const scale = (counts) => {
      const top = Math.max(0, ...Object.values(counts));
      const out = {};
      for (const [k, n] of Object.entries(counts)) out[k] = Math.round((1 + (3 * n) / top) * 100) / 100;
      return out;
    };
    return Object.keys(style).length || Object.keys(threat).length ? { style: scale(style), threat: scale(threat) } : null;
  }
  function parseWeights(raw) {
    if (typeof raw !== 'string' || !raw) return null;
    try {
      const w = JSON.parse(raw), out = { style: {}, threat: {} };
      for (const part of ['style', 'threat']) {
        for (const [k, v] of Object.entries((w && w[part]) || {})) if (/^[a-z]{1,16}$/.test(k) && Number.isFinite(v)) out[part][k] = Math.max(1, Math.min(4, v));
      }
      return out;
    } catch (e) { return null; }
  }

  function create(config, fetchImpl) {
    const cfg = config || {};
    const doFetch = fetchImpl || (root.fetch && root.fetch.bind(root));
    const on = !!(cfg.projectId && cfg.apiKey && doFetch);
    const database = on ? `projects/${encodeURIComponent(cfg.projectId)}/databases/(default)` : '';
    const base = on ? `https://firestore.googleapis.com/v1/${database}/documents` : '';
    const key = on ? `key=${encodeURIComponent(cfg.apiKey)}` : '';

    async function call(url, options) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
      try {
        const res = await doFetch(url, { ...options, signal: ctrl ? ctrl.signal : undefined });
        if (!res.ok) throw new Error('leaderboard answered ' + res.status);
        return await res.json();
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // The tables: all-time and daily, for normal runs and for endless (lava) runs.
    const collectionFor = (board, date) => ({ daily: 'daily-' + date, endless: 'endless', 'endless-daily': 'endless-' + date }[board] || 'scores');

    // Firestore's typed values, both ways.
    const str = (v) => ({ stringValue: String(v) });
    const int = (v) => ({ integerValue: String(Math.round(v)) });
    function plain(fields) {
      const out = {};
      for (const [k, v] of Object.entries(fields || {})) {
        if ('stringValue' in v) out[k] = v.stringValue;
        else if ('integerValue' in v) out[k] = Number(v.integerValue);
        else if ('timestampValue' in v) out[k] = v.timestampValue;
      }
      return out;
    }

    function clean(row) {
      const name = String(row.name || '').toUpperCase().replace(/[^A-Z0-9.! ]/g, '').slice(0, 3);
      const speeds = String(row.speeds || '').split(',').map(Number).filter((n) => n >= 1 && n <= 8);
      return {
        id: row.id, name: name || '???',
        score: Math.max(0, Number(row.score) || 0), level: Math.max(1, Number(row.level) || 1),
        code: String(row.code || ''), speeds: speeds.length ? speeds : [4],
        run: /^[0-9]{12}$/.test(String(row.run || '')) ? String(row.run) : '',
      };
    }

    // Store one run under its replay code, and put its score on the tables.
    // Returns true when stored.
    async function submit(run) {
      if (!on || !/^[0-9]{12}$/.test(run.id || '')) return false;
      const head = {
        name: str(run.name), score: int(run.score), level: int(run.level),
        code: str(run.code), speeds: str(run.speeds.join(',')),
        created: { timestampValue: new Date().toISOString() }, v: int(2),
      };
      const target = Number.isInteger(run.target) && run.target > 0 ? { target: int(run.target) } : {};
      const lava = run.mode === 'lava';
      // the rules the run was played under (runs without it are from rules 1)
      const rules = Number.isInteger(run.rules) && run.rules > 1 ? { rules: int(run.rules) } : {};
      // (rules 15: the favourites weights its levels were made with)
      const weights = run.weights ? { weights: str(JSON.stringify(run.weights)) } : {};
      const row = { ...head, run: str(run.id) };
      const documents = [
        [`runs/${run.id}`, { ...head, replay: str(run.replay), track: str(run.track || ''), ...target, ...rules, ...weights, ...(lava ? { mode: str('lava') } : {}) }],
        [`${lava ? 'endless' : 'scores'}/${run.id}`, row],
      ];
      if (run.code.startsWith('DAILY-')) {
        const board = collectionFor(lava ? 'endless-daily' : 'daily', run.code.slice(6));
        documents.push([`${board}/${run.id}`, row]);
      }
      const writes = documents.map(([path, fields]) => ({
        update: { name: `${database}/documents/${path}`, fields },
        currentDocument: { exists: false },
      }));
      try {
        await call(`${base}:commit?${key}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }),
        });
      } catch (error) {
        // The commit can succeed even if the response is lost. Verify every
        // document so a replay-code collision cannot be mistaken for success.
        const matches = await Promise.all(documents.map(async ([path, fields]) => {
          try {
            const stored = plain((await call(`${base}/${path}?${key}`, { method: 'GET' })).fields);
            const expected = plain(fields);
            delete stored.created;
            delete expected.created;
            return Object.keys(stored).length === Object.keys(expected).length
              && Object.entries(expected).every(([field, value]) => stored[field] === value);
          } catch (e) {
            return false;
          }
        }));
        if (!matches.every(Boolean)) throw error;
      }
      return true;
    }

    // A whole run by its replay code: who, what score, the run code and speeds,
    // its recording, and the robot's path (empty for runs with several players).
    async function fetchRun(id) {
      if (!on || !/^[0-9]{12}$/.test(id)) return null;
      const doc = await call(`${base}/runs/${id}?${key}`, { method: 'GET' });
      const f = plain(doc.fields);
      if (typeof f.replay !== 'string') return null;
      return { ...clean({ ...f, run: id }), id, replay: f.replay, track: typeof f.track === 'string' ? f.track : '', target: Number(f.target) || 0, mode: f.mode === 'lava' ? 'lava' : '', rules: Number(f.rules) || 1, weights: parseWeights(f.weights) };
    }

    // One player's best normal runs (MINE), by their initials.
    async function mine(name, limit = 10) {
      if (!on || !/^[A-Z0-9.! ]{1,3}$/.test(name || '')) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: 'scores' }],
          select: { fields: ['name', 'score', 'level', 'code', 'speeds', 'run'].map((fieldPath) => ({ fieldPath })) },
          where: { fieldFilter: { field: { fieldPath: 'name' }, op: 'EQUAL', value: str(name) } },
          limit: 500,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      return (Array.isArray(rows) ? rows : []).filter((r) => r && r.document)
        .map((r) => clean({ id: r.document.name, ...plain(r.document.fields) }))
        .sort((a, b) => b.score - a.score).slice(0, limit);
    }

    // Favourites (rules 15): a level or a whole run, under the player's initials.
    // fav: { name, kind: 'level'|'run', code, level, rules, run, style, threats: [],
    //   weights, title, score }
    async function addFav(fav) {
      if (!on || !/^[A-Z0-9.! ]{1,3}$/.test(fav.name || '')) return false;
      const id = Array.from({ length: 20 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
      const fields = {
        name: str(fav.name), kind: str(fav.kind), code: str(fav.code), level: int(fav.level), rules: int(fav.rules),
        run: str(/^[0-9]{12}$/.test(fav.run || '') ? fav.run : ''),
        style: str(String(fav.style || '').slice(0, 16)), threats: str((fav.threats || []).join(',').slice(0, 80)),
        title: str(String(fav.title || '').slice(0, 20)), score: int(Math.max(0, fav.score || 0)),
        created: { timestampValue: new Date().toISOString() }, v: int(1),
        ...(fav.weights ? { weights: str(JSON.stringify(fav.weights)) } : {}),
      };
      await call(`${base}:commit?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes: [{ update: { name: `${database}/documents/favs/${id}`, fields }, currentDocument: { exists: false } }] }),
      });
      return true;
    }
    function favFromDoc(doc) {
      const f = plain(doc.fields);
      return {
        id: doc.name.slice(-20), name: String(f.name || ''), kind: f.kind === 'run' ? 'run' : 'level',
        code: String(f.code || ''), level: Math.max(1, Number(f.level) || 1), rules: Number(f.rules) || 15,
        run: /^[0-9]{12}$/.test(f.run || '') ? f.run : '', style: String(f.style || ''),
        threats: String(f.threats || '').split(',').filter(Boolean), title: String(f.title || ''),
        score: Number(f.score) || 0, weights: parseWeights(f.weights), when: f.created ? Date.parse(f.created) : 0,
      };
    }
    // A player's favourites, newest first.
    async function favs(name, limit = 30) {
      if (!on || !/^[A-Z0-9.! ]{1,3}$/.test(name || '')) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: 'favs' }],
          where: { fieldFilter: { field: { fieldPath: 'name' }, op: 'EQUAL', value: str(name) } },
          limit: 300,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      return (Array.isArray(rows) ? rows : []).filter((r) => r && r.document).map((r) => favFromDoc(r.document))
        .sort((a, b) => b.when - a.when).slice(0, limit);
    }
    // Everyone's level favourites from before `before` (a Date): what styles and
    // threats people liked, as weights for the level generator (Level.weightOf):
    // from 1 (never picked) to 4 (the most picked). Null when there are none.
    async function favWeights(before) {
      if (!on) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: 'favs' }],
          select: { fields: ['kind', 'style', 'threats'].map((fieldPath) => ({ fieldPath })) },
          where: { fieldFilter: { field: { fieldPath: 'created' }, op: 'LESS_THAN', value: { timestampValue: before.toISOString() } } },
          limit: 2000,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      return weightsFrom((Array.isArray(rows) ? rows : []).filter((r) => r && r.document).map((r) => plain(r.document.fields)));
    }

    // The best runs on a board, without their replays.
    async function top(board, date, limit = 10) {
      if (!on) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: collectionFor(board, date) }],
          select: { fields: ['name', 'score', 'level', 'code', 'speeds', 'run'].map((fieldPath) => ({ fieldPath })) },
          orderBy: [{ field: { fieldPath: 'score' }, direction: 'DESCENDING' }],
          limit,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      return (Array.isArray(rows) ? rows : [])
        .filter((r) => r && r.document)
        .map((r) => clean({ id: r.document.name, ...plain(r.document.fields) }));
    }

    // The latest runs anyone has played, newest first, without their recordings:
    // each with its replay code (its document's name), to watch or challenge.
    async function recentRuns(limit = 12) {
      if (!on) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: 'runs' }],
          select: { fields: ['name', 'score', 'level', 'code', 'speeds', 'created', 'mode'].map((fieldPath) => ({ fieldPath })) },
          orderBy: [{ field: { fieldPath: 'created' }, direction: 'DESCENDING' }],
          limit,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      return (Array.isArray(rows) ? rows : [])
        .filter((r) => r && r.document && /\/runs\/[0-9]{12}$/.test(r.document.name))
        .map((r) => {
          const f = plain(r.document.fields), id = r.document.name.slice(-12);
          return { ...clean({ ...f, run: id }), id, when: f.created ? Date.parse(f.created) : 0, mode: f.mode === 'lava' ? 'lava' : '' };
        });
    }

    // Presence: each browser keeps one small document up to date while its page is
    // open; whoever was seen in the last PRESENT_MS counts as playing now.
    // name: the player's initials, if known, so others can see who's on. (If the
    // database's rules don't allow a name yet, it checks in without one.)
    async function ping(id, name) {
      if (!on || !/^[0-9a-f]{20}$/.test(id || '')) return false;
      const seen = { timestampValue: new Date().toISOString() };
      const send = (fields) => call(`${base}/presence/${id}?${Object.keys(fields).map((f) => 'updateMask.fieldPaths=' + f).join('&')}&${key}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
      });
      const initials = /^[A-Z0-9.! ]{1,3}$/.test(name || '') ? name : '';
      if (initials) { try { await send({ seen, name: str(initials) }); return true; } catch (e) { /* older rules: no name */ } }
      await send({ seen });
      return true;
    }

    // The initials of up to `limit` players on right now (those who have entered some).
    async function onlineNames(limit = 8) {
      if (!on) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: 'presence' }],
          select: { fields: [{ fieldPath: 'name' }] },
          where: { fieldFilter: { field: { fieldPath: 'seen' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: new Date(Date.now() - PRESENT_MS).toISOString() } } },
          orderBy: [{ field: { fieldPath: 'seen' }, direction: 'DESCENDING' }],
          limit,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      return (Array.isArray(rows) ? rows : []).filter((r) => r && r.document)
        .map((r) => String(plain(r.document.fields).name || '').toUpperCase())
        .filter((n) => /^[A-Z0-9.! ]{1,3}$/.test(n));
    }

    // The best score anyone has posted on one run code (and who), or null.
    async function bestForCode(code, mode) {
      if (!on || !/^([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}|DAILY-[0-9]{4}-[0-9]{2}-[0-9]{2})$/.test(code || '')) return null;
      const query = {
        structuredQuery: {
          from: [{ collectionId: mode === 'lava' ? 'endless' : 'scores' }],
          select: { fields: ['name', 'score'].map((fieldPath) => ({ fieldPath })) },
          where: { fieldFilter: { field: { fieldPath: 'code' }, op: 'EQUAL', value: str(code) } },
          limit: 300,
        },
      };
      const rows = await call(`${base}:runQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      let best = null;
      for (const r of Array.isArray(rows) ? rows : []) {
        if (!r || !r.document) continue;
        const f = clean(plain(r.document.fields));
        if (!best || f.score > best.score) best = { name: f.name, score: f.score };
      }
      return best;
    }

    // A count, not a list: Firestore charges one read per thousand entries counted,
    // so this stays cheap however many people are on.
    async function countPlayers() {
      if (!on) return null;
      const query = {
        structuredAggregationQuery: {
          structuredQuery: {
            from: [{ collectionId: 'presence' }],
            where: { fieldFilter: { field: { fieldPath: 'seen' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: new Date(Date.now() - PRESENT_MS).toISOString() } } },
          },
          aggregations: [{ alias: 'n', count: {} }],
        },
      };
      const rows = await call(`${base}:runAggregationQuery?${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      const r = Array.isArray(rows) && rows.find((x) => x && x.result);
      const n = r ? Number(r.result.aggregateFields && r.result.aggregateFields.n && r.result.aggregateFields.n.integerValue) : NaN;
      return Number.isFinite(n) ? n : null;
    }

    return { on, submit, top, fetchRun, recentRuns, ping, countPlayers, onlineNames, bestForCode, mine, addFav, favs, favWeights };
  }

  const api = { create, weightsFrom, parseWeights };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Online = create(root.BOTMAN_ONLINE, null);
})(typeof window !== 'undefined' ? window : globalThis);
