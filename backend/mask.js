'use strict';
const PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/g,          // clés OpenAI
  /github_pat_[A-Za-z0-9_]{20,}/g,   // PAT fine-grained
  /gh[pousr]_[A-Za-z0-9]{20,}/g,     // autres tokens GitHub
  /AKIA[0-9A-Z]{16}/g,               // clés AWS
];
const SECRET_ENV = ['OPENAI_API_KEY', 'GH_TOKEN', 'WEBHOOK_SECRET', 'DEMO_TOKEN'];

function mask(input = '') {
  let s = String(input);
  for (const k of SECRET_ENV) {
    const v = process.env[k];
    if (v && v.length > 6) s = s.split(v).join('***');
  }
  for (const re of PATTERNS) s = s.replace(re, '***');
  return s;
}
module.exports = { mask };
