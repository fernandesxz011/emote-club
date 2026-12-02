import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createWorker} from '../server.js';

const origin = 'https://emote.test';
const createdAt = '2026-01-01T00:00:00.000Z';
const seed = [{id: '4849499887', name: 'Happy', category: 'Feliz'}, {id: '4849499888', name: 'Sad', category: 'Triste'}];
const token = id => createHash('sha256').update(`people-test:${id}`).digest('base64url');
const request = (path, {id = 'acct_ana', anonymous = false, body, headers = {}} = {}) => new Request(origin + path, {
  method: body ? 'POST' : 'GET',
  headers: {...(!anonymous ? {authorization: `Bearer ${token(id)}`} : {}), ...(body ? {'content-type': 'application/json', origin} : {}), ...headers},
  ...(body ? {body: JSON.stringify(body)} : {}),
});

function fixture({legacy = false} = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of ['0000_catalog.sql', '0001_personal_library.sql', '0002_password_auth.sql']) sqlite.exec(readFileSync(new URL('../drizzle/' + file, import.meta.url), 'utf8'));
  if (legacy) sqlite.prepare('INSERT INTO emotes (id, item_json, created_at) VALUES (?, ?, ?)').run('1234567890', JSON.stringify({id: '1234567890', name: 'Earlier upload', addedBy: 'Mesmo nome'}), createdAt);
  sqlite.exec(readFileSync(new URL('../drizzle/0003_emote_authorship.sql', import.meta.url), 'utf8'));
  function account(username, displayName = username) {
    const id = 'acct_' + username;
    sqlite.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?)').run(id, username, 'private-password-hash', createdAt);
    sqlite.prepare('INSERT INTO profiles VALUES (?, ?, ?, ?)').run(id, displayName, createdAt, createdAt);
    sqlite.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(createHash('sha256').update(token(id)).digest('hex'), id, createdAt, '2099-01-01T00:00:00.000Z');
    return id;
  }
  account('ana', 'Mesmo nome');
  account('bruno', 'Mesmo nome');
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() { return statement.get(...values) || null; },
        async all() { return {results: statement.all(...values)}; },
        async run() { statement.run(...values); return {success: true}; },
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { const results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return {db, sqlite, account, worker: createWorker({seed, fetcher: async url => url.includes('thumbnails.roblox.com') ? Response.json({data: []}) : Response.json({name: 'Official emote', assetType: 61, creatorName: 'Roblox'})})};
}

async function get(f, path, options) {
  const response = await f.worker.fetch(request(path, options), {DB: f.db});
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}

function upload(f, id, owner = 'acct_ana', date = createdAt) {
  const item = {id, name: 'Uploaded emote ' + id, category: 'Feliz', addedBy: 'Mesmo nome', createdAt: date};
  f.sqlite.prepare('INSERT INTO emotes (id, item_json, created_at, created_by) VALUES (?, ?, ?, ?)').run(id, JSON.stringify(item), date, owner);
  return item;
}

test('member directory and collections require a live session before reading or validating profiles', async () => {
  const f = fixture();
  for (const path of ['/api/people', '/api/people/ana', '/api/people/nope', '/api/people/ana?tab=invalid']) {
    for (const options of [{anonymous: true}, {id: 'missing'}, {anonymous: true, headers: {'oai-authenticated-user-id': 'acct_ana'}}]) {
      const response = await f.worker.fetch(request(path, options), {DB: f.db});
      assert.equal(response.status, 401);
      assert.deepEqual(Object.keys(await response.json()), ['error']);
    }
  }
  f.sqlite.prepare('UPDATE sessions SET expires_at = ?').run('2000-01-01T00:00:00.000Z');
  assert.equal((await f.worker.fetch(request('/api/people'), {DB: f.db})).status, 401);
});

test('directory exposes only public profile fields and counts valid collections', async () => {
  const f = fixture({legacy: true});
  upload(f, '1234567891');
  f.sqlite.prepare('INSERT INTO saved_emotes VALUES (?, ?, ?)').run('acct_ana', seed[0].id, createdAt);
  f.sqlite.prepare('INSERT INTO saved_emotes VALUES (?, ?, ?)').run('acct_ana', '9999999999', createdAt);
  const data = await get(f, '/api/people');
  assert.deepEqual(data.people, [
    {username: 'ana', displayName: 'Mesmo nome', createdAt, uploadedCount: 1, savedCount: 1},
    {username: 'bruno', displayName: 'Mesmo nome', createdAt, uploadedCount: 0, savedCount: 0},
  ]);
  assert.equal(data.unattributedUploadCount, 1);
  assert.equal(data.nextCursor, null);
  assert.equal(data.storage, 'shared');
  assert.doesNotMatch(JSON.stringify(data), /private-password-hash|acct_ana|token_hash|password_hash/);
});

