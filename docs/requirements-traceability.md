# 요구사항 추적표

## 상태 정의

| 상태 | 의미 |
| --- | --- |
| 계획 | 요구사항이 정의되었으나 구현 전이다. |
| 설계 | 설계 문서 또는 구현 접근이 정리된 상태다. |
| 구현 중 | 코드 또는 설정 작업이 진행 중이다. |
| 구현 완료 | 주요 구현물이 작성되었으나 검증이 남아 있다. |
| 검증 완료 | 테스트 또는 리뷰를 통해 요구사항 충족을 확인했다. |
| 제외 | 의도적으로 구현 범위에서 제외한다. |

## 요구사항 추적 매트릭스

| ID | 요구사항 요약 | 설계 문서 | 구현 단계 | 주요 구현물 | 테스트/검증 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| FR-01 | 웨이퍼 공정 데이터 저장 | [PRD.md](./PRD.md), [problem-definition.md](./problem-definition.md), [semiconductor_yield_forecasting_data.csv](../dataset/semiconductor_yield_forecasting_data.csv) | 데이터 모델링, Supabase 테이블 생성, 샘플 데이터 적재 | Supabase `wafers`, `process_metrics`, `quality_metrics`, `defect_metrics` 테이블 | 1,250개 레코드, 28개 원천 컬럼, 필수 컬럼, 타입 검증 | 계획 |
| FR-02 | 웨이퍼 공정 데이터 조회 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 조회 API/쿼리 작성, 화면 연동 | Lot/웨이퍼 조회 쿼리, 조회 화면 | Lot ID, Wafer ID, 수율 범위 필터 테스트 | 계획 |
| FR-03 | 공정/품질 수치 조회 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md), [[yield-code].ipynb](../dataset/[yield-code].ipynb) | 1차 한글 컬럼 매핑 반영, 지표 필드 매핑, 테이블/상세 화면 구현 | CD, Vth, 산화막 두께, 저항률, 결함 수, 결함 밀도, 수율, Pass/Fail 표시 컴포넌트 | DB 값과 화면 표시값 비교 | 계획 |
| FR-04 | 규칙 기반 수율 위험 점수 산출 | [PRD.md](./PRD.md), [problem-definition.md](./problem-definition.md), [yield.pdf](../dataset/yield.pdf), [[yield-code].ipynb](../dataset/[yield-code].ipynb) | 1차 상관관계/모델 변수 후보 기반 위험 점수 규칙 정의, 계산 함수 구현 | `calculateYieldRiskScore` 또는 Edge Function 위험 산출 로직 | 기준 입력값별 기대 점수 단위 테스트 | 계획 |
| FR-05 | Pass/Fail 리스크 표시 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 점수 구간 정의, 위험 등급 UI 구현 | 위험 등급 배지, Pass/Fail 리스크 표시 영역 | 점수 구간별 등급 매핑 테스트 | 계획 |
| FR-06 | AI RAG 원인 분석 답변 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md), [yield.pdf](../dataset/yield.pdf) | RAG 요청/응답 계약 정의, 질의 UI 구현 | AI 질의 패널, RAG 응답 표시 컴포넌트 | 테스트 질문 응답 및 참조 문서 포함 여부 확인 | 계획 |
| FR-07 | Pinecone 검색 연동 | [PRD.md](./PRD.md), [yield.pdf](../dataset/yield.pdf) | 1차 보고서 및 매뉴얼 임베딩, 인덱스 생성, 검색 함수 작성 | Pinecone 인덱스, Edge Function 검색 호출 | `yield.pdf` 기반 기대 문서 ID가 상위 검색 결과에 포함되는지 확인 | 계획 |
| FR-08 | Gemini 답변 생성 연동 | [PRD.md](./PRD.md) | 프롬프트 템플릿 작성, 응답 스키마 정의 | Edge Function Gemini 호출 로직, 프롬프트 템플릿 | 모의 검색 결과 기반 응답 형식 검증 | 계획 |
| FR-09 | Edge Functions 보안 중계 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 서버리스 함수 구성, 환경 변수 설정, 클라이언트 호출 분리 | `rag-answer` Edge Function, `risk-score` Edge Function | 브라우저 번들 및 네트워크 요청 키 노출 검사 | 계획 |
| FR-10 | 데이터 수집 실패 흐름 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 오류 상태 정의, 재시도 UI 구현 | 오류 배너, 부분 데이터 상태, 재시도 버튼 | 실패 응답 모킹 테스트 | 계획 |
| FR-11 | 위험 원인 후보 표시 | [PRD.md](./PRD.md) | 위험 점수 기여 지표 계산, UI 표시 | 원인 후보 목록, 지표별 근거 영역 | 임계값 초과 지표 표시 테스트 | 계획 |
| FR-12 | 유사 사례 요약 표시 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | Pinecone 메타데이터 매핑, 출처 표시 | 유사 사례 카드, 참조 문서 링크/요약 | 검색 결과 메타데이터 표시 확인 | 계획 |
| FR-13 | Lot/웨이퍼 필터링 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 필터 조건 정의, 쿼리 파라미터 연동 | 필터 바, Supabase 조회 조건 | 필터 조합별 결과 건수 검증 | 계획 |
| FR-14 | 분석 신뢰도 표시 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 결측률/검색 결과 기준 정의, UI 구현 | 신뢰도 상태 표시, 경고 메시지 | 결측 및 검색 결과 없음 케이스 테스트 | 계획 |
| FR-15 | 분석 결과 내보내기 | [PRD.md](./PRD.md) | 내보내기 포맷 정의, 파일 생성 구현 | CSV/Markdown 내보내기 기능 | 내보낸 값과 화면 값 비교 | 계획 |
| FR-16 | 즐겨찾기 또는 메모 | [PRD.md](./PRD.md) | 메모 데이터 모델, 저장/수정 UI 구현 | Supabase `analysis_notes` 테이블, 메모 패널 | 메모 저장, 조회, 수정 테스트 | 계획 |
| FR-17 | 위험 추세 시각화 | [PRD.md](./PRD.md) | 차트 지표 정의, 시각화 구현 | Lot별 위험 점수 차트, 결함 밀도 분포 차트 | 차트 값 매핑 및 반응형 표시 확인 | 계획 |
| FR-18 | 실시간 장비 제어 제외 | [PRD.md](./PRD.md), [problem-definition.md](./problem-definition.md) | 제외 범위 명시 | 해당 구현물 없음 | 장비 제어 API 부재 확인 | 제외 |
| FR-19 | 자동 레시피 변경 제외 | [PRD.md](./PRD.md), [problem-definition.md](./problem-definition.md) | 제외 범위 명시 | 해당 구현물 없음 | 레시피 변경 기능 부재 확인 | 제외 |
| FR-20 | 브라우저 직접 AI 호출 제외 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 호출 경로 분리 설계, 클라이언트 키 제거 | Edge Functions 경유 RAG 호출, 클라이언트 제한 설정 | 브라우저 번들 및 네트워크 요청 검사 | 계획 |
| FR-21 | 독립 FastAPI 백엔드 제외 | [PRD.md](./PRD.md), [problem-definition.md](./problem-definition.md) | Edge Functions 중심 설계 | FastAPI 앱 없음, Edge Functions 사용 | 저장소 구조 및 실행 스크립트 검토 | 제외 |
| NFR-01 | API 키 보안 | [PRD.md](./PRD.md) | 서버 환경 변수 설정, 브라우저 노출 방지 | Edge Function secrets, 클라이언트 환경 변수 정책 | 빌드 산출물 및 네트워크 요청 검사 | 계획 |
| NFR-02 | 기본 조회 응답성 | [PRD.md](./PRD.md) | 인덱스/쿼리 최적화, 페이지네이션 | Supabase 인덱스, 페이지 단위 조회 | 1,250개 웨이퍼 기준 3초 이내 조회 측정 | 계획 |
| NFR-03 | RAG 응답 시간 | [PRD.md](./PRD.md) | 검색 top-k 제한, 프롬프트 크기 제한 | Pinecone 검색 옵션, Gemini 프롬프트 템플릿 | 대표 질문 평균/최대 응답 시간 측정 | 계획 |
| NFR-04 | 추적 가능성 | [PRD.md](./PRD.md), [requirements-traceability.md](./requirements-traceability.md) | 요구사항 ID 관리, 테스트 연결 | 요구사항 추적표 | 요구사항별 설계/구현/테스트 링크 검토 | 설계 |
| NFR-05 | 설명 가능성 | [PRD.md](./PRD.md) | 위험 점수 근거 규칙 정의, UI 반영 | 지표별 기여도/근거 표시 | 위험 점수 근거 누락 여부 확인 | 계획 |
| NFR-06 | 오류 복원력 | [PRD.md](./PRD.md), [user-flow.md](./user-flow.md) | 오류 유형 정의, 재시도 흐름 구현 | 오류 상태 컴포넌트, 재시도 로직 | 조회/검색/AI 실패 모킹 테스트 | 계획 |
| NFR-07 | 데이터 무결성 | [PRD.md](./PRD.md) | 필수 컬럼, 타입, 범위 제약 정의 | Supabase 제약 조건, 데이터 적재 검증 스크립트 | 적재 검증 결과 확인 | 계획 |
| NFR-08 | 민감정보 최소화 | [PRD.md](./PRD.md) | RAG 요청 페이로드 최소화 | Edge Function 요청 스키마 | 요청 페이로드 샘플 리뷰 | 계획 |

