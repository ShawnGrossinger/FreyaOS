#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
//
// cla_test.js — tests the CLA check, .github/cla/cla.js (Entry 36), against
// a pretend GitHub that keeps its pull requests, comments, statuses and
// branches in memory. Run by make test (case cla); prints one line per
// check, and exits 1 if any fails.
//
//   node build/cla_test.js
//
// FakeGitHub answers the calls cla.js makes, as the client actions/github-
// script hands it does (github.rest.*, github.paginate, and lists a page at
// a time), with GitHub's own error numbers: 404 for what isn't there, 409 when a file was changed since
// it was read, 422 when a branch already exists.
'use strict';

const crypto = require('crypto');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const cla = require(path.join(ROOT, '.github/cla/cla.js'));
const { SIGN, CLA, BRANCH, RECORD, MARK } = cla;

const OWNER = { login: 'ShawnGrossinger', id: 1000, type: 'User' };
const user = (login, id) => ({ login, id, type: 'User' });
const bot = (login, id) => ({ login, id, type: 'Bot' });
const BOT = bot('github-actions[bot]', 41898282);

const fail = (status, what) => Object.assign(new Error(`${status}: ${what}`), { status });

class FakeGitHub {
  constructor() {
    this.prs = new Map();      // number -> { user, head, commits: [{ sha, author, message }] }
    this.comments = [];        // { id, issue, user, body, html_url, updated_at }
    this.statuses = [];        // { sha, context, state, description, target_url }
    this.branches = new Map(); // name -> { commit, parents, files: Map(path -> text) }
    this.writes = [];          // every write to a branch: { branch, message, parents }
    this.next = 1;
    this.beforeWrite = null;   // a hook: someone else writes first
    const g = this;
    this.rest = {
      pulls: {
        get: async ({ pull_number }) => {
          const pr = g.pr(pull_number);
          return { data: { number: pull_number, user: pr.user, head: { sha: pr.head }, commits: pr.count ?? pr.commits.length } };
        },
        listCommits: async ({ pull_number, per_page, page }) => ({
          data: pageOf(g.pr(pull_number).commits.map((c) => ({ sha: c.sha, author: c.author, commit: { message: c.message } })), per_page, page),
        }),
      },
      issues: {
        listComments: async ({ issue_number, per_page, page }) => ({
          data: pageOf(g.comments.filter((c) => c.issue === issue_number).map((c) => ({ ...c })), per_page, page),
        }),
        createComment: async ({ issue_number, body }) => ({ data: g.comment(issue_number, BOT, body) }),
        updateComment: async ({ comment_id, body }) => {
          const c = g.comments.find((x) => x.id === comment_id);
          if (!c) throw fail(404, 'no such comment');
          if (c.user.login !== BOT.login) throw fail(403, "not the bot's comment");
          c.body = body;
          return { data: { ...c } };
        },
      },
      repos: {
        getContent: async ({ path: p, ref }) => {
          const b = g.branches.get(ref);
          if (!b || !b.files.has(p)) throw fail(404, `${p} on ${ref}`);
          const text = b.files.get(p);
          return { data: { sha: blob(text), content: Buffer.from(text).toString('base64') } };
        },
        createOrUpdateFileContents: async ({ path: p, branch, message, content, sha }) => {
          if (g.beforeWrite) { const hook = g.beforeWrite; g.beforeWrite = null; await hook(); }
          const b = g.branches.get(branch);
          if (!b) throw fail(404, `branch ${branch}`);
          const had = b.files.has(p) ? blob(b.files.get(p)) : undefined;
          if (had !== sha) throw fail(had && sha ? 409 : 422, `${p} is ${had}, not ${sha}`);
          b.files.set(p, Buffer.from(content, 'base64').toString('utf8'));
          g.writes.push({ branch, message, parents: [b.commit] });
          b.commit = `c${g.next++}`;
          return { data: {} };
        },
        createCommitStatus: async (s) => {
          g.statuses.push({ sha: s.sha, context: s.context, state: s.state, description: s.description, target_url: s.target_url });
          return { data: {} };
        },
      },
      git: {
        getRef: async ({ ref }) => {
          const name = ref.replace(/^heads\//, '');
          if (!g.branches.has(name)) throw fail(404, ref);
          return { data: { object: { sha: g.branches.get(name).commit } } };
        },
        getBlob: async () => { throw fail(404, 'no large blobs here'); },
        createTree: async ({ tree }) => {
          const id = `t${g.next++}`;
          g.trees = g.trees || new Map();
          g.trees.set(id, tree);
          return { data: { sha: id } };
        },
        createCommit: async ({ message, tree, parents }) => {
          const id = `c${g.next++}`;
          g.commits = g.commits || new Map();
          g.commits.set(id, { message, tree, parents });
          return { data: { sha: id } };
        },
        createRef: async ({ ref, sha }) => {
          if (g.beforeWrite) { const hook = g.beforeWrite; g.beforeWrite = null; await hook(); }
          const name = ref.replace(/^refs\/heads\//, '');
          if (g.branches.has(name)) throw fail(422, 'Reference already exists');
          const c = g.commits.get(sha);
          const files = new Map(g.trees.get(c.tree).map((f) => [f.path, f.content]));
          g.branches.set(name, { commit: sha, files });
          g.writes.push({ branch: name, message: c.message, parents: c.parents });
          return { data: {} };
        },
      },
    };
  }

  pr(n) {
    if (!this.prs.has(n)) throw fail(404, `pull request ${n}`);
    return this.prs.get(n);
  }

  comment(issue, who, body) {
    const id = this.next++;
    const c = { id, issue, user: who, body, html_url: `https://github.com/o/r/pull/${issue}#issuecomment-${id}`, updated_at: `2026-11-25T12:00:${String(id % 60).padStart(2, '0')}Z` };
    this.comments.push(c);
    return { ...c };
  }

  // As Octokit's: every page, until one comes back short.
  async paginate(method, params) {
    const all = [];
    for (let page = 1; ; page++) {
      const { data } = await method({ ...params, page });
      all.push(...data);
      if (data.length < (params.per_page || 30)) return all;
    }
  }

  record() {
    const b = this.branches.get(BRANCH);
    return b && b.files.has(RECORD) ? JSON.parse(b.files.get(RECORD)) : null;
  }

  status(n) {
    const head = this.pr(n).head;
    return this.statuses.filter((s) => s.sha === head && s.context === 'CLA').pop();
  }

  botComments(n) { return this.comments.filter((c) => c.issue === n && c.user.login === BOT.login); }
}

// One page of a list, as GitHub gives it: 30 to a page unless asked.
const pageOf = (list, per = 30, page = 1) => list.slice((page - 1) * per, page * per);
const blob = (text) => crypto.createHash('sha1').update(text).digest('hex');
const claHash = crypto.createHash('sha256')
  .update(require('fs').readFileSync(path.join(ROOT, CLA.path))).digest('hex');

// Runs the check as the workflow would, for a pull request event or a
// comment. Another way to run it can be given as via(gh, number, event).
async function run(gh, number, event = 'pull_request_target', via = null) {
  if (via) return via(gh, number, event);
  const payload = { repository: { owner: { login: OWNER.login, id: OWNER.id } } };
  if (event === 'pull_request_target') payload.pull_request = { number };
  else payload.issue = { number, pull_request: event === 'issue_comment' ? {} : undefined };
  const context = { repo: { owner: OWNER.login, repo: 'FreyaOS' }, payload, sha: 'mainsha', eventName: event };
  const log = [];
  const core = { info: (m) => log.push(m) };
  await cla({ github: gh, context, core, root: ROOT });
  return log;
}

function open(gh, number, opener, authors, extra = {}) {
  gh.prs.set(number, {
    user: opener,
    head: `head${number}`,
    commits: authors.map((a, i) => ({ sha: `${number}${i}`.padEnd(40, 'a'), author: a, message: extra.message || 'a change' })),
    count: extra.count,
  });
}

const checks = [];
const check = (name, fn) => checks.push({ name, fn });
function expect(cond, what) { if (!cond) throw new Error(what); }

check("the owner's own pull request passes, with no comment and nothing recorded", async (c) => {
  const gh = new FakeGitHub();
  open(gh, 1, OWNER, [OWNER, OWNER]);
  await run(gh, 1, undefined, c);
  expect(gh.status(1).state === 'success', `status ${JSON.stringify(gh.status(1))}`);
  expect(gh.botComments(1).length === 0, 'a comment was made');
  expect(gh.writes.length === 0, 'something was written');
});

check('a newcomer is asked to sign: a comment, and a failing status', async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001);
  open(gh, 2, ann, [ann]);
  await run(gh, 2, undefined, c);
  const s = gh.status(2);
  expect(s.state === 'failure' && s.description === '1 person needs to sign the CLA', `status ${JSON.stringify(s)}`);
  const [bc] = gh.botComments(2);
  expect(bc && bc.body.includes(MARK) && bc.body.includes(SIGN) && bc.body.includes('- [ ] @ann'), 'comment');
  expect(bc.body.includes(`/blob/mainsha/${CLA.path}`), 'the comment links the CLA at the commit checked');
  expect(s.target_url === bc.html_url, 'the status links the comment');
});