test('directory search escapes LIKE wildcards and pagination preserves username order', async () => {
  const f = fixture();
  f.account('alice_sky', '100% criativa');
  f.account('carlos', 'Alice Sky');
  const first = await get(f, '/api/people?limit=2');
  assert.deepEqual(first.people.map(person => person.username), ['alice_sky', 'ana']);
  assert.equal(first.nextCursor, 'ana');
  const second = await get(f, '/api/people?limit=2&cursor=ana');
  assert.deepEqual(second.people.map(person => person.username), ['bruno', 'carlos']);
  assert.equal(second.nextCursor, null);
  assert.deepEqual((await get(f, '/api/people?q=%25')).people.map(person => person.username), ['alice_sky']);
  assert.deepEqual((await get(f, '/api/people?q=_')).people.map(person => person.username), ['alice_sky']);
  assert.deepEqual((await get(f, '/api/people?q=ALICE')).people.map(person => person.username), ['alice_sky', 'carlos']);
  assert.deepEqual((await get(f, '/api/people?q=%27%20OR%201%3D1--')).people, []);
});

test('profile collection pages use confirmed ownership and never assign legacy names', async () => {
  const f = fixture({legacy: true});
  upload(f, '1234567891');
  upload(f, '1234567892');
  upload(f, '1234567893', 'acct_bruno');
  const first = await get(f, '/api/people/ana?limit=1');
  assert.equal(first.person.uploadedCount, 2);
  assert.equal(first.total, 2);
  assert.equal(first.tab, 'uploaded');
  assert.equal(first.items[0].id, '1234567891');
  assert.equal(first.hasMore, true);
  assert.equal(first.nextOffset, 1);
  const second = await get(f, '/api/people/ana?limit=1&offset=1');
  assert.equal(second.items[0].id, '1234567892');
  assert.equal(second.hasMore, false);
  assert.equal(second.nextOffset, null);
  assert.deepEqual((await get(f, '/api/people/ana?offset=100')).items, []);
  assert.equal((await get(f, '/api/people/bruno')).total, 1);
  f.sqlite.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run('Novo nome', 'acct_ana');
  const renamed = await get(f, '/api/people/ana');
  assert.equal(renamed.person.displayName, 'Novo nome');
  assert.equal(renamed.items.length, 2);
  assert.equal(f.sqlite.prepare('SELECT created_by FROM emotes WHERE id = ?').get('1234567890').created_by, null);
  assert.equal((await get(f, '/api/people')).unattributedUploadCount, 1);
});

test('members can view another collection with curated and shared emotes without stale IDs', async () => {
  const f = fixture();
  upload(f, '1234567891', 'acct_bruno');
  for (const [id, date] of [[seed[0].id, '2026-03-01'], ['1234567891', '2026-02-01'], ['9999999999', '2026-04-01']]) {
    f.sqlite.prepare('INSERT INTO saved_emotes VALUES (?, ?, ?)').run('acct_bruno', id, date);
  }
  const first = await get(f, '/api/people/bruno?tab=saved&limit=1');
  assert.equal(first.person.savedCount, 2);
  assert.equal(first.total, 2);
  assert.equal(first.items[0].id, seed[0].id);
  assert.equal(first.items[0].savedAt, '2026-03-01');
  assert.equal(first.nextOffset, 1);
  const second = await get(f, '/api/people/bruno?tab=saved&limit=1&offset=1');
  assert.equal(second.items[0].id, '1234567891');
  assert.equal(second.hasMore, false);
  assert.equal(second.nextOffset, null);
  assert.doesNotMatch(JSON.stringify(first), /acct_bruno|private-password-hash|token_hash/);
});

