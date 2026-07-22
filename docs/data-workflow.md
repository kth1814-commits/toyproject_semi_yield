# 데이터 워크플로

## 1. 목적

이 문서는 반도체 수율 RAG 분석 시스템의 데이터 흐름을 정의한다. 범위는 웨이퍼 테스트 데이터 수집, Supabase 저장, 수율 위험 점수 계산, Pinecone 벡터 인덱싱, Gemini 기반 RAG 질의응답, 동기화 실패 재시도 및 정합성 유지까지 포함한다.

기준 데이터는 [dataset/semiconductor_yield_forecasting_data.csv](../dataset/semiconductor_yield_forecasting_data.csv)의 1,250개 웨이퍼 테스트 데이터이며, 1차 프로젝트의 [yield.pdf](../dataset/yield.pdf)와 [[yield-code].ipynb](../dataset/[yield-code].ipynb)는 위험 변수 선정과 RAG 문서 인덱싱의 초기 참고 자료로 사용한다.

## A. 웨이퍼 테스트 데이터 수집

### A-1. 입력 소스

초기 실습 단계의 입력 소스는 다음 두 유형을 지원한다.

| 소스 | 설명 | 처리 방식 |
| --- | --- | --- |
| Mock 데이터 | CSV 또는 고정 샘플 JSON 기반 데이터 | 개발/실습 환경에서 수동 업로드 또는 로컬 파일 기반 적재 |
| 외부 API | 향후 MES, 검사 시스템, 품질 시스템을 대체하는 Mock API | Edge Function이 주기적 또는 수동으로 호출 |

초기 구현에서는 실제 생산 시스템과 직접 연동하지 않는다. 외부 API는 실습용 Mock 또는 샘플 엔드포인트로 제한한다.

### A-2. 수집 대상 필드

| 그룹 | 필드 |
| --- | --- |
| 식별자 | `lot_id`, `wafer_id`, `process_date` |
| 제품/기술 | `product_type`, `technology_node` |
| 장비 | `etch_tool`, `litho_tool`, `deposition_tool`, `implant_tool` |
| 공정 변수 | `etch_rate`, `pressure`, `temperature`, `exposure_time`, `focus_offset`, `dose`, `deposition_rate`, `thickness_uniformity`, `implant_energy`, `tilt_angle` |
| 품질·전기 변수 | `critical_dimension`, `oxide_thickness`, `resistivity`, `vth`, `leakage_current`, `resistance` |
| 결함 변수 | `defect_count`, `defect_density` |
| 목표 변수 | `yield` |

### A-3. Supabase upsert 흐름

```mermaid
flowchart TD
  Source[Mock/외부 API]
  Edge[Edge Function<br/>ingest-wafer-data]
  Validate[스키마/타입/범위 검증]
  Upsert[Supabase upsert]
  DB[(wafer_measurements)]
  RunLog[(ingestion_runs)]
  Error[실패 상태 기록]

  Source --> Edge
  Edge --> Validate
  Validate -->|정상| Upsert
  Upsert --> DB
  Upsert --> RunLog
  Validate -->|실패| Error
  Error --> RunLog
```

`wafer_measurements` 테이블은 다음 UNIQUE 제약을 갖는다.

```sql
unique (lot_id, wafer_id, process_date)
```

동일한 Lot ID, 웨이퍼 ID, 날짜 조합이 다시 들어오면 기존 행을 갱신한다. upsert 시 `updated_at`, `source_run_id`, `data_quality_status`를 함께 갱신하여 재수집 이력을 추적한다.

### A-4. 수집 검증 규칙

| 검증 항목 | 규칙 |
| --- | --- |
| 식별자 | `lot_id`, `wafer_id`, `process_date`는 필수 |
| 날짜 | `process_date`는 날짜 형식이어야 함 |
| 수율 | `yield`는 0 이상 1 이하 |
| 결함 수 | `defect_count`는 0 이상 정수 |
| 결함 밀도 | `defect_density`는 0 이상 |
| 핵심 지표 | `critical_dimension`, `vth`, `defect_density`, `resistance` 누락 시 분석 제한 표시 |

## B. 수율 위험 점수 계산

### B-1. 계산 목적

