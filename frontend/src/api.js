export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
let demoToken = '';

export function setDemoToken(value) {
  demoToken = String(value || '').trim();
}

export function getDemoToken() {
  return demoToken;
}

async function request(path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (demoToken) headers['X-Demo-Token'] = demoToken;

  let response;
  try {
    response = await fetch(API_URL + path, {
      ...options,
      headers,
      signal: options.signal || AbortSignal.timeout(5000),
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: { error: error.name === 'TimeoutError' ? 'Backend request timed out.' : 'Backend is unreachable.' },
    };
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

export async function getHealth() {
  const result = await request('/api/health');
  if (!result.ok) throw new Error(result.data?.error || 'Backend health check failed.');
  return result.data;
}

export async function getRuns() {
  const result = await request('/api/runs');
  if (!result.ok || !Array.isArray(result.data)) {
    throw new Error(result.data?.error || 'Run history is unavailable.');
  }
  return result.data;
}

export function trigger(scenario) {
  return request('/api/trigger', { method: 'POST', body: JSON.stringify({ scenario }) });
}

export function approve(prUrl) {
  return request('/api/pr/approve', { method: 'POST', body: JSON.stringify({ prUrl }) });
}

export function reject(prUrl) {
  return request('/api/pr/reject', { method: 'POST', body: JSON.stringify({ prUrl }) });
}
