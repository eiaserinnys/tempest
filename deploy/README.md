# Tempest 배포 설정

`haniel/tempest.yaml.example`의 repo와 서비스 항목을 하니엘 설정에 반영한다. `apps/server/.env.example`의 값을 `/home/eias/services/tempest/shared/.env`에 설정한다. `TEMPEST_DB_FILE`과 `TEMPEST_FS_ROOT`는 체크아웃 밖의 지속 경로로 지정한다. `TEMPEST_STORE=s3`일 때 R2의 네 설정을 채운다.

`haniel/build.sh`는 의존성을 설치하고 서버와 웹을 빌드한다. `nginx/tempest.eiaserinnys.me.tls.conf`는 인증서 발급 후 적용한다. 배포 파일 확인은 `node deploy/scripts/verify-deployment.mjs --offline`, 실행 중인 서비스 확인은 같은 명령에서 `--offline`을 빼고 실행한다. 마이그레이션은 서버 시작 시 적용된다.