수율 위험 점수는 공정 엔지니어와 YIE 담당자가 Lot/웨이퍼의 수율 저하 위험을 빠르게 비교하기 위한 규칙 기반 점수다. 초기 버전은 1차 프로젝트의 상관관계와 모델링 결과를 참고하여 주요 변수의 편차와 임계값 위반을 가중합으로 계산한다.

### B-2. 주요 변수 및 가중치

초기 가중치는 운영 검증 전 임시 기준이며, 데이터 검증 후 조정할 수 있다.

| 변수 | 예시 위험 신호 | 초기 가중치 |
| --- | --- | --- |
| 임계 치수 `critical_dimension` | 목표 범위 이탈 또는 Lot 평균 대비 큰 편차 | 0.25 |
| Vth `vth` | 허용 범위 이탈 | 0.20 |
| 결함 밀도 `defect_density` | 상위 분위수 또는 기준값 초과 | 0.20 |
| 저항 `resistance` | 기준 범위 이탈 | 0.10 |
| 산화막 두께 `oxide_thickness` | 목표 범위 이탈 | 0.10 |
| 누설 전류 `leakage_current` | 기준값 초과 | 0.05 |
| 공정 변수 편차 | 식각 속도, 압력, 온도, 노광 시간 등 Lot 내 편차 증가 | 0.10 |

### B-3. 계산 방식

각 변수별 위험 부분 점수는 0~100으로 정규화한다. 전체 위험 점수는 가중 평균으로 계산한다.

```text
risk_score =
  0.25 * cd_risk +
  0.20 * vth_risk +
  0.20 * defect_density_risk +
  0.10 * resistance_risk +
  0.10 * oxide_thickness_risk +
  0.05 * leakage_current_risk +
  0.10 * process_drift_risk
```

위험 등급은 다음 기준으로 표시한다.

| 점수 | 등급 | 의미 |
| --- | --- | --- |
| 0~39 | Low | 즉시 조치 필요성이 낮음 |
| 40~69 | Medium | 원인 후보 확인 및 모니터링 필요 |
| 70~100 | High | 수율 저하 가능성이 높아 우선 분석 필요 |

### B-4. Pass/Fail 리스크

초기 Pass/Fail 기준은 1차 프로젝트와 동일하게 수율 0.9 이상을 Pass 후보로 본다. 단, 1차 프로젝트에서 Pass 클래스 데이터 불균형이 확인되었으므로, 단순 정확도보다 Fail 위험 탐지와 Pass 재현율을 함께 본다.

| 항목 | 기준 |
| --- | --- |
| `yield >= 0.9` | Pass |
| `yield < 0.9` | Fail 또는 Fail Risk |
| 실제 수율 미확정 | 위험 점수와 핵심 지표 기반으로 Pass/Fail 리스크 표시 |

### B-5. 저장 결과

계산 결과는 `yield_risk_scores`에 저장한다.

| 컬럼 | 설명 |
| --- | --- |
| `lot_id`, `wafer_id`, `process_date` | 원천 데이터 식별자 |
| `risk_score` | 0~100 위험 점수 |
| `risk_level` | Low, Medium, High |
| `pass_fail_risk` | Pass, Fail Risk, Unknown |
| `reason_codes` | 위험에 기여한 변수 목록 |
| `data_quality_status` | Complete, Partial, Insufficient |
| `calculated_at` | 계산 시각 |

## C. 공정 수율 분석 문서의 Pinecone 벡터 인덱싱

### C-1. 인덱싱 대상

| 문서 유형 | 예시 | 용도 |
| --- | --- | --- |
| 1차 수율 분석 보고서 | `dataset/yield.pdf` | 1차 EDA, 모델링 결과, 변수 후보 검색 |
| 공정 매뉴얼 | 식각, 노광, 증착, 이온주입 점검 지침 | 원인 분석 및 대응 지침 검색 |
| 수율 저하 리포트 | 과거 Lot별 원인 분석 보고서 | 유사 사례 검색 |

### C-2. 인덱싱 흐름

