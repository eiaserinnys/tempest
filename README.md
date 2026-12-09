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

`TEMPEST_AUTH=dev`에서도 Bearer 토큰이 붙은 요청은 운영과 같이 판정하고 토큰이 없는 요청만 디렉터로 봅니다. 같은 서버에 워커를 붙이려면 서버와 같은 `TEMPEST_WORKER_TOKEN`을 주고 `TEMPEST_SERVER_URL=http://127.0.0.1:3125 TEMPEST_WORKER_TOKEN=<값> worker/.venv/bin/python -m tempest_worker run`으로 실행합니다.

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

## API 경로

역할은 디렉터(`director`, Google 로그인), 에이전트(`agent`, Bearer 토큰), 작업자(`worker`, 초대 링크), 처리 워커(`job_runner`, 워커 토큰)다. 「읽기」는 디렉터, 에이전트, 작업자(초대받은 프로젝트와 그 타임라인이 쓰는 미디어만), 「쓰기」는 디렉터와 에이전트다.

| 경로 | 역할 | 내용 |
|---|---|---|
| `GET /health` | 누구나 | 상태와 판 |
| `GET /auth/google`, `GET /auth/google/callback` | 누구나 | Google 로그인. 허용 목록 밖 계정은 `/auth/denied`로 303 |
| `GET /auth/denied` | 누구나 | 들어갈 수 없는 계정 화면(웹 `index.html`) |
| `POST /auth/logout` | 누구나 | 세션 지우기 |
| `GET /u/:token` | 누구나 | 초대 링크로 작업자 세션. 없거나 만료면 웹 `index.html`을 410으로 |
| `GET /api/me` | 읽기 | 현재 주체 |
| `POST /api/categories`, `PATCH /api/categories/:id` | 쓰기 | 대분류 만들기, 이름 바꾸기 |
| `GET /api/categories` | 읽기 | 대분류 목록 |
| `GET /api/project-kinds` | 읽기 | 프로젝트 종류 목록(순서대로 `id`, `name`, `sequence`(`w`, `h`, `fps`, `out_fps`)와 그 종류를 쓰는 프로젝트 수 `projects`) |
| `PUT /api/project-kinds` | 쓰기 | 종류 목록 전체 바꾸기(`kinds`). `id`가 있으면 고치고 없으면 새로 더하며 빠진 종류는 지운다. 쓰는 프로젝트가 있는 종류를 빼면 409, 빈 목록, 겹치는 이름, 1~20자 밖 이름, 128~7680 밖이거나 홀수인 크기는 400이고 목록은 그대로다 |
| `POST /api/projects`, `PATCH /api/projects/:id` | 쓰기 | 프로젝트 만들기(`category_id`, `kind`: 종류 id나 이름, `title`), 이름과 상태 바꾸기 |
| `GET /api/projects`, `GET /api/projects/:id` | 읽기 | 프로젝트 목록과 하나. `sequence`는 그 프로젝트 편집 문서의 크기와 프레임 |
| `GET /api/projects/:project_id/used_media` | 읽기 | 타임라인의 컷과 오디오 클립이 쓰는 원본 목록(이름, 크기, 종류, 원래 이름으로 받는 서명 URL, 12시간) |
| `POST /api/invites` | 디렉터 | 작업자 초대(`name`, `project_ids`, `expires_days`) |
| `GET /api/invites` | 디렉터 | 끝난 것까지 모든 초대(`id`, `name`, `project_ids`, `expires_at`(초), `url`, `ended`) |
| `DELETE /api/invites/:invite_id` | 디렉터 | 초대 끊기. `expires_at`을 지금으로 바꿔 `ended: true`인 초대를 돌려준다. 링크, 그 작업자 세션, 초대 프로젝트 조회가 바로 막히고 행은 남는다. 없는 id는 404 |
| `GET /api/projects/:project_id/library` | 읽기 | 프로젝트 라이브러리에 담긴 소스(미디어 칸에 `added_by`, `added_at`, `used`, `poster_url`). `used`는 지금 편집 문서가 쓰는지다. `poster_url`은 길이의 가운데 시각이 든 씬의 그림, 그런 씬 그림이 없으면 가운데에 가장 가까운 1초 그림의 서명 URL이고 둘 다 없으면 `null` |
| `POST /api/projects/:project_id/library` | 쓰기 | 소스 담기(`media_ids`). 새로 담긴 수 `added`. 없는 미디어가 있으면 404이고 아무것도 담지 않는다. 초대 작업자가 아닌 주체의 올리기와 편집 묶음이 쓰는 소스는 저절로 담긴다 |
| `DELETE /api/projects/:project_id/library/:media_id` | 쓰기 | 소스 빼기. 지금 편집 문서가 쓰면 409와 `used: true` |
| `POST /api/media/upload_init`, `upload_resume`, `upload_complete` | 읽기 | 멀티파트 올리기. 끝나면 처리 작업 사슬을 만들고 상태가 `transcoding` |
| `GET /api/media`, `GET /api/media/:id` | 읽기 | 미디어 목록과 상세(서명 URL, 프록시, 썸네일, 씬 클립) |
| `POST /api/media/:id/url` | 읽기 | 원본 서명 URL |
| `POST /api/media/:id/move` | 쓰기 | 다른 프로젝트로 옮기기 |
| `GET /api/media/:id/jobs`, `GET /api/jobs/:id` | 읽기 | 처리 작업 상태 |
| `POST /api/media/:id/analyze_music` | 쓰기 | 박자 분석 결과나 작업 |
| `GET /api/media/:id/peaks` | 읽기 | 오디오와 비디오의 소리 크기 피크(`interval`초 구간마다 최대 절댓값, 정규화 없음, 소리가 없으면 빈 배열). 있으면 200 `ready`. 없으면 피크 작업을 걸고 202 `pending`과 `job`. 그 작업이 실패했으면 200 `failed`. 올리기가 끝나지 않았으면 409, 휴지통이나 다른 종류의 미디어는 404 |
| `POST /api/media/:id/retry` | 쓰기 | `failed` 미디어의 처리 작업 사슬을 새로 걸어 `transcoding`으로 되돌림. 다른 상태면 409 |
| `POST /api/media/:id/scene_detect` | 쓰기 | 씬 다시 탐지. `mode`는 `adaptive`(기본, 장면 전환), `lull`(화면 움직임과 타격음이 잦아드는 소강 구간에서 자르고 화면을 덮는 번쩍임과 이펙트 한가운데는 피함, 결과 씬의 `detected_by`는 `lull`), `single`(통 1씬). 라벨, 태그, 좋아요가 있거나 사람이 만든 씬이 있으면 `{force: true}` 없이 409. 선택 입력(`adaptive`만 씀): `adaptive_threshold`(1~10, 낮을수록 더 많이 자름), `min_scene_len`(1~600 정수 프록시 프레임, 이보다 짧은 씬은 앞 씬에 붙음), `same_picture`(0.3~0.95, 효과가 지나간 뒤 같은 화면으로 볼 상관 문턱, 낮을수록 덜 자름). 범위 밖이면 400 |
| `PUT /api/scenes/:scene_id/like` | 쓰기 | 씬의 좋아요를 켜거나 끈다(`liked`). 씬 응답의 `liked`로 읽는다. 모두가 함께 보는 값이며 씬의 `rev`, 편집 문서 판, 되돌리기 이력은 바꾸지 않는다 |
| `GET /api/media/:id/scenes`, `GET /api/scenes` | 읽기 | 미디어의 씬, 씬 검색(`category`, `project`, `tags`, `text`, `min_len`, `max_len`, `source`, `uploaded_by`, `library`: 그 프로젝트 라이브러리에 담긴 소스의 씬만) |
| `GET /api/projects/:id/doc` | 읽기 | 편집 문서(`edit/3`)와 판 |
| `POST /api/projects/:id/batch` | 쓰기 | op 묶음 적용(`base_version`, `batch_id`, `ops`) |
| `POST /api/projects/:id/hold` | 쓰기 | 에이전트 쓰기 보류 걸기. 풀기(`hold: false`)는 디렉터만 |
| `GET /api/projects/:id/history`, `POST .../history/undo`, `.../history/redo`, `.../history/checkpoint` | 읽기, 쓰기 | 묶음 이력과 되돌리기 |
| `GET /api/projects/:id/events` | 읽기 | 문서, 작업, 보류, 라이브러리 변경 SSE. 담기와 빼기 요청은 `library` 이벤트를 보내며 받은 쪽이 목록을 다시 읽는다 |
| `PUT /api/projects/:project_id/selection` | 쓰기 | 편집기에서 지금 고른 것(`selection`, `null`이면 지움)을 알린다. 프로젝트마다 마지막 하나를 서버 메모리에 두며 MCP `selection_get`이 읽는다 |
| `POST /api/projects/:id/render` | 쓰기 | 지금 문서를 출력마다 렌더(`outputs: [이름]`). 선택 `settings`는 `short_side`(짧은 변, 240~4320 짝수. 출력 화면비를 지킨다), `fps`(`{num, den}`, 120 이하), `max_bitrate_kbps`(1000~100000)이며 빠진 칸은 출력의 크기, 문서의 `out_fps`, preset 상한(final 18000, review 6000)이다. 범위를 벗어나면 400, 쓰는 미디어가 `ready`가 아니면 409 |
| `GET /api/projects/:id/renders` | 읽기 | 출력별 렌더 목록(상태, 진행률, 판, 결과 요약, 건 설정 `settings`: `w`, `h`, `fps`, `max_bitrate_kbps`. 비트레이트를 남기지 않은 옛 렌더는 `null`) |
| `GET /api/renders/:job_id` | 읽기 | 렌더 결과와 7일 서명 링크(`url`, `expires_at`) |
| `POST /api/media/:id/prproj/map` | 쓰기 | `.prproj` 시퀀스(`sequence`: id나 이름)의 참조 대응표와 글자가 쓰는 글꼴(`fonts`: 이름, 프로젝트에 있는지) |
| `POST /api/media/:id/prproj/bind` | 쓰기 | 참조를 미디어에 직접 잇기(`ref_id`, `media_id`) |
| `POST /api/projects/:id/import_prproj` | 쓰기 | 시퀀스를 묶음 하나로 가져오기(`media_id`, `sequence`, `exclude_tracks`, `text_lang`, `base_version`). 파일 클립의 비율, 위치, 불투명도, 디졸브를 컷에 싣고 Essential Graphics 글자는 `text_lang`(기본 `EN`)의 자막으로 넣고, 글자를 하나라도 넣으면 같은 묶음의 `text.set_kerning`으로 문서 커닝을 켠다(렌더와 ASS 내려받기의 `[Script Info]`에 `Kerning: yes`). 다시 가져오면 앞선 가져오기로 생긴 컷, 오디오 클립, 글자, `prproj_` 슬롯을 바꿔 넣고 손으로 더한 것은 둔다. 올린 `.ttf`, `.otf`는 프로젝트 글꼴이 되어 그 프로젝트 렌더에 쓰인다. 사용 안 함 클립, 음 소거 트랙, 제외 트랙에만 쓰인 참조는 대응하지 않는다. 남은 `unmatched`가 있으면 409. 원본 끝이 미디어 길이를 1초 이하로 넘으면 줄이고 `trimmed`에 세며, 1초를 넘으면 409와 `too_short` |
| `POST /api/projects/:id/texts/import_srt` | 쓰기 | SRT를 자막 큐로(`lang`, `srt`, `slot`, `offset_frames`, `base_version`) |
| `GET /api/projects/:id/texts/:lang/srt` | 읽기 | 그 언어 자막을 SRT로 |
| `POST /api/jobs/claim`, `/api/jobs/:id/heartbeat`, `put-url`, `complete`, `fail` | 처리 워커 | 작업 큐(규약 2판) |
| `POST /mcp` | 읽기 | MCP streamable HTTP. 아래 「MCP」 |

