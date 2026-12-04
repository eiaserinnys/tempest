import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
if (process.argv.includes('--offline')) {
  const yaml = read('deploy/haniel/tempest.yaml.example');
  const nginx = read('deploy/nginx/tempest.eiaserinnys.me.tls.conf');
  const build = read('deploy/haniel/build.sh');
  const manifest = JSON.parse(read('deploy/release-manifest.json'));
  for (const value of ['tempest-server:', 'repo: tempest', 'ready: port:3125', 'apps/server/dist/index.js', '/home/eias/services/haniel/services/tempest/deploy/haniel/build.sh']) requireValue(yaml.includes(value), `Haniel 설정 누락: ${value}`);
  for (const value of ['127.0.0.1:3125', 'client_max_body_size 120m', 'proxy_read_timeout 300s', 'proxy_buffering off']) requireValue(nginx.includes(value), `nginx 설정 누락: ${value}`);
  requireValue(build.includes('pnpm install --frozen-lockfile') && build.includes('pnpm -r run build'), '빌드 명령 불일치');
  requireValue(manifest.schema_version === 'haniel.release.v1' && manifest.environment_service === 'tempest-server' && manifest.post_start_verify.some((step) => step.command === 'node deploy/scripts/verify-deployment.mjs'), '릴리스 명세 불일치');
  console.log('배포 파일 정합 확인');
} else {
  const base = 'http://127.0.0.1:3125';
  const health = await fetch(`${base}/health`);
  requireValue(health.status === 200, `/health: ${health.status}`);
  const login = await fetch(`${base}/auth/google`, { redirect: 'manual' });
  requireValue(login.status === 302 && new URL(login.headers.get('location')).origin === 'https://accounts.google.com', '/auth/google 리디렉션 불일치');
  console.log('서비스 상태와 로그인 리디렉션 확인');
}
