# 🙌 공부 타이머에 기여하는 방법 (Fork · PR 가이드)

공부 타이머를 같이 고쳐 줘서 고마워요!
이 문서는 **저장소를 포크해서 수정하고 PR(Pull Request)을 보내려는 사람**을 위한 안내예요.
처음이라도 위에서부터 순서대로 읽으면 돼요.

---

## 0. 먼저 꼭 알아야 할 한 가지

이 앱은 **두 부분**으로 되어 있어요.

| 부분 | 어디에 있나 | 누가 바꿀 수 있나 |
|---|---|---|
| **화면 (앱 코드)** | 이 GitHub 저장소 → GitHub Pages로 배포 | 누구나 PR로 제안 가능 |
| **서버 (DB · 규칙)** | Supabase (저장소 주인의 계정) | **저장소 주인만** 실행 가능 |

> ⚠️ **코드는 포크되지만 서버는 포크되지 않아요.**
> `app.js` 맨 위의 `SUPABASE_URL` / `SUPABASE_KEY` 는 **친구들이 실제로 쓰는 운영 서버**예요.
> 포크한 코드를 그대로 실행하면 진짜 DB에 접속하고, 테스트로 만든 계정·배틀·글이 실제 랭킹과 게시판에 보여요.

그래서 아래 두 가지는 **절대 하지 마세요.**
- ❌ 포크한 저장소에서 **GitHub Pages 켜기** (운영 서버에 붙은 가짜 앱이 하나 더 생겨요)
- ❌ 운영 서버에 테스트 계정을 만들고 배틀·게시글·교환 등 **실제 데이터를 남기는 테스트**

---

## 1. 시작하기

1. GitHub에서 이 저장소 오른쪽 위 **Fork** 클릭
2. 내 포크를 내 컴퓨터로 받기
   ```bash
   git clone https://github.com/<내아이디>/study-timer.git
   cd study-timer
   ```
3. 작업용 브랜치 만들기 (main 에서 바로 작업하지 않기)
   ```bash
   git checkout -b 기능-이름
   ```

이 프로젝트는 **빌드 과정이 없어요.** 순수 HTML / CSS / JavaScript라서 파일을 고치고 새로고침하면 끝이에요.

### 파일 구조

| 파일 | 하는 일 |
|---|---|
| `index.html`, `style.css` | 화면 뼈대와 디자인 |
| `app.js` | 로그인, 타이머, 집중깨기, 친구, 기록 등 기본 기능 + 서버 호출(`api`) + 데모용 가짜 서버 |
| `game.js` | 도감, 배틀, 랭킹, 가챠, 교환소, 게시판 등 게임 기능 |
| `battle.js` | 배틀 계산 엔진 (JS) |
| `draw.js` | 공부몬·집중요괴·몬스터 그림 |
| `notes.js` | 패치노트 · 이벤트 배너 |
| `sw.js`, `manifest.webmanifest`, `icons/` | 앱 설치(PWA) 관련 |
| `supabase/schema.sql`, `supabase/v2.sql` … | 서버 DB 구조와 함수. **번호 순서대로 쌓인 기록** |
| `tools/battle_sim.py`, `tools/parity_test.py` | 배틀 엔진 Python 버전과 서버·Python 결과 비교 테스트 |

---

## 2. 화면만 바꾸는 경우 → 데모 모드로 테스트

대부분의 수정(디자인, 문구, 화면 동작)은 **서버 없이** 확인할 수 있어요.

```bash
python -m http.server 8000
```
브라우저에서 아래 주소를 열어요.

- `http://localhost:8000/?demo` → 가짜 데이터로 앱 전체가 돌아가요 (서버에 전혀 접속하지 않음)
- `http://localhost:8000/?demo&open=arena` → 특정 화면을 바로 열기
  - 예: `dex`, `create`, `arena`, `battle`, `board`, `post`, `profile`, `menu`, `notes`, `gacha`, `gs`, `auto`, `combo` …
  - 전체 목록은 `game.js` 의 `demoOpenGame` 함수에 있어요.

새 화면을 만들었다면 `demoOpenGame` 에 `open=내화면` 을 추가하고, 필요하면 `app.js` 의 데모용 가짜 서버(`demoApi`, `demoGame`)에도 가짜 응답을 넣어 주세요.

---

## 3. 서버(SQL)까지 바꾸는 경우

새 데이터 저장, 보상·확률·제한 같은 규칙 변경은 서버 SQL이 필요해요.

