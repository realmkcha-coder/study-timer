# 공부 타이머

공부몬(드래곤)을 키우고 친구와 공부 기록을 나누는 타이머 웹앱.

- 앱 주소: https://realmkcha-coder.github.io/study-timer/
- 폰: 주소를 열고 **홈 화면에 추가** / PC: Chrome·Edge 주소창의 **설치** 아이콘

## 기능
- 시작/정지 타이머 (서버 시간 기준, 폰 화면이 꺼져도 정확)
- 집중깨기 카운트
- 공부몬: 오늘 공부 30분마다 1레벨, 10레벨 최종진화
- 집중요괴: 누적 집중깨기 100회마다 1레벨
- 월별/연도별 기록 그래프
- 친구 코드로 친구 추가, 친구 기록·캐릭터 보기

## 구조
- `index.html`, `style.css`, `app.js`, `draw.js` — 웹앱 (빌드 과정 없음)
- `supabase/schema.sql` — 데이터베이스 설정 (Supabase SQL Editor에서 실행)
- 로컬 미리보기: `index.html?demo` (서버 없이 가짜 데이터)