```mermaid
flowchart TD
  Docs[PDF/Markdown/Manual]
  Extract[텍스트 추출]
  Chunk[문서 chunk 분할]
  Embed[임베딩 생성]
  Upsert[Pinecone upsert]
  Index[(Pinecone Index)]
  Meta[(document_index_jobs)]

  Docs --> Extract
  Extract --> Chunk
  Chunk --> Embed
  Embed --> Upsert
  Upsert --> Index
  Upsert --> Meta
```

### C-3. Chunk 메타데이터

Pinecone에는 검색 품질과 출처 표시를 위해 다음 메타데이터를 저장한다.

| 메타데이터 | 설명 |
| --- | --- |
| `document_id` | 문서 고유 ID |
| `document_type` | report, manual, guideline |
| `title` | 문서 제목 |
| `source_path` | 원본 파일 경로 또는 문서 URL |
| `page` | PDF 페이지 번호 |
| `chunk_index` | 문서 내 chunk 순서 |
| `lot_id` | 특정 Lot 리포트인 경우 |
| `process_area` | etch, lithography, deposition, implant 등 |
| `created_at` | 문서 생성 또는 인덱싱 시각 |

### C-4. 인덱싱 정합성

문서 인덱싱 상태는 `document_index_jobs`에 기록한다. 동일 문서가 갱신되면 `document_version` 또는 `content_hash`를 비교하여 변경된 chunk만 재인덱싱한다.

## D. RAG AI 질의응답

### D-1. 질문 유형 분류

Edge Function `rag-answer`는 사용자 질문을 다음 두 유형으로 분류한다.

| 질문 유형 | 예시 | 처리 방식 |
| --- | --- | --- |
| 수치 질문 | "LOT_0001의 평균 수율은?", "결함 밀도 상위 웨이퍼를 보여줘" | Supabase SQL 정형 조회 |
| 수율 저하 원인/사례 질문 | "CD 편차가 큰 경우의 과거 원인은?", "유사 수율 저하 사례와 대응 지침은?" | Pinecone 의미 검색 후 Gemini 통합 답변 |

질문이 두 유형을 모두 포함하면 Supabase 정형 조회 결과와 Pinecone 검색 결과를 함께 Gemini에 전달한다.

### D-2. 수치 질문 처리

```mermaid
flowchart TD
  Q[사용자 질문]
  Edge[rag-answer]
  Classify[질문 유형 분류]
  SQL[허용된 SQL 템플릿 선택]
  DB[(Supabase Postgres)]
  Answer[정형 답변 생성]

  Q --> Edge
  Edge --> Classify
  Classify --> SQL
  SQL --> DB
  DB --> Answer
```

수치 질문은 임의 SQL 생성 방식으로 처리하지 않는다. Edge Function은 사전에 정의된 쿼리 템플릿 중 하나를 선택하고, Lot ID, Wafer ID, 날짜, 지표명만 파라미터로 바인딩한다.

### D-3. 원인/사례 질문 처리

```mermaid
flowchart TD
  Q[사용자 질문 + 선택 컨텍스트]
  Edge[rag-answer]
  DB[(Supabase Postgres)]
  Pinecone[(Pinecone)]
  Prompt[Gemini 프롬프트 구성]
  Gemini[Gemini API]
  Response[근거 포함 답변]

  Q --> Edge
  Edge --> DB
  Edge --> Pinecone
  DB --> Prompt
  Pinecone --> Prompt
  Prompt --> Gemini
  Gemini --> Response
```

Gemini에 전달하는 컨텍스트는 다음으로 제한한다.

- 선택된 Lot ID, Wafer ID, 날짜
- 수율, 위험 점수, 위험 등급
- CD, Vth, 산화막 두께, 결함 수, 결함 밀도, 저항, 누설 전류
- Pinecone 검색 상위 문서 chunk
- 사용자 질문

불필요한 민감정보나 전체 원천 데이터는 전달하지 않는다.

### D-4. 답변 형식

RAG 답변은 다음 구조로 반환한다.

| 필드 | 설명 |
| --- | --- |
| `summary` | 핵심 답변 요약 |
| `likely_causes` | 수율 저하 원인 후보 |
| `evidence_metrics` | 근거가 된 수치 지표 |
| `similar_cases` | Pinecone에서 검색된 유사 사례 |
| `recommended_actions` | 점검 또는 대응 지침 |
| `limitations` | 데이터 결측, 검색 부족, 모델 한계 |
| `citations` | 참조 문서 제목, 페이지, chunk ID |