### 3-1. 내 테스트 서버 만들기 (무료)
1. [supabase.com](https://supabase.com) 에서 새 프로젝트 만들기
2. **Authentication → Sign In / Providers → Email** 에서 **Confirm email 끄기**
   (앱이 닉네임 로그인을 위해 내부용 가짜 이메일로 가입하기 때문)
3. **SQL Editor** 에서 아래 순서대로 파일 내용을 붙여넣고 하나씩 Run
   `schema.sql` → `v2.sql` → `v3.sql` → … → **가장 큰 번호까지**
4. 내 컴퓨터의 `app.js` 에서 `SUPABASE_URL`, `SUPABASE_KEY` 를 **내 프로젝트 값**으로 바꿔서 테스트
   (Project Settings → API 의 Project URL 과 publishable/anon 키)

> ⚠️ 이 주소·키 변경은 **PR에 절대 넣지 마세요.** 커밋 전에 원래 값으로 되돌리세요.
> ⚠️ `service_role`(secret) 키는 어디에도 넣지 마세요. 앱에는 공개용(anon/publishable) 키만 써요.

### 3-2. SQL 파일 쓰는 규칙
- **새 번호 파일로 만들기**: 지금 가장 큰 번호가 `v22.sql` 이면 `v23.sql`.
  이미 있는 `vN.sql` 은 운영 서버에 실행된 기록이라 **고치지 마세요.**
- **여러 번 실행해도 안전하게**
  - `create or replace function`, `alter table ... add column if not exists`
  - `create table if not exists`, `insert ... on conflict do nothing`
  - 함수의 반환 형태를 바꿀 때만 `drop function if exists` 후 `create`
- **보안 규칙 (중요)**
  - 앱은 테이블을 직접 읽거나 쓰지 않아요. 모든 동작은 `security definer` 함수(RPC)로만 해요.
  - 새 함수에는 꼭 아래 두 줄을 붙여요.
    ```sql
    revoke execute on function public.내함수(인자타입) from public, anon;
    grant execute on function public.내함수(인자타입) to authenticated;
    ```
  - 함수 안에서 `auth.uid()` 로 본인 확인을 해요.
  - **앱이 보낸 값은 믿지 말고** 서버에서 다시 검사해요 (개수 상한, 잔액 부족, 권한 등).
- 파일 맨 위에 **무엇을 바꾸는지 한국어 주석**을 달아 주세요.

### 3-3. 코드와 SQL의 반영 순서 (깨지지 않게 만들기)
PR이 머지되면 앱 코드는 **1분 안에** 모든 사람에게 배포되지만, SQL은 저장소 주인이 **따로** 실행해요.
그래서 둘 사이에 시간 차이가 생겨도 앱이 깨지지 않게 만들어 주세요.

- 서버에 새 값이 **없어도** 앱이 멀쩡히 돌게: 예) `if ("ban_until" in w) { ... }`
- 기존 서버 함수를 **지우거나 이름·인자를 바꾸지 않기** (옛날 앱이 그 함수를 계속 부르고 있어요)
- PR 설명에 **"SQL 먼저 실행 필요" 여부**를 꼭 적어 주세요.

---

## 4. 꼭 지켜야 할 규칙

- **배틀 계산은 세 군데가 똑같아야 해요.**
  SQL(`battle_new` / `battle_step` / `battle_choose` / `battle_auto_idx`) · Python(`tools/battle_sim.py`) · JS(`battle.js`)
  하나를 바꾸면 셋 다 바꾸고 `python tools/parity_test.py` 로 결과가 같은지 확인해요.
  (이 테스트는 서버의 계산 함수만 호출하고 데이터는 남기지 않아요. 내 테스트 서버로 바꾸려면 파일 위쪽 `URL`, `KEY` 를 바꾸세요.)
- **패치노트**: 사용자에게 보이는 변화가 있으면 `notes.js` 의 `PATCH_NOTES` **맨 위**에 항목을 추가해요.
- **문구는 한국어**로, 친구들이 읽기 쉬운 말투로 써요.
- **상점·브랜드 이름, 실존 인물 사진, 출처를 모르는 이미지**는 넣지 않아요.
- **절대 커밋 금지**: `service_role` 키, DB 비밀번호, 개인 이메일·전화번호 등 개인정보.
- 외부 사이트로 데이터를 보내는 코드(`fetch("https://다른주소")` 등)는 이유를 PR에 꼭 설명해 주세요.

---

## 5. PR 보내기

1. 변경 사항 커밋 & 내 포크에 올리기
   ```bash
   git add .
   git commit -m "무엇을 왜 바꿨는지 한 줄"
   git push origin 기능-이름
   ```
2. GitHub의 내 포크 페이지에서 **Contribute → Open pull request**
3. PR 설명에 아래 내용을 적어 주세요.
   - **무엇을, 왜** 바꿨는지
   - **스크린샷** (데모 모드 화면이면 충분해요)
   - **SQL 포함 여부**: 없음 / `supabase/v23.sql` (먼저 실행 필요 여부)
   - **어떻게 테스트했는지**: 데모 모드 / 내 Supabase 테스트 서버

### ✅ PR 체크리스트
- [ ] 데모 모드에서 바뀐 화면을 확인했다
- [ ] `app.js` 의 `SUPABASE_URL` / `SUPABASE_KEY` 를 원래 값 그대로 두었다
- [ ] 비밀 키·개인정보를 넣지 않았다
- [ ] (SQL이 있다면) 새 번호 파일이고, 여러 번 실행해도 안전하다
- [ ] (SQL이 있다면) 내 테스트 서버에서 실행해 봤다
- [ ] (SQL이 있다면) SQL이 아직 실행되지 않아도 앱이 깨지지 않는다
- [ ] (배틀 계산을 바꿨다면) 세 군데를 모두 고치고 parity 테스트를 통과했다
- [ ] 사용자에게 보이는 변화라면 `notes.js` 패치노트를 추가했다

---

## 6. PR을 보낸 다음에는?

1. 저장소 주인이 코드를 검토해요. 수정 요청이 오면 같은 브랜치에 커밋을 더 올리면 PR에 자동으로 반영돼요.
2. **SQL이 있으면** 주인이 운영 서버에 먼저 실행해요.
3. 주인이 **머지**하면 약 1분 뒤 GitHub Pages로 자동 배포돼요.
4. 사용자들은 앱을 **다시 열거나 새로고침하면** 새 버전을 쓰게 돼요.
5. 문제가 생기면 주인이 PR을 **Revert**(되돌리기)할 수 있어요. 코드는 쉽게 되돌아가지만 **SQL은 되돌리기 어려우니** 특히 조심해 주세요.

궁금한 점은 PR이나 앱 게시판에 남겨 주세요. 고마워요! 🐉
