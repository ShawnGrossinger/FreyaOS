// SPDX-License-Identifier: GPL-2.0-or-later
//
// The CLA check (Entry 36). .github/workflows/cla.yml runs it through
// actions/github-script on every pull request, and when someone comments on
// one; build/cla_test.js runs it against a pretend GitHub (make test, case
// cla).
//
// Who is asked to sign the Individual CLA (docs/CLA/): the person who opened
// the pull request, and the GitHub account of every commit's author. The
// opener is asked because a commit's author is only what the commit says
// (anyone can write any name and email into a commit, a signer's included),
// while the opener is whoever GitHub says opened it. Not asked: the owner of
// the repository, who is "Us" in the CLA, and accounts GitHub itself says are
// bots. A commit whose author email isn't linked to any GitHub account can't
// be checked, so it holds the check up until it is.
//
// A signature is a comment on a pull request that says SIGN (letter case,
// spacing and a final full stop aside). Every run reads all the pull
// request's comments and records the signatures not yet recorded, so a run
// that was missed is made up for by the next. The record is RECORD on the
// branch BRANCH (made the first time, with nothing else on it). It keeps, for
// each signature: the GitHub account (its login, and its number, which stays
// the same if the login changes), the comment and when it was last written,
// the pull request, and the version of the CLA and the SHA-256 hash of its
// text as recorded.
//
// A signature on paper (CONTRIBUTING.md says who signs that way) is added to
// the record by hand, on the branch, as an entry like
//   { "login": "ann", "id": 123456, "how": "paper", "cla": "1.0",
//     "signed_at": "2026-12-01" }
// where "id" is the account's number (https://api.github.com/users/ann
// shows it), and the signed copy is kept.
//
// The result is a commit status named CLA on the pull request's last commit,
// and, while anyone still has to sign, a comment from the bot saying who and
// how. The comment is kept up to date, never repeated.
//
// Until the first signature is recorded, each run's log shows two requests
// answered 404: the record, and then its branch, aren't there yet.
//
// The pull request is only read, as data, through GitHub's API: nothing of
// it is checked out or run. Logins, numbers, links and times in what this
// writes all come from GitHub, never from the text of a comment or commit.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SIGN = 'I have read the FreyaOS Individual CLA and I hereby sign it';
const CLA = { path: 'docs/CLA/FreyaOS-Individual-CLA.md', version: '1.0' };
const BRANCH = 'cla-signatures';
const RECORD = 'signatures/cla.json';
const MARK = '<!-- freyaos-cla -->';
const BOT = 'github-actions[bot]';
const STATUS = 'CLA';
const MAX_COMMITS = 250; // the most GitHub lists for one pull request
const TRIES = 5;         // writes of the record, if others write it first

const said = (body) => String(body || '').trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase();
const isSignature = (body) => said(body) === said(SIGN);

