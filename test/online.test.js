const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../src/online.js');

// A tiny stand-in for the Firestore REST operations used by the game.
function fakeFirestore() {
  const store = {}; // collection -> [{ name, fields }]
  const calls = [];
  const failures = { beforeCommit: false, afterCommit: false };
  async function fetch(url, opts) {
    calls.push({ url, method: opts.method });
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (opts.method === 'POST' && path.endsWith(':runAggregationQuery')) {
      const q = JSON.parse(opts.body).structuredAggregationQuery.structuredQuery;
      const since = q.where.fieldFilter.value.timestampValue;
      const n = (store[q.from[0].collectionId] || []).filter((d) => d.fields.seen.timestampValue >= since).length;
      return json([{ result: { aggregateFields: { n: { integerValue: String(n) } } } }]);
    }
    if (opts.method === 'PATCH') {
      const parts = path.split('/'), id = parts.pop(), coll = parts.pop();
      const name = `projects/demo/databases/(default)/documents/${coll}/${id}`;
      const docs = (store[coll] = store[coll] || []);
      const doc = { name, fields: JSON.parse(opts.body).fields };
      const i = docs.findIndex((d) => d.name === name);
      if (i >= 0) docs[i] = doc; else docs.push(doc);
      return json(doc);
    }
    if (opts.method === 'POST' && path.endsWith(':runQuery')) {
      const q = JSON.parse(opts.body).structuredQuery;
      const fv = (d, f) => { const v = d.fields[f]; return !v ? undefined : 'integerValue' in v ? Number(v.integerValue) : 'timestampValue' in v ? v.timestampValue : v.stringValue; };
      let docs = (store[q.from[0].collectionId] || []).slice();
      if (q.where) {
        const w = q.where.fieldFilter, f = w.field.fieldPath, want = w.value.stringValue !== undefined ? w.value.stringValue : w.value.timestampValue;
        docs = docs.filter((d) => (w.op === 'EQUAL' ? fv(d, f) === want : w.op === 'LESS_THAN' ? fv(d, f) < want : fv(d, f) >= want));
      }
      if (q.orderBy) {
        const by = q.orderBy[0].field.fieldPath;
        const val = (d) => (by === 'created' || by === 'seen' ? Date.parse(fv(d, by)) : Number(fv(d, by)));
        docs.sort((a, b) => val(b) - val(a));
      }
      docs = docs.slice(0, q.limit);
      const keep = q.select ? q.select.fields.map((f) => f.fieldPath) : null;
      return json(docs.map((d) => ({ document: { name: d.name, fields: Object.fromEntries(Object.entries(d.fields).filter(([k]) => !keep || keep.includes(k))) } })));
    }
    if (opts.method === 'POST' && path.endsWith(':commit')) {
      if (failures.beforeCommit) throw new Error('commit request lost');
      const { writes } = JSON.parse(opts.body);
      const pending = writes.map(({ update, currentDocument }) => {
        assert.deepStrictEqual(currentDocument, { exists: false });
        return { coll: update.name.split('/').at(-2), doc: update };
      });
      if (pending.some(({ coll, doc }) => store[coll]?.some((existing) => existing.name === doc.name))) {
        return { ok: false, status: 409 };
      }
      for (const { coll, doc } of pending) (store[coll] ||= []).push(doc);
      if (failures.afterCommit) throw new Error('commit response lost');
      return json({ writeResults: writes.map(() => ({})) });
    }
    const name = path.replace(/^\/v1\//, '');
    for (const docs of Object.values(store)) for (const d of docs) if (d.name === name) return json(d);
    return { ok: false, status: 404, json: async () => ({}) };
  }
  return { fetch, store, calls, failures };
}

test('turned off without a project: nothing is sent', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: '', apiKey: '' }, fake.fetch);
  assert.strictEqual(o.on, false);
  assert.strictEqual(await o.submit({ id: '123456789012', name: 'SAM', score: 1, level: 1, code: 'K7QF-2M9X', speeds: [4], replay: 'AA' }), false);
  assert.strictEqual(await o.top('all'), null);
  assert.strictEqual(fake.calls.length, 0);
});

