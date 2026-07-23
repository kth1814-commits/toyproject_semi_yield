# 시스템 아키텍처

## 1. 목적

이 문서는 "반도체 수율 RAG 분석 시스템"의 주요 구성 요소와 보안 경계를 정의한다. 시스템은 React 프론트엔드, Supabase Postgres, Supabase Edge Functions, Pinecone, Gemini API로 구성되며, 브라우저가 Pinecone 또는 Gemini를 직접 호출하지 않는 것을 핵심 원칙으로 한다.

본 설계는 [PRD.md](./PRD.md)의 `FR-01~FR-10`, `FR-20`, `FR-21`, `NFR-01`, `NFR-06`, `NFR-08`을 기준으로 한다.

## 2. 전체 연결 구조

```mermaid
flowchart LR
  User[사용자<br/>공정 엔지니어 / YIE 담당자]
  React[React Frontend<br/>조회, 시각화, 질의 입력]
  SupabaseClient[Supabase Client<br/>허용된 DB 조회]
  Postgres[(Supabase Postgres<br/>웨이퍼 공정/품질/결함 데이터)]
  Edge[Supabase Edge Functions<br/>보안 중계 및 서버리스 로직]
  Pinecone[(Pinecone<br/>수율 보고서/매뉴얼 벡터 인덱스)]
  Gemini[Gemini API<br/>RAG 답변 생성]

  User --> React
  React --> SupabaseClient
  SupabaseClient --> Postgres
  React --> Edge
  Edge --> Postgres
  Edge --> Pinecone
  Edge --> Gemini
  Gemini --> Edge
  Pinecone --> Edge
  Postgres --> Edge
  Edge --> React
  Postgres --> SupabaseClient
  SupabaseClient --> React
```

## 3. 구성 요소별 책임

| 구성 요소 | 책임 | 접근 가능한 데이터/비밀 |
| --- | --- | --- |
| React Frontend | Lot/웨이퍼 조회 화면, 지표 시각화, 위험 점수 표시, AI 질의 입력, 결과 표시 | 공개 가능한 Supabase 설정값, 사용자 세션, 화면 표시 데이터 |
| Supabase Postgres | 1,250개 웨이퍼 기준 데이터, 위험 점수, 동기화 상태, 질의 로그 저장 | 웨이퍼 공정/품질/결함 데이터, RLS 정책 적용 데이터 |
| Supabase Edge Functions | 데이터 upsert, 위험 점수 계산, RAG 라우팅, Pinecone 검색, Gemini 호출, 재시도 처리 | Supabase service role key, Pinecone API key, Gemini API key |
| Pinecone | 수율 분석 보고서, 1차 프로젝트 PDF, 공정 매뉴얼, 대응 지침의 벡터 검색 | 문서 임베딩, 문서 메타데이터 |
| Gemini API | 검색 결과와 웨이퍼 컨텍스트를 기반으로 원인 분석 및 대응 답변 생성 | Edge Functions가 전달한 최소 컨텍스트 |

## 4. 브라우저 직접 호출 금지 원칙

브라우저는 다음 외부 서비스를 직접 호출하지 않는다.

- Pinecone API
- Gemini API
- API 키가 필요한 임베딩 생성 API
- Supabase service role 권한이 필요한 데이터 변경 API

React 프론트엔드는 다음 요청만 수행한다.

- Supabase RLS 정책으로 허용된 읽기 요청
- Edge Functions에 대한 HTTPS 요청
- 사용자 세션 기반의 제한된 데이터 조회

Pinecone 검색, Gemini 답변 생성, service role 권한이 필요한 upsert는 반드시 Edge Functions에서 수행한다.

## 5. 주요 런타임 흐름

### 5.1 Lot/웨이퍼 조회

1. 사용자가 React 화면에서 Lot ID, Wafer ID, 날짜, 수율 구간을 선택한다.
2. React는 Supabase Client를 통해 RLS가 허용한 조회 쿼리를 실행한다.
3. Supabase Postgres는 웨이퍼 공정·품질·결함 데이터를 반환한다.
4. React는 수율, CD, Vth, 결함 밀도, 저항, Pass/Fail 리스크를 표시한다.