check('signing, in any case and spacing and with a full stop, records it and passes', async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001);
  open(gh, 3, ann, [ann]);
  await run(gh, 3, undefined, c);
  gh.comment(3, ann, `  ${SIGN.toUpperCase().replace(/ /g, '   ')}. \n`);
  await run(gh, 3, 'issue_comment', c);
  expect(gh.status(3).state === 'success', `status ${JSON.stringify(gh.status(3))}`);
  const rec = gh.record();
  expect(rec && rec.signatures.length === 1, 'one signature recorded');
  const [sig] = rec.signatures;
  expect(sig.id === 2001 && sig.login === 'ann' && sig.how === 'comment' && sig.cla === CLA.version
    && sig.sha256 === claHash && sig.pull_request === 3 && sig.comment.includes('#issuecomment-'), JSON.stringify(sig));
  expect(gh.writes.length === 1 && gh.writes[0].parents.length === 0, 'the branch was made, with no history');
  expect(/ann signed in #3/.test(gh.writes[0].message), gh.writes[0].message);
  expect(gh.botComments(3).length === 1 && gh.botComments(3)[0].body.includes('- [x] @ann'), 'one comment, updated');
});

check('a signer passes straight away next time, with nothing new written', async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001);
  open(gh, 4, ann, [ann]);
  gh.comment(4, ann, SIGN);
  await run(gh, 4, undefined, c);
  open(gh, 5, ann, [ann, ann]);
  await run(gh, 5, undefined, c);
  expect(gh.status(5).state === 'success', 'second pull request');
  expect(gh.botComments(5).length === 0, 'no comment on the second');
  expect(gh.writes.length === 1, `${gh.writes.length} writes`);
});

