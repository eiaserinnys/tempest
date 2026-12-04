# tempest

웹 영상 편집기 프로젝트의 기반 저장소입니다.

## 개발 환경

Node.js 22 이상, Corepack과 Python 3.10 이상이 필요합니다.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @tempest/server dev
corepack pnpm --filter @tempest/web dev
```

서버 상태는 `GET /health`에서 확인합니다.

## 검증

```sh
corepack pnpm -r run typecheck
corepack pnpm -r run test
corepack pnpm -r run build
bash worker/scripts/test.sh
```

워커 버전은 `worker/.venv/bin/python -m tempest_worker --version`으로 확인합니다.