## MCP

에이전트는 `POST /mcp`(MCP streamable HTTP, 세션 없음)로 tempest를 다룬다. 인증과 역할은 REST와 같다. `Authorization: Bearer <TEMPEST_BEARER_TOKEN>`이 에이전트이고, `X-Tempest-Actor`(예: `agent:utonium`)가 올린 사람과 묶음 기록의 이름이 된다. 토큰이 없거나 틀리면 401이다. 소울스트림에는 `deploy/soulstream/mcp-registry.yaml.example` 항목을 각 노드 레지스트리 `servers`에 더하고, 쓸 에이전트 프로필에 `tempest`를 넣는다.

도구는 같은 이름의 REST 동작과 같은 서비스 함수를 부르고 같은 JSON을 글 내용으로 돌려준다. 오류(400, 403, 404, 409 `conflict`와 `held`)는 REST 응답 본문 그대로에 `isError`가 붙는다. 편집(컷, 자막, 오디오, 마커, 슬레이트, 출력, 씬 op)은 `batch_apply`의 `ops`로 쓴다. 영상 전체 그레인은 `project.set_grain`(`grain`: 0~100 정수, ffmpeg `noise`의 `alls` 세기, 0은 끔)으로 두며, 렌더가 자막을 굽기 직전에 시간축 그레인으로 건다(웹 미리보기에는 보이지 않는다). 옛 숏츠 원본과 같은 색이 필요하면 `project.set_rgb_matrix`(`matrix`: `bt601` 또는 `bt709`, `bt709`는 칸을 지움)로 문서 칸 `rgb_matrix`를 `bt601`로 두며, 렌더가 ASS 자막과 RGB 계열 소스(qtrle, png, apng, bmp, gif, tiff)의 색을 BT.601 계수로 YUV에 옮긴다(출력 색 태그는 bt709 그대로, 칸이 없으면 지금과 같다). 그림 도구 셋은 그 미디어의 프록시에서 서버 PATH의 `ffmpeg`로 뽑은 PNG(`image/png`)를 돌려주며, 프레임 번호는 프록시 PTS 표의 순서이고 칸 하나의 긴 변은 480px이다. 프록시가 없으면 409다.