단순 조회는 RLS 정책으로 통제 가능한 범위에서 직접 Supabase Client를 사용할 수 있다. 복잡한 집계 또는 service role 권한이 필요한 처리는 Edge Functions를 사용한다.

### 5.2 수율 위험 점수 계산

1. React가 선택된 Lot/웨이퍼 정보를 Edge Function `calculate-risk-score`에 전달한다.
2. Edge Function은 Supabase에서 필요한 지표를 조회한다.
3. CD, Vth, 산화막 두께, 결함 수, 결함 밀도, 저항, 누설 전류 등 주요 변수에 가중치를 적용한다.
4. 위험 점수, 위험 등급, 기여 지표, 데이터 완전성 상태를 계산한다.
5. 결과를 Supabase에 저장하거나 React에 반환한다.

초기 버전은 규칙 기반 계산을 사용한다. 1차 프로젝트의 회귀/분류 모델 결과는 변수 선정과 가중치 초기값 설계의 참고 자료로 사용한다.

### 5.3 RAG 질의응답

1. 사용자가 React에서 선택된 Lot/웨이퍼 컨텍스트와 질문을 입력한다.
2. React는 Edge Function `rag-answer`에 질문과 최소 컨텍스트만 전달한다.
3. Edge Function은 질문 유형을 분류한다.
4. 수치 조회 질문이면 Supabase SQL 기반 정형 조회를 수행한다.
5. 원인 분석, 유사 사례, 대응 지침 질문이면 Pinecone 의미 검색을 수행한다.
6. Edge Function은 Supabase 수치 컨텍스트와 Pinecone 검색 결과를 Gemini에 전달한다.
7. Gemini 답변, 참조 문서, 근거 지표가 React 화면에 표시된다.

## 6. Supabase Postgres 설계 개요

### 6.1 주요 테이블

| 테이블 | 목적 | 주요 컬럼 |
| --- | --- | --- |
| `wafer_measurements` | 웨이퍼 단위 원천 공정·품질·결함 데이터 | `lot_id`, `wafer_id`, `process_date`, `product_type`, `technology_node`, 공정 변수, 품질 변수, 결함 변수, `yield` |
| `yield_risk_scores` | 위험 점수 및 기여 지표 저장 | `lot_id`, `wafer_id`, `process_date`, `risk_score`, `risk_level`, `pass_fail_risk`, `reason_codes`, `calculated_at` |
| `ingestion_runs` | 데이터 수집 실행 상태 | `run_id`, `source_type`, `status`, `started_at`, `finished_at`, `error_message` |
| `document_index_jobs` | Pinecone 인덱싱 작업 상태 | `job_id`, `document_id`, `status`, `chunk_count`, `indexed_at`, `error_message` |
| `rag_query_logs` | AI 질의 이력 및 감사 로그 | `query_id`, `user_id`, `lot_id`, `wafer_id`, `query_type`, `status`, `created_at` |

### 6.2 UNIQUE 제약

웨이퍼 원천 데이터는 중복 적재를 막기 위해 다음 제약을 둔다.

```sql
unique (lot_id, wafer_id, process_date)
```

동일 Lot/웨이퍼/날짜 데이터가 다시 들어오면 insert가 아니라 upsert로 처리한다.

## 7. Secrets 관리

민감 정보는 브라우저 번들에 포함하지 않는다.

| Secret | 저장 위치 | 사용 주체 |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Function Secret | Edge Functions |
| `PINECONE_API_KEY` | Supabase Edge Function Secret | Edge Functions |
| `PINECONE_INDEX_NAME` | Supabase Edge Function Secret 또는 서버 환경 변수 | Edge Functions |
| `GEMINI_API_KEY` | Supabase Edge Function Secret | Edge Functions |
| `GEMINI_MODEL` | 서버 환경 변수 | Edge Functions |
| `GEMINI_EMBEDDING_MODEL` | 서버 환경 변수 | Edge Functions |
| `GEMINI_EMBEDDING_DIMENSION` | 서버 환경 변수 | Edge Functions |