module.exports = async function cla({ github, context, core, root = process.cwd() }) {
  const { owner, repo } = context.repo;
  const p = context.payload;
  const number = p.pull_request ? p.pull_request.number
    : p.issue && p.issue.pull_request ? p.issue.number : null;
  if (!number) {
    core.info('not a pull request: nothing to check');
    return;
  }
  const ownerId = p.repository.owner.id;
  const asked = (u) => Boolean(u) && u.type !== 'Bot' && u.id !== ownerId;
  const pr = (await github.rest.pulls.get({ owner, repo, pull_number: number })).data;
  const text = fs.readFileSync(path.join(root, CLA.path));
  const hash = crypto.createHash('sha256').update(text).digest('hex');

  // Who is asked, in the order they come.
  const need = new Map(); // account number -> login
  const unlinked = [];
  let coauthored = false;
  if (asked(pr.user)) need.set(pr.user.id, pr.user.login);
  const tooMany = pr.commits > MAX_COMMITS;
  const commits = tooMany ? [] : await github.paginate(github.rest.pulls.listCommits,
    { owner, repo, pull_number: number, per_page: 100 });
  for (const c of commits) {
    if (!c.author || !c.author.id) unlinked.push(c.sha.slice(0, 7));
    else if (asked(c.author) && !need.has(c.author.id)) need.set(c.author.id, c.author.login);
    if (/^co-authored-by:/im.test(c.commit.message)) coauthored = true;
  }

  // The signatures in this pull request's comments, and the record with them.
  const comments = await github.paginate(github.rest.issues.listComments,
    { owner, repo, issue_number: number, per_page: 100 });
  const found = comments.filter((c) => isSignature(c.body) && asked(c.user)).map((c) => ({
    login: c.user.login,
    id: c.user.id,
    how: 'comment',
    cla: CLA.version,
    sha256: hash,
    comment: c.html_url,
    signed_at: c.updated_at,
    pull_request: number,
  }));
  const record = await remember(github, core, owner, repo, found);
  const signed = new Set(record.signatures.filter((s) => s.cla === CLA.version).map((s) => s.id));

  const people = [...need].map(([id, login]) => ({ login, signed: signed.has(id) }));
  const waiting = people.filter((x) => !x.signed).length;
  const ok = !tooMany && waiting === 0 && unlinked.length === 0;
  const description = tooMany ? `Too many commits to check (${pr.commits}; at most ${MAX_COMMITS})`
    : waiting ? `${waiting === 1 ? '1 person needs' : `${waiting} people need`} to sign the CLA`
    : unlinked.length ? `${unlinked.length} commit${unlinked.length === 1 ? '' : 's'} not linked to a GitHub account`
    : 'Everyone has signed the CLA';

  // The bot's comment: made when someone has to act, kept up to date after.
  const base = `https://github.com/${owner}/${repo}/blob/${context.sha}`;
  const mine = comments.find((c) => c.user && c.user.login === BOT && String(c.body).includes(MARK));
  let link = mine ? mine.html_url : `${base}/${CLA.path}`;
  if (!ok || mine) {
    const body = message({ base, people, unlinked, coauthored, tooMany, commits: pr.commits, ok });
    if (!mine) {
      link = (await github.rest.issues.createComment({ owner, repo, issue_number: number, body })).data.html_url;
    } else if (mine.body !== body) {
      await github.rest.issues.updateComment({ owner, repo, comment_id: mine.id, body });
    }
  }

  await github.rest.repos.createCommitStatus({
    owner, repo, sha: pr.head.sha, context: STATUS,
    state: ok ? 'success' : 'failure', description, target_url: link,
  });
  core.info(`#${number}: ${description}`);
};