check("a commit claiming a signer's name doesn't let its opener off", async (c) => {
  const gh = new FakeGitHub();
  const eve = user('eve', 2002);
  open(gh, 6, eve, [OWNER]); // the commit says the owner wrote it
  await run(gh, 6, undefined, c);
  expect(gh.status(6).state === 'failure', 'passed');
  expect(gh.botComments(6)[0].body.includes('- [ ] @eve'), 'eve not asked');
});

check('a commit linked to no account holds the check up, by its hash', async (c) => {
  const gh = new FakeGitHub();
  open(gh, 7, OWNER, [OWNER, null]);
  await run(gh, 7, undefined, c);
  const s = gh.status(7);
  expect(s.state === 'failure' && s.description === '1 commit not linked to a GitHub account', JSON.stringify(s));
  expect(gh.botComments(7)[0].body.includes('71aaaaa'), 'the commit is named');
});

check("bots aren't asked; everyone else is, each once", async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001); const bob = user('bob', 2003);
  open(gh, 8, OWNER, [bot('dependabot[bot]', 49699333), ann, bob, ann]);
  await run(gh, 8, undefined, c);
  const body = gh.botComments(8)[0].body;
  expect(!body.includes('dependabot'), 'the bot was asked');
  expect(body.split('@ann').length === 2 && body.includes('@bob'), body);
  expect(gh.status(8).description === '2 people need to sign the CLA', gh.status(8).description);
});

check("near misses aren't signatures, and others' signatures don't count for you", async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001); const bob = user('bob', 2003);
  open(gh, 9, ann, [ann]);
  for (const body of [`${SIGN}, but not yet`, 'I have read the CLA Document and I hereby sign the CLA', `> ${SIGN}`, 'recheck']) gh.comment(9, ann, body);
  gh.comment(9, bob, SIGN);
  await run(gh, 9, 'issue_comment', c);
  expect(gh.status(9).state === 'failure', 'passed');
  const rec = gh.record();
  expect(rec.signatures.length === 1 && rec.signatures[0].login === 'bob', JSON.stringify(rec.signatures));
});

check('another run writing the record first: read again, and both are kept', async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001); const bob = user('bob', 2003);
  open(gh, 10, ann, [ann]); open(gh, 11, bob, [bob]);
  gh.comment(10, ann, SIGN); gh.comment(11, bob, SIGN);
  await run(gh, 10, 'issue_comment', c);                    // makes the branch
  gh.beforeWrite = () => run(gh, 11, 'issue_comment', c);   // bob's run lands in between
  gh.comment(10, user('cat', 2004), SIGN);
  await run(gh, 10, 'issue_comment', c);
  const ids = gh.record().signatures.map((s) => s.id).sort();
  expect(JSON.stringify(ids) === '[2001,2003,2004]', JSON.stringify(ids));
});

check('two runs both making the branch: the second adds to the first', async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001); const bob = user('bob', 2003);
  open(gh, 12, ann, [ann]); open(gh, 13, bob, [bob]);
  gh.comment(12, ann, SIGN); gh.comment(13, bob, SIGN);
  gh.beforeWrite = () => run(gh, 13, 'issue_comment', c);
  await run(gh, 12, 'issue_comment', c);
  const ids = gh.record().signatures.map((s) => s.id).sort();
  expect(JSON.stringify(ids) === '[2001,2003]', JSON.stringify(ids));
  expect(gh.status(12).state === 'success' && gh.status(13).state === 'success', 'statuses');
});

