import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
if (process.argv.includes('--offline')) {
  const yaml = read('deploy/haniel/tempest.yaml.example');
  const nginx = read('deploy/nginx/tempest.eiaserinnys.me.tls.conf');
  const build = read('deploy/haniel/build.sh');
  const registry = read('deploy/soulstream/mcp-registry.yaml.example');
  for (const value of ['tempest-server:', 'tempest-worker:', 'worker/.venv/bin/python -m tempest_worker run', 'after: [tempest-server]', 'repo: tempest', 'ready: port:3125', 'apps/server/dist/index.js', '/home/eias/services/haniel/services/tempest/deploy/haniel/build.sh']) requireValue(yaml.includes(value), `Haniel 설정 누락: ${value}`);
  for (const value of ['127.0.0.1:3125', 'client_max_body_size 120m', 'proxy_read_timeout 300s', 'proxy_buffering off']) requireValue(nginx.includes(value), `nginx 설정 누락: ${value}`);
  requireValue(build.includes('/opt/node/24/bin') && build.includes('pnpm install --frozen-lockfile') && build.includes('pnpm -r run build'), '빌드 명령 불일치');
  requireValue(build.includes('python3 -m venv worker/.venv') && build.includes('worker/.venv/bin/python -m pip install -e worker'), '워커 빌드 명령 불일치');
  for (const value of ['id: tempest', 'type: streamable_http', 'url: https://tempest.eiaserinnys.me/mcp', 'Bearer <TEMPEST_BEARER_TOKEN>']) requireValue(registry.includes(value), `MCP 레지스트리 예시 누락: ${value}`);
  console.log('배포 파일 정합 확인');
} else {
  const base = 'http://127.0.0.1:3125';
  const health = await fetch(`${base}/health`);
  requireValue(health.status === 200, `/health: ${health.status}`);
  const login = await fetch(`${base}/auth/google`, { redirect: 'manual' });
  requireValue(login.status === 302 && new URL(login.headers.get('location')).origin === 'https://accounts.google.com', '/auth/google 리디렉션 불일치');
  const mcp = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  requireValue(mcp.status === 401, `/mcp 무인증: ${mcp.status}`);
  console.log('서비스 상태, 로그인 리디렉션, MCP 무인증 거절 확인');
}
