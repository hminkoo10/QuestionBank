# QuestionBank

선생님이 클래스에서 시험지와 학습 자료를 만들고, 학생이 온라인으로 응시하거나 카드로 복습하는 웹 앱입니다. 공개 클래스 검색, 비공개 초대, 교사 공동 운영과 관리자 가입 승인을 지원합니다.

## 로컬 개발

Node.js 24, PostgreSQL 17, Chromium과 한글 글꼴이 필요합니다. Chromium의 기본 경로는 `/usr/bin/chromium`입니다. 다르면 `QB_CHROMIUM_PATH`에 실행 파일 경로를 지정하세요. Debian에서는 `chromium`과 `fonts-noto-cjk` 패키지를 설치하면 됩니다.

1. `npm ci`로 의존성을 설치합니다.
2. PostgreSQL을 준비하고 `.env.example`을 `.env.local`로 복사해 연결 주소와 접속할 브라우저 주소를 설정합니다. 처음 사용하는 로컬 DB는 다음처럼 실행할 수 있습니다.

   ```sh
   docker run -d --name questionbank-local-db \
     -e POSTGRES_HOST_AUTH_METHOD=trust \
     -p 127.0.0.1:54329:5432 \
     -v questionbank-local-db:/var/lib/postgresql/data \
     postgres:17-alpine
   ```

3. `npm run migrate`로 DB를 초기화합니다. 관리자 아이디, 실명, 비밀번호를 `QB_ADMIN_USERNAME`, `QB_ADMIN_NAME`, `QB_ADMIN_PASSWORD` 환경 변수에 설정한 뒤 `npm run admin:create`로 첫 계정을 만듭니다.
4. `npm run dev`를 실행하고 브라우저에서 `APP_ORIGIN` 주소를 엽니다.

`npm test`는 단위 테스트를 실행합니다. PostgreSQL 통합 테스트도 실행하려면 개발 또는 테스트 전용 DB의 접속 주소를 `TEST_DATABASE_URL`로 지정하세요. `npm run build`는 운영 빌드를 검증합니다.

## 시험과 학습 자료

- 국어·영어·수학·사회·과학·프로그래밍 시험을 클래스에서 직접 만듭니다. 공통 지문, 표, 이미지, 수식, 코드 블록을 문항에 넣을 수 있습니다.
- 응시 시간과 기간, 응시 횟수, 문제와 보기 섞기, 정답 공개 시점을 시험마다 설정합니다. 게시된 시험은 응시 시작 시의 버전을 유지합니다. 학생은 응시 화면에서 문제지를 내려받을 수 있고, 선생님은 정답지와 해설지도 받을 수 있습니다.
- 코드 자동 채점은 JavaScript의 `solve(input)` 함수를 평가합니다. `input`은 문자열이며 함수 반환값을 테스트 케이스의 기대 출력과 비교합니다.
- 카드, PDF, 링크, 지문, 과제, 공지를 클래스에 올립니다. 카드는 CSV·TSV·XLSX로 가져올 수 있습니다. 발음은 브라우저에 설치된 음성을 사용합니다.
- 선생님은 화면의 **MCP 연결**에서 개인 토큰을 발급받아 클래스 자료와 시험을 관리할 수 있습니다. HTTP 엔드포인트는 `/api/mcp`이며 `Authorization: Bearer` 헤더를 사용합니다.

## 운영 배포

GitHub Actions, PostgreSQL 백업과 복구, Cloudflare Origin 인증서 설정은 [운영 배포 문서](docs/deployment.md)를 참고하세요.
