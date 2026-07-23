import { useEffect, useMemo, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "../components/StateViews";
import { getDocuments, invokeOrMock, type DataSource } from "../lib/data";
import { mockDocuments } from "../lib/mockData";
import type { YieldDocument } from "../lib/types";

const REPORT_ARTIFACTS = [
  {
    sourcePath: "yield.pdf",
    fallbackUrl: "/yield.pdf",
    kind: "pdf" as const,
  },
  {
    sourcePath: "yield-code.ipynb",
    fallbackUrl: "https://colab.research.google.com/drive/1cz92tfLeBK5IyVjmw56b85khFxSZeKMX?usp=drive_link",
    kind: "notebook" as const,
  },
];

function matchesArtifact(document: YieldDocument, sourcePath: string) {
  const sourcePathValue = document.source_path?.toLowerCase() ?? "";
  const sourceUriValue = document.source_uri?.toLowerCase() ?? "";
  return sourcePathValue === sourcePath || sourceUriValue.endsWith(sourcePath);
}

function getFallbackDocument(sourcePath: string) {
  return mockDocuments.find((document) => matchesArtifact(document, sourcePath)) ?? null;
}

function normalizeReportDocuments(documents: YieldDocument[]) {
  const normalized = REPORT_ARTIFACTS.map(({ sourcePath }) => {
    const fromDb = documents.find((document) => matchesArtifact(document, sourcePath));
    return fromDb ?? getFallbackDocument(sourcePath);
  }).filter((document): document is YieldDocument => document !== null);

  return normalized;
}

export default function Reports() {
  const [documents, setDocuments] = useState<YieldDocument[]>([]);
  const [source, setSource] = useState<DataSource>("mock");
  const [loading, setLoading] = useState(true);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await getDocuments();
      setDocuments(result.data);
      setSource(result.source);
    } catch (nextError) {
      setError(nextError);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const reportDocuments = useMemo(() => {
    const normalized = normalizeReportDocuments(documents);
    if (normalized.length > 0) return normalized;
    return normalizeReportDocuments(mockDocuments);
  }, [documents]);

  useEffect(() => {
    if (reportDocuments.length === 0) {
      setSelectedDocumentId(null);
      return;
    }

    const currentExists = reportDocuments.some((document) => document.id === selectedDocumentId);
    if (!currentExists) {
      setSelectedDocumentId(reportDocuments[0].id);
    }
  }, [reportDocuments, selectedDocumentId]);

  const selectedDocument = useMemo(
    () => reportDocuments.find((document) => document.id === selectedDocumentId) ?? reportDocuments[0] ?? null,
    [reportDocuments, selectedDocumentId],
  );

  const selectedDocumentKind = useMemo(() => {
    if (!selectedDocument) return "unknown";
    if (selectedDocument.source_path?.toLowerCase().endsWith(".pdf")) return "pdf";
    if (selectedDocument.source_path?.toLowerCase().endsWith(".ipynb")) return "notebook";
    return selectedDocument.document_type;
  }, [selectedDocument]);

  const selectedDocumentUrl = useMemo(() => {
    if (!selectedDocument) return null;

    if (selectedDocument.source_uri) {
      return selectedDocument.source_uri;
    }

    if (selectedDocumentKind === "pdf") {
      return "/yield.pdf";
    }

    if (selectedDocumentKind === "notebook") {
      return "https://colab.research.google.com/drive/1cz92tfLeBK5IyVjmw56b85khFxSZeKMX?usp=drive_link";
    }

    return null;
  }, [selectedDocument, selectedDocumentKind]);

  const syncDocument = async (documentId: string) => {
    setActiveAction(`sync:${documentId}`);
    setError(null);

    try {
      await invokeOrMock(
        "sync-yield-vectors",
        { action: "upsert", document_id: documentId, reindex: true },
        { indexedDocuments: [{ documentId, chunks: 8 }] },
      );
      await load();
    } catch (nextError) {
      setError(nextError);
    } finally {
      setActiveAction(null);
    }
  };

  const deleteDocumentVectors = async (documentId: string) => {
    setActiveAction(`delete:${documentId}`);
    setError(null);

    try {
      await invokeOrMock(
        "sync-yield-vectors",
        { action: "delete", document_id: documentId },
        { deletedDocuments: [{ documentId }] },
      );
      await load();
    } catch (nextError) {
      setError(nextError);
    } finally {
      setActiveAction(null);
    }
  };

  if (loading) return <LoadingState label="보고서 목록을 불러오는 중입니다." />;
  if (error) return <ErrorState error={error} onRetry={load} />;
  if (reportDocuments.length === 0) {
    return (
      <EmptyState
        title="표시할 보고서가 없습니다."
        description="PDF와 Colab 노트북 문서를 확인할 수 없습니다."
      />
    );
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Reports</p>
          <h1>수율 분석 보고서</h1>
        </div>
        <span className={`source-pill ${source}`}>{source === "mock" ? "Mock 데이터" : "Supabase 데이터"}</span>
      </header>

      <div className="reports-grid">
        <div className="document-list">
          {reportDocuments.map((document) => {
            const isActive = document.id === selectedDocument?.id;
            const isNotebook = document.source_path?.toLowerCase().endsWith(".ipynb") ?? false;

            return (
              <article className={`document-item ${isActive ? "active" : ""}`} key={document.id}>
                <button className="document-select" type="button" onClick={() => setSelectedDocumentId(document.id)}>
                  <div>
                    <div className="document-meta">
                      <span>{document.document_type}</span>
                      <span>{document.indexed_at ? "Indexed" : "Not indexed"}</span>
                    </div>
                    <h2>{document.title}</h2>
                    <p>{document.summary ?? "요약 정보가 없습니다."}</p>
                    <small>{document.source_path ?? document.source_uri ?? document.id}</small>
                  </div>
                </button>

                <div className="toolbar compact">
                  <button
                    className="secondary-button"
                    onClick={() => setSelectedDocumentId(document.id)}
                    disabled={activeAction !== null}
                  >
                    {isNotebook ? "Colab에서 보기" : "문서 보기"}
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => syncDocument(document.id)}
                    disabled={activeAction !== null}
                  >
                    {activeAction === `sync:${document.id}` ? "동기화 중" : "벡터 재동기화"}
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => deleteDocumentVectors(document.id)}
                    disabled={activeAction !== null}
                  >
                    {activeAction === `delete:${document.id}` ? "삭제 중" : "벡터 삭제"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <aside className="panel document-preview">
          <div className="panel-heading">
            <h2>보고서 미리보기</h2>
            <span>{selectedDocument?.indexed_at ? "Indexed" : "Not indexed"}</span>
          </div>

          {selectedDocument ? (
            <div className="preview-body">
              <div className="document-meta">
                <span>{selectedDocument.document_type}</span>
                <span>{selectedDocument.source_path ?? selectedDocument.id}</span>
              </div>
              <h3>{selectedDocument.title}</h3>
              <p>{selectedDocument.summary ?? "요약 정보가 없습니다."}</p>

              {selectedDocumentKind === "pdf" && selectedDocumentUrl ? (
                <iframe className="pdf-frame" src={selectedDocumentUrl} title={selectedDocument.title} />
              ) : selectedDocumentKind === "notebook" && selectedDocumentUrl ? (
                <div className="artifact-link-box">
                  <p>
                    이 파이썬 노트북은 Google Colab에서 열어 확인할 수 있습니다. 버튼을 누르면 Colab 미리보기로
                    이동합니다.
                  </p>
                  <a className="primary-button artifact-link" href={selectedDocumentUrl} target="_blank" rel="noreferrer">
                    Google Colab에서 코드 보기
                  </a>
                </div>
              ) : (
                <EmptyState
                  title="미리보기를 표시할 수 없습니다."
                  description="PDF 또는 Colab 링크가 필요합니다."
                />
              )}
            </div>
          ) : (
            <EmptyState title="선택된 보고서가 없습니다." description="왼쪽 목록에서 문서를 선택해 주세요." />
          )}
        </aside>
      </div>
    </section>
  );
}
