'use strict';

const PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
];
const SECRET_ENV = ['OPENAI_API_KEY', 'GH_TOKEN', 'WEBHOOK_SECRET', 'DEMO_TOKEN'];

function mask(input = '') {
  let value = String(input);
  for (const name of SECRET_ENV) {
    const secret = process.env[name];
    if (secret && secret.length > 6) value = value.split(secret).join('***');
  }
  for (const pattern of PATTERNS) value = value.replace(pattern, '***');
  return value;
}

module.exports = { mask };
