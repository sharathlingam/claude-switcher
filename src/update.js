const https = require('https');
const { URL } = require('url');

function cmpVer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const x = p(a);
  const y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// GET with manual redirects. The Authorization header is dropped when a redirect leaves the original host
// (GitHub redirects asset downloads to a storage host that must not receive the token).
function request(urlStr, headers = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.get(
      { hostname: u.hostname, path: u.pathname + u.search, headers: Object.assign({ 'User-Agent': 'claude-accounts-vscode' }, headers) },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (redirects <= 0) return reject(new Error('Too many redirects'));
          const next = new URL(res.headers.location, u);
          const h = Object.assign({}, headers);
          if (next.hostname !== u.hostname) delete h.Authorization;
          return resolve(request(next.toString(), h, redirects - 1));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
      }
    );
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('Request timed out')));
  });
}

async function latestRelease(repo, token) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await request(`https://api.github.com/repos/${repo}/releases/latest`, headers);
  if (r.status === 404) return { notFound: true };
  if (r.status !== 200) throw new Error(`GitHub returned ${r.status}`);
  const j = JSON.parse(r.body.toString('utf8'));
  const asset = (j.assets || []).find((a) => /\.vsix$/i.test(a.name));
  return { tag: j.tag_name, version: String(j.tag_name).replace(/^v/, ''), notes: j.body || '', asset };
}

async function downloadAsset(repo, asset, token) {
  const headers = { Accept: 'application/octet-stream' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await request(`https://api.github.com/repos/${repo}/releases/assets/${asset.id}`, headers);
  if (r.status !== 200) throw new Error(`Download failed (${r.status})`);
  return r.body;
}

module.exports = { cmpVer, latestRelease, downloadAsset };
