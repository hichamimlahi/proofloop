'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sh = promisify(execFile);

const REPO = () => process.env.VICTIM_REPO || '';
const WORK = () => process.env.WORKDIR || os.tmpdir();
const runIdIsSafe = (value) => /^[A-Za-z0-9-]{1,80}$/.test(String(value));
const numberOf = (value) => String(value).match(/(?:pull\/)?(\d+)\/?$/)?.[1];
const dirOf = (runId) => {
  if (!runIdIsSafe(runId)) throw new Error('invalid run id');
  return path.join(WORK(), 'proofloop-' + runId);
};

function repoSlug() {
  const value = REPO();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) throw new Error('VICTIM_REPO must be owner/repo');
  return value;
}
function demoBranch(value) {
  if (!/^demo\/(bug-app|bug-docker|bug-security)$/.test(String(value))) throw new Error('unsupported demo branch');
  return String(value);
}
function fixBranch(value) {
  if (!/^fix\/proofloop-[A-Za-z0-9-]+$/.test(String(value))) throw new Error('invalid repair branch');
  return String(value);
}
function prNumber(value) {
  const slug = repoSlug();
  let url;
  try { url = new URL(String(value)); } catch { throw new Error('invalid pull request URL'); }
  const number = numberOf(url.pathname);
  if (url.hostname !== 'github.com' || url.pathname !== '/' + slug + '/pull/' + number || !number) {
    throw new Error('pull request must belong to ' + slug);
  }
  return number;
}

async function cloneRepo(runId, branch) {
  const dir = dirOf(runId);
  await fs.rm(dir, { recursive: true, force: true });
  await sh('git', ['clone', '--depth', '20', '--branch', demoBranch(branch), 'https://github.com/' + repoSlug() + '.git', dir], { timeout: 120000 });
  return dir;
}
async function commitAndPush({ repoDir, branch, message }) {
  fixBranch(branch);
  const git = (...args) => sh('git', args, { cwd: repoDir, timeout: 120000 });
  await git('checkout', '-b', branch);
  await git('add', '-A');
  await git('-c', 'user.name=ProofLoop Bot', '-c', 'user.email=bot@proofloop.dev', 'commit', '-m', String(message).slice(0, 200));
  await git('push', '-u', 'origin', branch);
}
async function openPr({ repoDir, base, branch, title, body }) {
  fixBranch(branch);
  const { stdout } = await sh('gh', ['pr', 'create', '-R', repoSlug(), '--base', demoBranch(base), '--head', branch,
    '--title', String(title).slice(0, 200), '--body', String(body)], { cwd: repoDir, timeout: 120000 });
  const url = stdout.trim().split('\n').pop();
  return { url, number: Number(numberOf(url)) };
}
async function approvePr(ref) {
  await sh('gh', ['pr', 'merge', prNumber(ref), '--squash', '-R', repoSlug()], { timeout: 120000 });
}
async function rejectPr(ref) {
  await sh('gh', ['pr', 'close', prNumber(ref), '-R', repoSlug()], { timeout: 120000 });
}
async function failedLogs(ghRunId) {
  if (!/^\d+$/.test(String(ghRunId))) throw new Error('invalid GitHub run id');
  const { stdout } = await sh('gh', ['run', 'view', String(ghRunId), '--log-failed', '-R', repoSlug()], { maxBuffer: 10 * 1024 * 1024 });
  return stdout.split('\n').slice(-50).join('\n');
}
async function cleanup(runId, repoDir) {
  if (!runIdIsSafe(runId)) throw new Error('invalid run id');
  await sh('docker', ['rm', '-f', 'proofloop-ctn-' + runId]).catch(() => {});
  const workRoot = path.resolve(WORK());
  const target = path.resolve(repoDir || dirOf(runId));
  if (target === workRoot || !target.startsWith(workRoot + path.sep)) throw new Error('refusing to remove a path outside WORKDIR');
  await fs.rm(target, { recursive: true, force: true }).catch(() => {});
}

module.exports = { cloneRepo, commitAndPush, openPr, approvePr, rejectPr, failedLogs, cleanup };