test('runs are stored under their replay codes; tables list scores that point to them', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  await o.submit({ id: '482109375512', name: 'SAM', score: 4200, level: 3, code: 'K7QF-2M9X', speeds: [4], replay: 'AAAA', track: 'TTTT' });
  await o.submit({ id: '000000000042', name: 'BOB', score: 9000, level: 5, code: 'DAILY-2026-12-10', speeds: [2, 6], replay: 'BBBB', track: '' });
  assert.strictEqual(fake.store.runs.length, 2);
  assert.strictEqual(fake.store.scores.length, 2);
  assert.strictEqual(fake.store['daily-2026-12-10'].length, 1); // daily runs also go on that day's table
  assert.ok(!('replay' in fake.store.scores[0].fields));       // tables stay small
  const all = await o.top('all');
  assert.deepStrictEqual(all.map((r) => [r.name, r.score, r.level, r.run]), [['BOB', 9000, 5, '000000000042'], ['SAM', 4200, 3, '482109375512']]);
  assert.deepStrictEqual(all[0].speeds, [2, 6]);
  const day = await o.top('daily', '2026-12-10');
  assert.strictEqual(day.length, 1);
  const run = await o.fetchRun('482109375512');
  assert.deepStrictEqual([run.name, run.score, run.code, run.replay, run.track], ['SAM', 4200, 'K7QF-2M9X', 'AAAA', 'TTTT']);
  assert.strictEqual(await o.fetchRun('not-a-code'), null);
  assert.strictEqual(await o.submit({ id: 'bad', name: 'X', score: 1, level: 1, code: 'K7QF-2M9X', speeds: [4], replay: 'A' }), false);
  assert.ok(fake.calls.every((c) => c.url.includes('key=k')));
});

test('a failed daily submission can be retried without leaving partial or duplicate rows', async () => {
  const fake = fakeFirestore();
  const online = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  const run = { id: '111111111111', name: 'SAM', score: 100, level: 1, code: 'DAILY-2026-12-10', speeds: [4], replay: 'AAAA' };
  fake.failures.beforeCommit = true;
  await assert.rejects(online.submit(run), /commit request lost/);
  assert.deepStrictEqual(fake.store, {});

  fake.failures.beforeCommit = false;
  fake.failures.afterCommit = true;
  assert.strictEqual(await online.submit(run), true);
  assert.strictEqual(await online.submit(run), true);
  for (const collection of ['runs', 'scores', 'daily-2026-12-10']) {
    assert.deepStrictEqual(fake.store[collection].map((doc) => doc.name.split('/').pop()), [run.id]);
  }
  await assert.rejects(online.submit({ ...run, score: 200 }), /409/);
});

test('a strange id is never fetched', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  assert.strictEqual(await o.fetchRun('https://evil.example/x'), null);
  assert.strictEqual(await o.fetchRun('../scores'), null);
  assert.strictEqual(fake.calls.length, 0);
});

test('players online: each browser keeps one presence entry, and they are counted, not listed', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  assert.strictEqual(await o.ping('not-an-id'), false);
  await o.ping('0123456789abcdef0123');
  await o.ping('0123456789abcdef0123'); // the same browser again: still one entry
  await o.ping('fedcba9876543210fedc');
  assert.strictEqual(fake.store.presence.length, 2);
  fake.store.presence.push({ name: 'old', fields: { seen: { timestampValue: '2000-01-01T00:00:00.000Z' } } }); // long gone
  assert.strictEqual(await o.countPlayers(), 2);
  assert.ok(fake.calls.some((c) => c.url.includes(':runAggregationQuery')));
  assert.ok(!fake.calls.some((c) => c.url.includes(':runQuery') && !c.url.includes('Aggregation')));
});

test('the latest runs: newest first, with their replay codes, without their recordings', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  await o.submit({ id: '111111111111', name: 'SAM', score: 100, level: 1, code: 'K7QF-2M9X', speeds: [4], replay: 'AAAA', track: '' });
  await o.submit({ id: '222222222222', name: 'BOB', score: 900, level: 2, code: 'K7QF-2M9X', speeds: [3], replay: 'BBBB', track: '' });
  fake.store.runs[0].fields.created = { timestampValue: '2026-01-01T00:00:00.000Z' };
  fake.store.runs[1].fields.created = { timestampValue: '2026-01-02T00:00:00.000Z' };
  const rows = await o.recentRuns(5);
  assert.deepStrictEqual(rows.map((r) => [r.id, r.name]), [['222222222222', 'BOB'], ['111111111111', 'SAM']]);
  assert.ok(rows.every((r) => !('replay' in r) && r.when > 0));
});

test('who is on: presence carries initials when known, and the names can be listed', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  await o.ping('0123456789abcdef0123', 'WAV');
  await o.ping('fedcba9876543210fedc', '');      // no initials yet
  await o.ping('aaaaaaaaaaaaaaaaaaaa', 'bad!name'); // not initials: sent without a name
  assert.deepStrictEqual(await o.onlineNames(8), ['WAV']);
  assert.strictEqual(await o.countPlayers(), 3);
});

