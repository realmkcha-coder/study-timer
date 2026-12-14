# 공부 타이머

공부몬(드래곤)을 키우고, 공부해서 모은 파이트권으로 친구와 몬스터 배틀을 하는 타이머 웹앱.

- 앱 주소: https://realmkcha-coder.github.io/study-timer/
- 폰: 주소를 열고 **홈 화면에 추가** / PC: Chrome·Edge 주소창의 **설치** 아이콘

## 기능
- 닉네임 + 숫자 비밀번호 6자리 로그인, 자기소개
- 시작/정지 타이머 (서버 시간 기준, 폰 화면이 꺼져도 정확), 집중깨기 카운트
- 공부몬(오늘 30분마다 1레벨, 10레벨 최종진화), 집중요괴(누적 100회마다 1레벨)
- 월별/연도별 기록 그래프, 친구 코드·친구 신청
- 도감: 18타입 중 하나 + 스탯 1000포인트 배분, 최대 50마리
- 배틀: 파이트권으로 도전 → 수락하면 서버가 3대3 자동 배틀 계산 → 2~3분 연출
- 파이트권: 처음 10장 + 매일 공부 30분당 10장, 집중깨기 100회당 1장
- 랭킹(전체 공개 전적), 건의 게시판(신고 5회 자동 삭제), 패치노트 공지 배너

## 구조
- `index.html`, `style.css`, `app.js`, `draw.js`, `battle.js`, `game.js`, `notes.js` — 웹앱 (빌드 과정 없음)
- `notes.js` — 패치노트. 업데이트할 때 맨 위에 추가
- `supabase/schema.sql` → `supabase/v2.sql` 순서로 Supabase SQL Editor에서 실행
- `tools/battle_sim.py` — 배틀 엔진 밸런스 시뮬레이션 (서버 `battle_sim` 과 같은 계산)
- 로컬 미리보기: `index.html?demo&open=dex|create|arena|battle|board|post|profile|menu|notes`

## 기여하기
포크해서 고치고 PR을 보내려면 [CONTRIBUTING.md](CONTRIBUTING.md) 를 먼저 읽어 주세요.
