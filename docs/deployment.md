# QuestionBank 운영 배포

`main`을 대상으로 하는 PR에서는 PostgreSQL을 시작해 마이그레이션과 테스트를 실행합니다. 빌드된 앱에 HTTP 요청을 보내 기동을 확인합니다. `main`에 변경을 병합하면 동일한 검증을 거쳐 GHCR에 `amd64`와 `arm64` 이미지를 게시하고 이미지 다이제스트로 배포합니다. 앱 컴파일(`next build`)은 러너에서 한 번만 하고 두 이미지가 결과를 함께 씁니다. `arm64` 에뮬레이션에서는 CPU별 패키지 설치처럼 잠금 파일이 바뀔 때만 다시 실행되는 단계만 돌아갑니다. GitHub의 `production` 환경에 승인 규칙을 설정하면 검토 후 배포됩니다.

## 서버에서 한 번만 준비할 작업

1. `158.180.91.87`의 SSH 포트와 호스트 공개 키를 서버 콘솔에서 확인합니다. 서버에 Docker Engine, Compose v2, Bash, `flock`과 HTTPS 역방향 프록시가 필요합니다. 배포 계정에 Docker 명령 실행과 전용 배포 디렉터리 쓰기 권한을 부여합니다. Docker 제어 권한은 서버의 관리자 권한에 준하므로 배포 전용 키를 사용합니다.
2. 배포 계정 소유로 `/opt/questionbank`를 만들고 `.env`를 `0600` 권한으로 생성합니다. `POSTGRES_PASSWORD`는 URL에 안전한 64자리 16진수로 생성합니다. 아래 명령은 배포 계정의 셸에서 최초 한 번 실행합니다.

   ```bash
   cd /opt/questionbank
   umask 077
   set -o noclobber
   printf 'POSTGRES_PASSWORD=%s\nAPP_ORIGIN=https://qbank.milky.kr\nAPP_PORT=3000\n' \
     "$(openssl rand -hex 32)" > .env
   set +o noclobber
   ```

   새로 가입한 계정은 바로 로그인합니다. 관리자 승인을 거치게 하려면 `.env`에 `QB_SIGNUP_APPROVAL=on`을 추가하고 다시 배포합니다.