test("the best score on one run code, and a run's target travels with it", async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  await o.submit({ id: '111111111111', name: 'SAM', score: 4000, level: 3, code: 'K7QF-2M9X', speeds: [4], replay: 'A', track: '' });
  await o.submit({ id: '222222222222', name: 'BOB', score: 7000, level: 4, code: 'K7QF-2M9X', speeds: [4], replay: 'B', track: '', target: 4000 });
  await o.submit({ id: '333333333333', name: 'ZED', score: 9999, level: 5, code: 'ZZZZ-ZZZZ', speeds: [4], replay: 'C', track: '' });
  assert.deepStrictEqual(await o.bestForCode('K7QF-2M9X'), { name: 'BOB', score: 7000 });
  assert.strictEqual(await o.bestForCode('NOT A CODE'), null);
  assert.strictEqual((await o.fetchRun('222222222222')).target, 4000);
  assert.strictEqual((await o.fetchRun('111111111111')).target, 0);
});

test('endless (lava) runs go on their own tables, all-time and daily, and say so', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  await o.submit({ id: '444444444444', name: 'WAV', score: 1500, level: 16, code: 'DAILY-2026-12-11', speeds: [4], replay: 'A', track: '', mode: 'lava' });
  await o.submit({ id: '555555555555', name: 'BOB', score: 900, level: 3, code: 'K7QF-2M9X', speeds: [4], replay: 'B', track: '' });
  assert.strictEqual(fake.store.endless.length, 1);
  assert.strictEqual(fake.store['endless-2026-12-11'].length, 1);
  assert.strictEqual(fake.store.scores.length, 1);                // only the normal run
  assert.ok(!fake.store['daily-2026-12-11']);
  assert.deepStrictEqual((await o.top('endless')).map((r) => r.name), ['WAV']);
  assert.deepStrictEqual((await o.top('endless-daily', '2026-12-11')).map((r) => r.name), ['WAV']);
  assert.strictEqual((await o.fetchRun('444444444444')).mode, 'lava');
  assert.strictEqual((await o.fetchRun('555555555555')).mode, '');
  assert.deepStrictEqual(await o.bestForCode('DAILY-2026-12-11', 'lava'), { name: 'WAV', score: 1500 });
});

test('rules 15: a run keeps its favourites weights; MINE lists one player\'s best', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  const weights = { style: { bridge: 4 }, threat: { pit: 2.5 } };
  await o.submit({ id: '111111111111', name: 'WAV', score: 900, level: 4, code: 'K7QF-2M9X', speeds: [4], replay: 'AA', rules: 15, weights });
  await o.submit({ id: '222222222222', name: 'WAV', score: 5000, level: 9, code: 'K7QF-2M9X', speeds: [4], replay: 'AA', rules: 15 });
  await o.submit({ id: '333333333333', name: 'BOB', score: 7000, level: 9, code: 'K7QF-2M9X', speeds: [4], replay: 'AA', rules: 15 });
  assert.deepStrictEqual((await o.fetchRun('111111111111')).weights, weights);
  assert.strictEqual((await o.fetchRun('222222222222')).weights, null);
  assert.deepStrictEqual((await o.mine('WAV')).map((r) => r.score), [5000, 900]);
});

test('rules 15: favourites are kept by initials and weight later days', async () => {
  const fake = fakeFirestore();
  const o = create({ projectId: 'demo', apiKey: 'k' }, fake.fetch);
  assert.ok(await o.addFav({ name: 'WAV', kind: 'level', code: 'DAILY-2026-12-12', level: 16, rules: 15, run: '111111111111', style: 'roomy', threats: ['hands'], title: 'BUMPY RIDE', score: 1234 }));
  assert.ok(await o.addFav({ name: 'WAV', kind: 'run', code: 'DAILY-2026-12-12', level: 40, rules: 15, run: '', title: 'WHOLE RUN' }));
  assert.ok(await o.addFav({ name: 'BOB', kind: 'level', code: 'K7QF-2M9X', level: 3, rules: 15, style: 'roomy', threats: ['pit', 'hands'] }));
  assert.strictEqual(await o.addFav({ name: '???', kind: 'level', code: 'K7QF-2M9X', level: 3, rules: 15 }), false);
  const mine = await o.favs('WAV');
  assert.deepStrictEqual(mine.map((f) => f.kind).sort(), ['level', 'run']);
  const level = mine.find((f) => f.kind === 'level');
  assert.deepStrictEqual([level.title, level.level, level.run, level.threats], ['BUMPY RIDE', 16, '111111111111', ['hands']]);
  // tomorrow's runs see today's favourites (only levels count); today's don't
  const w = await o.favWeights(new Date(Date.now() + 60000));
  assert.deepStrictEqual(w, { style: { roomy: 4 }, threat: { hands: 4, pit: 2.5 } });
  assert.strictEqual(await o.favWeights(new Date(Date.now() - 60000)), null);
});