// Adds the signatures not yet in the record, and gives the record back. If
// another run wrote it in the meantime, GitHub refuses the write (409, or 422
// when both tried to make the branch): read it again and add to that.
async function remember(github, core, owner, repo, found) {
  for (let attempt = 1; ; attempt++) {
    const { data, sha, branch } = await load(github, owner, repo);
    const known = new Set(data.signatures.map((s) => `${s.id}/${s.cla}`));
    const fresh = found.filter((s) => {
      const key = `${s.id}/${s.cla}`;
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
    if (fresh.length === 0) return data;
    data.signatures.push(...fresh);
    const note = fresh.map((s) => `${s.login} signed in #${s.pull_request}`).join(', ');
    try {
      await store(github, owner, repo, data, sha, branch, `CLA: ${note}`);
      core.info(`recorded: ${note}`);
      return data;
    } catch (e) {
      if (attempt < TRIES && (e.status === 409 || e.status === 422)) continue;
      throw e;
    }
  }
}

async function load(github, owner, repo) {
  try {
    const r = await github.rest.repos.getContent({ owner, repo, path: RECORD, ref: BRANCH });
    let content = r.data.content;
    if (!content) { // more than a megabyte: the API sends it separately
      content = (await github.rest.git.getBlob({ owner, repo, file_sha: r.data.sha })).data.content;
    }
    const data = JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
    if (!Array.isArray(data.signatures)) throw new Error(`${RECORD} on ${BRANCH} has no list of signatures`);
    return { data, sha: r.data.sha, branch: true };
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  let branch = true;
  try {
    await github.rest.git.getRef({ owner, repo, ref: `heads/${BRANCH}` });
  } catch (e) {
    if (e.status !== 404) throw e;
    branch = false;
  }
  return { data: { about: ABOUT, signatures: [] }, sha: null, branch };
}

const ABOUT = 'Signatures of the FreyaOS Contributor License Agreement (docs/CLA/ on main), '
  + 'recorded by .github/cla/cla.js. "id" is the GitHub account number; '
  + '"sha256" is the hash of the CLA text when the signature was recorded.';

async function store(github, owner, repo, data, sha, branch, message) {
  const content = JSON.stringify(data, null, 2) + '\n';
  if (branch) {
    await github.rest.repos.createOrUpdateFileContents({
      owner, repo, path: RECORD, branch: BRANCH, message,
      content: Buffer.from(content).toString('base64'), ...(sha ? { sha } : {}),
    });
    return;
  }
  // No branch yet: one with just the record on it, sharing no history.
  const tree = await github.rest.git.createTree({
    owner, repo, tree: [{ path: RECORD, mode: '100644', type: 'blob', content }],
  });
  const commit = await github.rest.git.createCommit({ owner, repo, message, tree: tree.data.sha, parents: [] });
  await github.rest.git.createRef({ owner, repo, ref: `refs/heads/${BRANCH}`, sha: commit.data.sha });
}

function message({ base, people, unlinked, coauthored, tooMany, commits, ok }) {
  const cla = `${base}/${CLA.path}`;
  const guide = `${base}/CONTRIBUTING.md#before-your-first-pull-request-the-cla`;
  const lines = [MARK, '**Contributor License Agreement**', ''];
  if (ok) {
    lines.push('Everyone who wrote part of this pull request has signed the CLA. Thank you!');
  } else {
    lines.push(
      `Thank you for your pull request. Before it can be merged, everyone who wrote part of it signs the [FreyaOS Individual CLA](${cla}), once. You keep the copyright in your work; the CLA lets FreyaOS license it along with the rest of the project. [CONTRIBUTING.md](${guide}) explains it.`,
      '',
      'To sign, read the CLA, then post this comment on this pull request:',
      '',
      '```',
      SIGN,
      '```',
    );
  }
  if (people.length) {
    lines.push('');
    for (const x of people) lines.push(`- [${x.signed ? 'x' : ' '}] @${x.login} ${x.signed ? 'has signed' : "hasn't signed yet"}`);
  }
  if (unlinked.length) {
    lines.push('', `The author email of ${unlinked.length === 1 ? 'commit' : 'commits'} ${unlinked.join(', ')} isn't linked to a GitHub account, so who wrote ${unlinked.length === 1 ? 'it' : 'them'} can't be checked. Add the email to your account (Settings, then Emails), or make the ${unlinked.length === 1 ? 'commit' : 'commits'} again with an email that is.`);
  }
  if (tooMany) {
    lines.push('', `This pull request has ${commits} commits, more than the ${MAX_COMMITS} GitHub lists, so they can't all be checked. Please combine them into fewer.`);
  }
  if (coauthored) {
    lines.push('', 'Some commits have Co-authored-by lines. The people they name sign too, with the same comment; the maintainer checks those by hand.');
  }
  if (!ok) {
    lines.push('', 'Contributing as part of your job? Your employer signs the Entity CLA as well: see CONTRIBUTING.md. Comment `recheck` to check again.');
  }
  return lines.join('\n');
}

module.exports.SIGN = SIGN;
module.exports.CLA = CLA;
module.exports.BRANCH = BRANCH;
module.exports.RECORD = RECORD;
module.exports.MARK = MARK;