## 구현 단계별 요구사항 묶음

| 구현 단계 | 포함 요구사항 | 산출물 | 완료 기준 |
| --- | --- | --- | --- |
| 1. 데이터 기반 구성 | FR-01, FR-02, FR-03, FR-13, NFR-02, NFR-07 | Supabase 테이블, 1차 CSV 데이터 적재, 조회 화면 | 1,250개 웨이퍼 데이터 조회와 필터링이 정상 동작한다. |
| 2. 위험 점수 분석 | FR-04, FR-05, FR-11, FR-14, NFR-05 | 1차 EDA/모델링 결과 기반 위험 점수 계산 로직, 위험 등급 UI, 원인 후보 표시 | 규칙 기반 점수와 근거 지표가 함께 표시된다. |
| 3. RAG 질의 | FR-06, FR-07, FR-08, FR-09, FR-12, FR-20, NFR-01, NFR-03, NFR-08 | 1차 PDF 및 매뉴얼 Pinecone 인덱스, Edge Functions, Gemini 호출, AI 답변 UI | 브라우저 키 노출 없이 근거 문서 기반 답변을 제공한다. |
| 4. 실패 대응 | FR-10, NFR-06 | 오류 상태, 부분 데이터 안내, 재시도 흐름 | 조회/검색/AI 실패 상황에서 사용자가 다음 조치를 알 수 있다. |
| 5. 확장 기능 | FR-15, FR-16, FR-17 | 내보내기, 메모, 시각화 | 우선순위에 따라 선택 구현한다. |
| 6. 제외 범위 관리 | FR-18, FR-19, FR-21 | 제외 범위 문서화 | 장비 제어, 자동 레시피 변경, FastAPI 백엔드가 구현되지 않는다. |

