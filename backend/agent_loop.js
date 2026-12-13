'use strict';

// Temporary M2 bootstrap stub. M1 replaces this module with the real repair loop.
async function precheck() {
  return { initialCode: 20, initialLogs: 'AgentLoop is not implemented yet; replace backend/agent_loop.js (M1).', gateCode: 0, gateLogs: '' };
}
async function runLoop({ emit }) {
  emit({ step: 'failed', attempt: 0, status: 'error', message: 'AgentLoop stub: M1 implementation required before real repair runs.' });
  return { status: 'failed', attempts: 0, diff: '', rootCause: '', lastCode: 99, lastLogs: 'AgentLoop stub is active.' };
}
module.exports = { precheck, runLoop };