test('new uploads preserve immutable account ownership despite client spoofing and later renames', async () => {
  const f = fixture();
  const response = await f.worker.fetch(request('/api/emotes', {body: {
    id: '1234567899', name: 'Client name', category: 'Feliz', description: 'Expressão para comemorar.', tags: ['feliz'],
    created_by: 'acct_bruno', addedByUsername: 'bruno', addedBy: 'Outro nome',
  }}), {DB: f.db});
  assert.equal(response.status, 201);
  const {item} = await response.json();
  assert.equal(item.addedBy, 'Mesmo nome');
  assert.equal(item.addedByUsername, 'ana');
  assert.equal(f.sqlite.prepare('SELECT created_by FROM emotes WHERE id = ?').get(item.id).created_by, 'acct_ana');
  const publicCatalog = await get(f, '/api/emotes', {anonymous: true});
  const listedItem = publicCatalog.items.find(record => record.id === item.id);
  assert.equal(listedItem.addedBy, 'Mesmo nome');
  assert.equal(Object.hasOwn(listedItem, 'addedByUsername'), false);
  assert.doesNotMatch(JSON.stringify(publicCatalog), /acct_ana|addedByUsername|private-password-hash/);
  f.sqlite.prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?').run('Nome atualizado', 'acct_ana');
  const privateProfile = await get(f, '/api/people/ana');
  assert.equal(privateProfile.items[0].id, item.id);
  assert.equal(privateProfile.items[0].addedByUsername, 'ana');
  assert.equal((await get(f, '/api/people/bruno')).items.length, 0);
});

test('public catalog fallback also omits account usernames from seed records', async () => {
  const worker = createWorker({seed: [{...seed[0], addedByUsername: 'ana'}]});
  for (const env of [{}, {DB: {prepare() { throw new Error('offline'); }}}]) {
    const response = await worker.fetch(request('/api/emotes', {anonymous: true}), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.items[0].id, seed[0].id);
    assert.equal(Object.hasOwn(data.items[0], 'addedByUsername'), false);
  }
});

test('viewing another profile never allows editing its collections or identity', async () => {
  const f = fixture();
  f.sqlite.prepare('INSERT INTO saved_emotes VALUES (?, ?, ?)').run('acct_bruno', seed[0].id, createdAt);
  for (const path of ['/api/people', '/api/people/bruno']) {
    assert.equal((await f.worker.fetch(request(path, {body: {displayName: 'Alterado', saved: false}}), {DB: f.db})).status, 405);
  }
  await f.worker.fetch(request('/api/saved', {body: {id: seed[0].id, saved: false, userId: 'acct_bruno', username: 'bruno'}}), {DB: f.db});
  await f.worker.fetch(request('/api/profile', {body: {displayName: 'Minha alteração', userId: 'acct_bruno', username: 'bruno'}}), {DB: f.db});
  const bruno = await get(f, '/api/people/bruno?tab=saved');
  assert.equal(bruno.person.displayName, 'Mesmo nome');
  assert.equal(bruno.items.length, 1);
  assert.equal((await get(f, '/api/people/ana')).person.displayName, 'Minha alteração');
});

test('invalid search, paging and profile paths fail without unbounded queries', async () => {
  const f = fixture();
  for (const path of ['/api/people?limit=0', '/api/people?limit=51', '/api/people?limit=-1', '/api/people?limit=2.5', '/api/people?cursor=%27', '/api/people?q=' + 'x'.repeat(51), '/api/people/ana?offset=-1', '/api/people/ana?offset=1000001', '/api/people/ana?tab=private']) {
    assert.equal((await f.worker.fetch(request(path), {DB: f.db})).status, 400, path);
  }
  for (const path of ['/api/people/unknown', '/api/people/ana/extra', '/api/people/%2e%2e', '/api/people/ANA']) {
    assert.equal((await f.worker.fetch(request(path), {DB: f.db})).status, 404, path);
  }
});

test('member routes fail closed if account storage or the ownership migration is unavailable', async () => {
  const f = fixture();
  for (const path of ['/api/people', '/api/people/ana?tab=saved']) {
    for (const env of [{}, {DB: {prepare() { throw new Error('database offline'); }}}, {DB: {prepare(sql) { if (sql.includes('FROM sessions')) return f.db.prepare(sql); throw new Error('migration missing'); }}}]) {
      const response = await f.worker.fetch(request(path), env);
      assert.equal(response.status, 503);
      const data = await response.json();
      assert.deepEqual(Object.keys(data), ['error']);
      assert.doesNotMatch(data.error, /database offline|migration missing|SELECT|created_by/);
    }
  }
});
