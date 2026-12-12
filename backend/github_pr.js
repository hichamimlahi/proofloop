'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sh = promisify(execFile);

const REPO = () => process.env.VICTIM_REPO;
const WORK = () => process.env.WORKDIR || os.tmpdir();
const dirOf = (runId) => path.join(WORK(), `proofloop-${runId}`);
const numberOf = (x) => String(x).match(/(\d+)\/?$/)?.[1];

async function cloneRepo(runId, branch) {
  const dir = dirOf(runId);
  await sh('git', ['clone', '--depth', '20', '--branch', branch, `https://github.com/${REPO()}.git`, dir]);
  return dir;
}

async function commitAndPush({ repoDir, branch, message }) {
  const git = (...a) => sh('git', a, { cwd: repoDir });
  await git('checkout', '-b', branch);
  await git('add', '-A');
  await git('-c', 'user.name=ProofLoop Bot', '-c', 'user.email=bot@proofloop.dev', 'commit', '-m', message);
  await git('push', '-u', 'origin', branch);
}

// base = la branche EN PANNE (ex. demo/bug-app), pas main : le diff de la PR ne montre que le correctif.
async function openPr({ repoDir, base, branch, title, body }) {
  const { stdout } = await sh('gh', ['pr', 'create', '-R', REPO(), '--base', base, '--head', branch,
    '--title', title, '--body', body], { cwd: repoDir });
  const url = stdout.trim().split('\n').pop();
  return { url, number: Number(numberOf(url)) };
}

async function approvePr(ref) {
  await sh('gh', ['pr', 'merge', numberOf(ref), '--squash', '-R', REPO()]);
}
async function rejectPr(ref) {
  await sh('gh', ['pr', 'close', numberOf(ref), '-R', REPO()]);
}

async function failedLogs(ghRunId) {
  const { stdout } = await sh('gh', ['run', 'view', String(ghRunId), '--log-failed', '-R', REPO()], { maxBuffer: 10 * 1024 * 1024 });
  return stdout.split('\n').slice(-50).join('\n');
}

// NE PAS faire docker rmi : on perdrait le cache de build.
async function cleanup(runId, repoDir) {
  await sh('docker', ['rm', '-f', `proofloop-ctn-${runId}`]).catch(() => {});
  await fs.rm(repoDir || dirOf(runId), { recursive: true, force: true }).catch(() => {});
}

module.exports = { cloneRepo, commitAndPush, openPr, approvePr, rejectPr, failedLogs, cleanup };
