import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

const policy = JSON.parse(readFileSync(new URL('./policy.json', import.meta.url)));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fields(value, names) {
  assert(value && Object.getPrototypeOf(value) === Object.prototype);
  assert.deepEqual(Object.keys(value).sort(), names.split(' ').sort());
}
function string(value) {
  assert(typeof value === 'string' && value.trim() && value.length <= 100000);
}
function publicUrl(value) {
  const url = new URL(value);
  assert(url.protocol === 'https:' && !url.username && !url.password);
}

export function coordinator(file, adapters) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS cycles (id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY)');
  const get = id => JSON.parse(db.prepare('SELECT state FROM cycles WHERE id=?').get(id).state);
  const save = s => db.prepare('UPDATE cycles SET state=? WHERE id=?').run(JSON.stringify(s), s.id);
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function review(s, notes) {
    for (let round = 1; round <= policy.maxRounds; round++) {
      const input = structuredClone({ sources: s.sources, search: s.search, prior: s.article, notes });
      const article = s.article ? adapters.edit(input) : adapters.write(input);
      fields(article, 'title slug summary body byline');
      Object.values(article).forEach(string);
      assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug));
      s.article = structuredClone(article);
      s.revision = digest([s.id, s.history.length, s.article, s.sources, s.search, policy]);
      const report = adapters.review(structuredClone({ article, revision: s.revision, sources: s.sources, search: s.search, policy }));
      fields(report, 'revision checks');
      assert.equal(report.revision, s.revision);
      fields(report.checks, Object.keys(policy.checks).join(' '));
      for (const item of Object.values(report.checks)) {
        fields(item, 'decision source reason');
        assert(policy.decisions.includes(item.decision));
        assert(s.sources.some(source => source.id === item.source));
        string(item.reason);
      }
      const findings = Object.values(report.checks);
      const decision = policy.decisions.find(d => findings.some(f => f.decision === d));
      s.history.push({ round, revision: s.revision, policy: policy.version, decision, checks: structuredClone(report.checks) });
      if (decision === 'pass') { s.status = 'ready'; return; }
      notes = findings.filter(f => f.decision !== 'pass').map(f => f.reason).join('\n');
      if (decision !== 'revise' || round === policy.maxRounds) {
        s.status = decision === 'revise' ? 'needs_information' : decision;
        s.questions = notes;
        return;
      }
    }
  }
  // Reserve each external effect before invoking its adapter. An uncertain result
  // stays reserved for reconciliation, including after process restart.
  function reserve(id, expected, pending) {
    return atomic(() => {
      const s = get(id);
      assert.equal(s.status, expected);
      s.status = pending;
      save(s);
      return s;
    });
  }
  return {
    get, close: () => db.close(),
    start(id) {
      string(id);
      const sources = adapters.research();
      assert(Array.isArray(sources) && sources.length && sources.length <= 100);
      for (const source of sources) {
        fields(source, 'id url evidence'); string(source.id); publicUrl(source.url); string(source.evidence);
      }
      assert.equal(new Set(sources.map(source => source.id)).size, sources.length);
      const search = adapters.analyze();
      fields(search, 'query impressions period');
      string(search.query); string(search.period); assert(Number.isSafeInteger(search.impressions) && search.impressions >= 0);
      const s = { id, sources, search, history: [], article: null };
      review(s);
      db.prepare('INSERT INTO cycles VALUES (?,?)').run(id, JSON.stringify(s));
      return get(id);
    },
    send(id) {
      const s = reserve(id, 'ready', 'delivery_pending');
      const staged = adapters.stageDraft(structuredClone({ id, article: s.article, revision: s.revision }));
      fields(staged, 'draftId cmsRevision article');
      assert.equal(staged.draftId, 'drafts.' + id); string(staged.cmsRevision);
      assert.deepEqual(staged.article, s.article);
      s.cmsRevision = staged.cmsRevision;
      const receipt = adapters.sendCopy(structuredClone({ article: s.article, revision: s.revision, owner: adapters.owner }));
      fields(receipt, 'thread message'); Object.values(receipt).forEach(string);
      s.delivery = { ...receipt, owner: adapters.owner, sent: adapters.now(), expires: adapters.now() + 86400000 };
      s.status = 'awaiting_owner'; save(s);
    },
    reply(id, raw) {
      // Only a trusted transport adapter can derive this envelope.
      const r = adapters.verifyReply(raw);
      fields(r, 'owner thread parent message revision forwarded body received');
      return atomic(() => {
        const s = get(id);
        assert.equal(s.status, 'awaiting_owner');
        const d = s.delivery;
        assert(r.owner === d.owner && r.owner === adapters.owner && r.forwarded === false);
        assert(r.thread === d.thread && r.parent === d.message && r.revision === s.revision);
        string(r.message); string(r.body);
        const now = adapters.now();
        assert(Number.isSafeInteger(r.received) && r.received >= d.sent && r.received <= now && now < d.expires);
        db.prepare('INSERT INTO replies VALUES (?)').run(r.message);
        if (r.body === 'Publish') {
          s.status = 'approved'; s.approval = { ...d, reply: r.message, revision: s.revision };
        } else {
          assert(/^Edit: [\s\S]+$/.test(r.body)); string(r.body.slice(6));
          delete s.delivery;
          review(s, r.body.slice(6));
        }
        save(s); return s.status;
      });
    },
    publish(id) {
      const s = reserve(id, 'approved', 'release_pending');
      assert.equal(s.approval.revision, s.revision);
      const expected = { id, cmsRevision: s.cmsRevision, revision: s.revision, article: s.article };
      const released = adapters.releaseExact(structuredClone(expected));
      assert.deepEqual(released, expected);
      const canonical = new URL('/posts/' + s.article.slug, adapters.site).href;
      assert.deepEqual(adapters.readLive(canonical), { canonical, status: 200, revision: s.revision, article: s.article });
      s.status = 'published'; save(s);
    }
  };
}