check('a branch made by hand, without the record: the record is added to it', async (c) => {
  const gh = new FakeGitHub();
  gh.branches.set(BRANCH, { commit: 'mainsha', files: new Map([['README.md', 'x']]) });
  const ann = user('ann', 2001);
  open(gh, 14, ann, [ann]); gh.comment(14, ann, SIGN);
  await run(gh, 14, 'issue_comment', c);
  expect(gh.record().signatures.length === 1, 'not recorded');
  expect(gh.writes.length === 1 && gh.writes[0].parents[0] === 'mainsha', 'not added to the branch');
});

check('a new login, the same account: still signed', async (c) => {
  const gh = new FakeGitHub();
  open(gh, 15, user('ann', 2001), [user('ann', 2001)]); gh.comment(15, user('ann', 2001), SIGN);
  await run(gh, 15, 'issue_comment', c);
  const renamed = user('ann-k', 2001);
  open(gh, 16, renamed, [renamed]);
  await run(gh, 16, undefined, c);
  expect(gh.status(16).state === 'success', 'asked again');
});

check("a signature by hand (paper) counts; one of another CLA version doesn't", async (c) => {
  const gh = new FakeGitHub();
  const rec = { about: 'x', signatures: [
    { login: 'kid', id: 3001, how: 'paper', cla: CLA.version },
    { login: 'old', id: 3002, how: 'comment', cla: '0.9' },
  ] };
  gh.branches.set(BRANCH, { commit: 'c0', files: new Map([[RECORD, JSON.stringify(rec)]]) });
  open(gh, 17, user('kid', 3001), [user('kid', 3001)]);
  open(gh, 18, user('old', 3002), [user('old', 3002)]);
  await run(gh, 17, undefined, c); await run(gh, 18, undefined, c);
  expect(gh.status(17).state === 'success', 'paper signature ignored');
  expect(gh.status(18).state === 'failure', 'old version counted');
});

check('more commits than GitHub lists: refused, not passed', async (c) => {
  const gh = new FakeGitHub();
  open(gh, 19, OWNER, [OWNER], { count: 300 });
  await run(gh, 19, undefined, c);
  const s = gh.status(19);
  expect(s.state === 'failure' && s.description.startsWith('Too many commits'), JSON.stringify(s));
});

check("Co-authored-by lines are pointed out, and don't hold the check up", async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001);
  open(gh, 20, ann, [ann], { message: 'a change\n\nCo-authored-by: Dee <dee@example.com>' });
  await run(gh, 20, undefined, c);
  expect(gh.botComments(20)[0].body.includes('Co-authored-by'), 'not pointed out');
  gh.comment(20, ann, SIGN);
  await run(gh, 20, 'issue_comment', c);
  expect(gh.status(20).state === 'success', 'held up');
});

check("a comment on an issue is left alone; someone else's marked comment isn't the bot's", async (c) => {
  const gh = new FakeGitHub();
  const log = await run(gh, 21, 'issue_comment_on_issue', c);
  expect(log.join().includes('not a pull request') && gh.statuses.length === 0, 'an issue was checked');
  const ann = user('ann', 2001);
  open(gh, 22, ann, [ann]);
  gh.comment(22, ann, `${MARK} fake`);
  await run(gh, 22, undefined, c); await run(gh, 22, undefined, c);
  expect(gh.botComments(22).length === 1, `${gh.botComments(22).length} bot comments`);
  expect(gh.comments.find((x) => x.user.login === 'ann').body === `${MARK} fake`, "ann's comment changed");
});

check('a signature on the second page of comments, an author on the second page of commits', async (c) => {
  const gh = new FakeGitHub();
  const ann = user('ann', 2001); const bob = user('bob', 2003);
  open(gh, 23, ann, [...Array(130).fill(ann), bob]);
  for (let i = 0; i < 120; i++) gh.comment(23, ann, `note ${i}`);
  gh.comment(23, ann, SIGN);
  await run(gh, 23, 'issue_comment', c);
  expect(gh.record().signatures.map((s) => s.login).join() === 'ann', 'the signature on page 2 was missed');
  const s = gh.status(23);
  expect(s.state === 'failure' && gh.botComments(23)[0].body.includes('@bob'), 'the author on page 2 was missed');
});

async function main(via = null) {
  let failed = 0;
  for (const { name, fn } of checks) {
    try {
      await fn(via);
      console.log(`  ok    ${name}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}: ${e.message}`);
    }
  }
  console.log(`cla_test: ${checks.length - failed} of ${checks.length} passed`);
  return failed;
}

module.exports = { FakeGitHub, checks, main, run };

if (require.main === module) main().then((failed) => process.exit(failed ? 1 : 0));