3. 기존 프록시에 `qbank.milky.kr` 가상 호스트를 추가하고 `127.0.0.1:3000`으로 전달합니다. [Nginx 예시](../deploy/questionbank.nginx.conf)를 사용할 수 있습니다. 3000 포트가 사용 중이면 `.env`의 `APP_PORT`와 프록시의 대상 포트를 같이 바꿉니다. PDF와 MCP 요청을 위해 20 MiB 본문 제한을 설정합니다. DNS A 레코드는 `158.180.91.87`을 가리키고 Cloudflare 프록시를 켭니다. SSL/TLS 모드는 **Full (strict)**으로 설정합니다.
4. 로그인과 가입 요청 제한이 접속자별로 동작하도록 프록시에서 Cloudflare의 공식 IPv4·IPv6 CIDR만 신뢰합니다. Nginx 예시는 `/etc/nginx/questionbank/cloudflare-realip.conf`에서 `set_real_ip_from <CIDR>;` 항목을 읽고, 등록된 주소가 연결했을 때 `CF-Connecting-IP`를 사용합니다. 파일을 root 소유로 설치하고 공식 목록이 바뀌면 갱신합니다. 다른 프록시를 사용해도 동일한 신뢰 범위를 설정합니다. 원본 방화벽을 관리할 수 있다면 외부 HTTPS도 Cloudflare 네트워크에서 받도록 제한합니다. [Cloudflare IP 범위](https://www.cloudflare.com/ips/)
5. 원본 인증서와 개인 키를 서버의 보호된 저장 경로에 설치합니다. Nginx 예시에 맞추려면 `/etc/nginx/tls/questionbank/origin.pem`과 `/etc/nginx/tls/questionbank/origin.key`에 각각 두고 키는 root 소유 `0600`으로 설정합니다. `openssl x509 -in /etc/nginx/tls/questionbank/origin.pem -noout -checkhost qbank.milky.kr`로 호스트 이름을 검사하고 인증서와 키가 한 쌍인지 확인합니다. `sudo nginx -t`가 통과한 뒤 `sudo systemctl reload nginx`를 실행합니다. 인증서 교체도 동일한 점검 순서를 사용합니다.

## GitHub `production` 환경

| 구분 | 이름 | 값 |
| --- | --- | --- |
| 변수 | `PRODUCTION_SSH_USER` | 서버의 배포 계정 이름 |
| 변수 | `PRODUCTION_SSH_PORT` | SSH 포트. 생략 시 `22` |
| 변수 | `PRODUCTION_DEPLOY_DIR` | 배포 디렉터리. 생략 시 `/opt/questionbank` |
| 시크릿 | `PRODUCTION_SSH_PRIVATE_KEY` | 해당 계정에 추가한 배포 키의 개인 키 |
| 시크릿 | `PRODUCTION_SSH_KNOWN_HOSTS` | 콘솔에서 대조한 OpenSSH 호스트 키 한 줄 |

기본 SSH 포트의 키는 `158.180.91.87 ssh-ed25519 …` 형식을 사용합니다. 다른 포트라면 `[158.180.91.87]:포트 ssh-ed25519 …` 형식을 사용합니다. GHCR의 이미지는 같은 저장소 워크플로의 단기 `GITHUB_TOKEN`으로 받고 로그인 설정은 배포가 끝나기 전에 제거합니다. 기존 GHCR 패키지가 있다면 패키지 설정에서 해당 저장소에 Actions 액세스 권한을 부여합니다.

최초 배포 후 아래 명령을 배포 계정의 Bash 셸에서 실행해 관리자를 만듭니다. 비밀번호를 입력하는 동안 화면에 표시되지 않습니다.

```bash
cd /opt/questionbank
read -r  -p '관리자 아이디: ' QB_ADMIN_USERNAME
read -r  -p '관리자 실명: ' QB_ADMIN_NAME
read -rs -p '관리자 비밀번호: ' QB_ADMIN_PASSWORD
printf '\n'
export QB_ADMIN_USERNAME QB_ADMIN_NAME QB_ADMIN_PASSWORD
QB_IMAGE=$(<current/image) QB_RELEASE=$(<current/revision) docker compose \
  --project-name questionbank --project-directory "$PWD" --env-file .env -f current/compose.yml \
  run --rm --no-deps -e QB_ADMIN_USERNAME -e QB_ADMIN_NAME -e QB_ADMIN_PASSWORD app npm run admin:create
unset QB_ADMIN_USERNAME QB_ADMIN_NAME QB_ADMIN_PASSWORD
```

## 상태 확인, 롤백, 백업

- 배포는 앱 교체 전에 PostgreSQL 볼륨을 띄우고 `backups/`에 비공개 `pg_dump` 파일을 생성합니다. 마이그레이션을 적용하고, 새 앱의 컨테이너 헬스체크가 통과하면 활성 릴리스의 포인터를 교체합니다. 워크플로는 [공개 헬스체크](https://qbank.milky.kr/api/health)의 릴리스 값도 확인합니다.
- 새 앱이 준비되지 않으면 이전 앱 이미지를 다시 시작합니다. 자동 롤백은 실패한 배포 이후에도 적용된 PostgreSQL 마이그레이션을 유지합니다. 여러 버전이 함께 사용할 수 있는 스키마 변경을 순차적으로 배포합니다.
- 수동 앱 롤백은 `bash /opt/questionbank/current/deploy/rollback.sh /opt/questionbank 이전_릴리스_디렉터리명`으로 실행합니다. 해당 앱 이미지가 서버에 남아 있어야 합니다.
- 별도 백업은 `bash /opt/questionbank/current/deploy/backup.sh /opt/questionbank`으로 만듭니다. DB와 업로드 PDF가 같은 PostgreSQL 볼륨에 저장됩니다. 운영 서버 디스크와 별도로 암호화한 백업 사본을 보관하고, 정기적으로 별도 데이터베이스에 복구해 검증합니다.