## E. 동기화 실패 재시도 및 정합성 유지 워크플로

### E-1. 실패 유형

| 실패 유형 | 예시 | 기록 위치 |
| --- | --- | --- |
| 데이터 수집 실패 | Mock/외부 API 응답 실패, CSV 파싱 실패 | `ingestion_runs` |
| 데이터 검증 실패 | 필수 식별자 누락, 수율 범위 오류 | `ingestion_runs`, 오류 상세 |
| upsert 실패 | UNIQUE 충돌 외 DB 오류, 타입 오류 | `ingestion_runs` |
| 위험 점수 계산 실패 | 핵심 지표 누락, 계산 로직 예외 | `yield_risk_scores`, `ingestion_runs` |
| 문서 인덱싱 실패 | PDF 텍스트 추출 실패, Pinecone upsert 실패 | `document_index_jobs` |
| RAG 실패 | Pinecone 검색 실패, Gemini 타임아웃 | `rag_query_logs` |

### E-2. 재시도 정책

| 작업 | 재시도 기준 | 최대 재시도 |
| --- | --- | --- |
| 데이터 수집 | 네트워크 오류, 일시적 외부 API 오류 | 3회 |
| Supabase upsert | 일시적 DB 오류 | 3회 |
| 위험 점수 계산 | 원천 데이터 존재 및 핵심 지표 충분 | 2회 |
| Pinecone 인덱싱 | 임베딩 또는 upsert 일시 실패 | 3회 |
| Gemini 답변 생성 | 타임아웃 또는 일시 오류 | 2회 |

재시도는 지수 백오프를 사용한다. 검증 실패처럼 입력 데이터 자체가 잘못된 경우 자동 재시도하지 않고 `failed_validation` 상태로 기록한다.

### E-3. 정합성 유지 원칙

- 원천 데이터는 `lot_id`, `wafer_id`, `process_date` UNIQUE 제약으로 중복을 방지한다.
- 위험 점수는 원천 데이터의 `updated_at`보다 오래된 경우 stale 상태로 표시한다.
- 문서 인덱싱은 `content_hash`를 기준으로 변경 여부를 판단한다.
- Pinecone 인덱싱 성공 후 `document_index_jobs.status = indexed`로 갱신한다.
- RAG 답변에는 사용된 위험 점수 계산 시각과 문서 인덱싱 시각을 함께 남긴다.
- 부분 실패가 발생하면 사용자는 "부분 데이터 기반 분석" 또는 "산출 불가" 상태를 볼 수 있어야 한다.

### E-4. 동기화 상태 전이

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> running
  running --> succeeded
  running --> retryable_failed
  running --> failed_validation
  retryable_failed --> running
  retryable_failed --> failed_permanent
  succeeded --> [*]
  failed_validation --> [*]
  failed_permanent --> [*]
```

### E-5. 운영 확인 항목

| 확인 항목 | 설명 |
| --- | --- |
| 수집 건수 | 원천 CSV 또는 Mock API의 기대 건수와 Supabase 적재 건수 비교 |
| 중복 건수 | UNIQUE 키 기준 중복 upsert 발생 여부 확인 |
| 결측률 | 핵심 지표 누락 비율 확인 |
| 위험 점수 stale 건수 | 원천 데이터 갱신 후 재계산되지 않은 건수 확인 |
| 인덱싱 실패 문서 | Pinecone upsert 실패 또는 chunk 누락 확인 |
| RAG 실패율 | Pinecone/Gemini 호출 실패 비율 확인 |

## 2. 데이터 흐름별 요구사항 연결

| 워크플로 | 관련 요구사항 |
| --- | --- |
| A. 웨이퍼 테스트 데이터 수집 | FR-01, FR-02, NFR-07 |
| B. 수율 위험 점수 계산 | FR-04, FR-05, FR-11, NFR-05 |
| C. Pinecone 벡터 인덱싱 | FR-07, FR-12, NFR-03 |
| D. RAG AI 질의응답 | FR-06, FR-08, FR-09, FR-20, NFR-01, NFR-08 |
| E. 동기화 실패 재시도 및 정합성 유지 | FR-10, FR-14, NFR-06 |