## 테스트 계획 요약

| 테스트 유형 | 대상 요구사항 | 검증 내용 |
| --- | --- | --- |
| 데이터 적재 검증 | FR-01, NFR-07 | 1,250개 웨이퍼 데이터 적재, 필수 컬럼, 타입, 범위 확인 |
| 조회/필터 테스트 | FR-02, FR-03, FR-13, NFR-02 | Lot/웨이퍼 조회, 공정 수치 표시, 필터 결과 검증 |
| 위험 점수 단위 테스트 | FR-04, FR-05, FR-11, NFR-05 | 규칙 기반 점수, 등급 매핑, 원인 후보 표시 검증 |
| RAG 통합 테스트 | FR-06, FR-07, FR-08, FR-12, NFR-03 | Pinecone 검색 결과와 Gemini 답변 품질 및 응답 시간 확인 |
| 보안 검증 | FR-09, FR-20, NFR-01, NFR-08 | 브라우저 API 키 미노출, Edge Functions 경유 여부, 요청 페이로드 최소화 확인 |
| 오류 처리 테스트 | FR-10, FR-14, NFR-06 | 데이터 수집 실패, 검색 실패, AI 호출 실패, 재시도 흐름 확인 |
| 범위 검토 | FR-18, FR-19, FR-21 | 장비 제어, 자동 레시피 변경, FastAPI 백엔드 부재 확인 |

## 현재 상태 요약

현재 단계는 기획 및 요구사항 정의 단계다. 모든 Must 요구사항은 구현 전 "계획" 상태이며, 제외 범위로 정의된 항목은 "제외" 상태로 관리한다. 이후 구현이 진행되면 각 요구사항의 상태를 "설계", "구현 중", "구현 완료", "검증 완료" 순서로 갱신한다.
