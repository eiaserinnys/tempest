# tempest

웹 영상 편집기 프로젝트의 기반 저장소입니다.

## 개발 환경

Node.js 22 이상, Corepack과 Python 3.10 이상이 필요합니다.

서버의 환경값은 `apps/server/.env.example`을 참고해 설정합니다. `BASE_URL`은 외부에서 접근하는 주소이며 Google OAuth 클라이언트에 `<BASE_URL>/auth/google/callback`을 리디렉션 URI로 등록해야 합니다. 서버는 기본적으로 `127.0.0.1:3125`에 바인딩합니다. 로컬 개발에서는 `TEMPEST_AUTH=dev`로 디렉터 인증을 사용할 수 있으며, production에서는 허용하지 않습니다.

예제 파일을 `apps/server/.env`로 복사해 값을 채운 뒤 현재 셸에 환경값을 불러옵니다.

```sh
set -a
. apps/server/.env
set +a
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @tempest/server dev
corepack pnpm --filter @tempest/web dev
```

서버 상태는 `GET /health`에서 확인합니다. Google 로그인은 `GET /auth/google`, 로그아웃은 `POST /auth/logout`, 현재 주체는 `GET /api/me`입니다. 에이전트는 `Authorization: Bearer <TEMPEST_BEARER_TOKEN>`과 `X-Tempest-Actor` 헤더를 사용합니다. 처리 워커 토큰은 `/api/jobs/` 아래에서만 사용할 수 있습니다.

## 검증

```sh
corepack pnpm -r run typecheck
corepack pnpm -r run test
corepack pnpm -r run build
bash worker/scripts/test.sh
```

워커 버전은 `worker/.venv/bin/python -m tempest_worker --version`으로 확인합니다.

## 저장소와 올리기 API

서버 설정은 `apps/server/.env.example`을 따른다. 기본 저장소는 로컬 파일이고 `TEMPEST_STORE=s3`은 R2의 S3 호환 멀티파트 API를 쓴다. 프로젝트와 대분류는 `/api/categories`, `/api/projects`에서 만들고 조회하며 각 `/:id`에 PATCH로 이름을 바꾼다.

`POST /api/media/upload_init`에 `project_id`, `name`, `size`와 선택적 `part_size`를 보내고 응답 `part_urls`에 순서대로 PUT한다. 중단되면 `POST /api/media/upload_resume`에 `upload_id`를 보내 남은 URL을 받는다. `POST /api/media/upload_complete`에는 `upload_id`, SHA-256 `sha256`, `{part_number, etag}` 배열 `etags`를 보낸다. 목록은 `GET /api/media?project_id=...`, 상세와 서명 URL은 `GET /api/media/:id`, 이동은 `POST /api/media/:id/move`에 `project_id`를 보낸다. 디렉터는 `POST /api/invites`에 `name`, `project_ids`를 보내 작업자 초대를 만든다.