| 도구 | REST | 입력 |
|---|---|---|
| `category_list`, `category_create` | `GET`, `POST /api/categories` | `name` |
| `project_kind_list` | `GET /api/project-kinds` | 없음 |
| `project_list`, `project_get`, `project_create` | `GET /api/projects`, `GET /api/projects/:id`, `POST /api/projects` | `category_id`, `project_id`, `kind`(종류 id나 이름), `title` |
| `project_set_hold` | `POST /api/projects/:id/hold` | `project_id`, `hold` |
| `invite_create`, `invite_list`, `invite_revoke` | `POST`, `GET /api/invites`, `DELETE /api/invites/:invite_id`(모두 디렉터만) | `name`, `project_ids`, `expires_days`, `invite_id` |
| `library_list`, `library_add`, `library_remove` | `GET`, `POST /api/projects/:project_id/library`, `DELETE .../library/:media_id` | `project_id`, `media_ids`, `media_id` |
| `media_upload_init`, `media_upload_resume`, `media_upload_complete` | `POST /api/media/upload_*` | `project_id`, `name`, `size`, `part_size`, `upload_id`, `etags`, `sha256` |
| `media_list`, `media_get`, `media_move` | `GET /api/media`, `GET /api/media/:id`, `POST /api/media/:id/move` | `project_id`, `media_id` |
| `media_frame`, `media_sheet`, `media_strip` | 없음(MCP 그림) | `media_id`, `frame` 또는 `from_frame`, `to_frame`, `count`(격자 기본 12장 4열, 띠 기본 8장 한 줄) |
| `job_status` | `GET /api/jobs/:id` | `job_id` |
| `scene_detect`, `scene_list`, `scene_search` | `POST /api/media/:id/scene_detect`, `GET /api/media/:id/scenes`, `GET /api/scenes` | `media_id`, `force`, `mode`, `adaptive_threshold`, `min_scene_len`, `same_picture`, 검색 칸(`library` 포함, `tags`는 쉼표 구분) |
| `scene_update` | 없음(`scene.label` op 묶음) | `scene_id`, `label`, `tags`, `expected_rev` |
| `marker_analyze_music` | `POST /api/media/:id/analyze_music` | `media_id` |
| `media_retry` | `POST /api/media/:id/retry` | `media_id` |
| `doc_get`, `batch_apply` | `GET /api/projects/:id/doc`, `POST /api/projects/:id/batch` | `project_id`, `base_version`, `batch_id`, `ops` |
| `doc_check` | 없음(MCP 전용) | `project_id`. 저장된 문서의 경고(`code`, `time`, `frame`, `target`, `message`)를 돌려준다. `render_start` 응답에도 같은 `warnings`가 실리며 렌더를 막지 않는다 |
| `selection_get` | 없음(MCP 전용. 편집기는 `PUT /api/projects/:project_id/selection`으로 알린다) | `project_id`. 편집기에서 마지막으로 고른 것 `selection`(`view`, 재생 머리 `frame`, `item`의 `kind`와 `id`, 자막 `cue`의 `id`와 `lang`)과 `updated_at`을 돌려준다. 서버 메모리에만 두어 다시 띄우면 비며, 없으면 둘 다 `null`이다 |
| `history_list`, `history_undo`, `history_redo`, `history_checkpoint` | `/api/projects/:id/history/*` | `project_id`, `limit`, `batch_id`, `confirm`, `name` |
| `prproj_map`, `prproj_bind`, `cut_import_prproj` | `POST /api/media/:id/prproj/map`, `.../bind`, `POST /api/projects/:id/import_prproj` | `prproj_id`, `sequence`, `ref_id`, `media_id`, `exclude_tracks`, `text_lang`, `base_version` |
| `text_import_srt`, `text_export_srt` | `POST .../texts/import_srt`, `GET .../texts/:lang/srt` | `project_id`, `lang`, `srt`, `slot`, `offset_frames`, `base_version` |
| `render_start`, `render_status`, `render_result` | `POST /api/projects/:id/render`, `GET /api/projects/:id/renders`, `GET /api/renders/:job_id` | `project_id`, `outputs`, `settings`, `job_id` |
| `render_sheet` | 없음(MCP 그림) | `job_id`, `page`(1부터, 기본 1). 렌더 결과 파일에서 뽑은 검토용 JPEG 셋: 이음새 띠(컷 경계마다 -0.2, -0.1, 0, 0.1, 0.2초, 한 쪽 6줄, 칸 긴 변 384px), 박자 격자(컷과 마커, 한 쪽 16칸, 칸 긴 변 480px), 휴대폰 확인(같은 칸을 폭 360px로). 글 내용은 전체 쪽 수와 칸마다의 시각, 편집 프레임, 컷 id, 마커 id다. 기준은 렌더를 건 때의 편집 문서이고, 결과가 없으면 `render_result`와 같은 409다 |

도구 이름과 입력 칸은 `apps/server/tests/fixtures/tool_inventory.json`과 시험으로 대조한다. 도구를 의도적으로 바꿨으면 `TEMPEST_UPDATE_TOOL_INVENTORY=1 corepack pnpm -C apps/server exec vitest run tests/mcp.test.ts`로 갱신하고 차이를 PR에서 확인한다.