React에서 사용할 수 있는 값은 공개 가능한 Supabase URL과 anon key로 제한한다. anon key는 RLS 정책과 함께 사용해야 하며, service role key를 대체하지 않는다.

## 8. RLS 및 보안 구조

### 8.1 RLS 원칙

- Supabase Postgres의 사용자 접근 테이블에는 RLS를 활성화한다.
- React에서 직접 조회하는 테이블은 읽기 정책을 명시적으로 정의한다.
- 데이터 변경, upsert, 인덱싱 상태 변경, RAG 로그 저장은 Edge Functions에서 수행한다.
- Edge Functions는 service role 권한 사용 시 입력 검증과 감사 로그를 남긴다.

### 8.2 권한 정책 예시

| 데이터 | React 직접 접근 | Edge Functions 접근 | 정책 |
| --- | --- | --- | --- |
| 웨이퍼 조회 데이터 | 허용 가능 | 허용 | 인증 사용자 또는 실습용 공개 읽기 정책으로 제한 |
| 위험 점수 | 허용 가능 | 허용 | 읽기는 허용, 계산/갱신은 Edge Functions만 수행 |
| 수집 실행 상태 | 제한 읽기 | 허용 | 운영 상태 확인용 읽기만 허용 |
| RAG 질의 로그 | 본인 로그만 허용 | 허용 | `user_id = auth.uid()` 기준 정책 |
| Secrets | 금지 | 허용 | Edge Functions 환경에서만 접근 |

### 8.3 입력 검증

Edge Functions는 다음 값을 검증한다.

- `lot_id`, `wafer_id`, `process_date` 형식
- 질의 길이와 허용 문자
- 수치 필터 범위
- RAG 요청의 컨텍스트 크기
- SQL 조회 요청의 허용된 질의 유형

사용자 입력으로 임의 SQL을 생성하지 않는다. 수치 질문은 사전에 정의된 쿼리 템플릿과 파라미터 바인딩으로 처리한다.

## 9. Edge Functions 목록

| Function | 목적 | 호출 주체 |
| --- | --- | --- |
| `ingest-wafer-data` | Mock/외부 API 데이터를 Supabase에 upsert | 관리자, 예약 작업, 수동 실행 |
| `calculate-risk-score` | Lot/웨이퍼별 위험 점수 계산 및 저장 | React, 예약 작업 |
| `index-documents` | 수율 분석 문서와 매뉴얼을 chunking 후 Pinecone에 인덱싱 | 관리자, 배치 작업 |
| `rag-answer` | 질문 분류, Supabase 정형 조회, Pinecone 검색, Gemini 답변 생성 | React |
| `retry-sync-job` | 실패한 수집/인덱싱/RAG 관련 작업 재시도 | 관리자, 운영 UI |

## 10. 장애 및 보안 대응

| 상황 | 처리 |
| --- | --- |
| Supabase 조회 실패 | React에 데이터 조회 실패와 재시도 버튼 표시 |
| 데이터 결측 | 위험 점수 신뢰도 하락 표시, 핵심 지표 부족 시 산출 불가 처리 |
| Pinecone 검색 실패 | RAG 답변 대신 검색 실패 상태와 재시도 안내 표시 |
| Gemini 호출 실패 | 검색 결과 요약만 제공하거나 AI 답변 실패 상태 표시 |
| Edge Function 타임아웃 | 재시도 가능 상태로 기록하고 사용자에게 지연 안내 |
| 권한 없는 접근 | RLS 또는 Edge Function 인증 검사에서 차단하고 감사 로그 기록 |

## 11. 제외 아키텍처

다음 구조는 사용하지 않는다.

- React에서 Pinecone API 직접 호출
- React에서 Gemini API 직접 호출
- React 번들 또는 `.env` 공개 변수에 AI API 키 포함
- 독립 FastAPI 백엔드 서버
- 실시간 장비 제어 또는 자동 레시피 변경 모듈
