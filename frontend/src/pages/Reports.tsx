import { useEffect, useMemo, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "../components/StateViews";
import { getDocuments, invokeOrMock, type DataSource } from "../lib/data";
import type { YieldDocument } from "../lib/types";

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
      setSelectedDocumentId((current) => current ?? result.data[0]?.id ?? null);
    } catch (nextError) {
      setError(nextError);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const selectedDocument = useMemo(
    () => documents.find((document) => document.id === selectedDocumentId) ?? documents[0] ?? null,
    [documents, selectedDocumentId],
  );

  const selectedDocumentUrl = useMemo(() => {
    if (!selectedDocument) return null;

    if (selectedDocument.source_uri) {
      return selectedDocument.source_uri;
    }

    if (selectedDocument.source_path?.toLowerCase().endsWith(".pdf")) {
      return `/${selectedDocument.source_path.replace(/^\/+/, "")}`;
    }

    if (selectedDocument.document_type === "yield_report") {
      return "/yield.pdf";
    }

    return null;
  }, [selectedDocument]);

  const selectedDocumentKind = useMemo(() => {
    if (!selectedDocument) return "unknown";
    if (selectedDocument.source_path?.toLowerCase().endsWith(".pdf")) return "pdf";
    if (selectedDocument.source_path?.toLowerCase().endsWith(".ipynb")) return "notebook";
    return selectedDocument.document_type;
  }, [selectedDocument]);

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
  if (documents.length === 0) {
    return (
      <EmptyState
        title="등록된 보고서가 없습니다."
        description="수율 분석 보고서나 공정 매뉴얼을 먼저 등록해 주세요."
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
          {documents.map((document) => {
            const isActive = document.id === selectedDocument?.id;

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
                    {document.source_path?.toLowerCase().endsWith(".ipynb") ? "Colab에서 보기" : "문서 보기"}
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
                  <p>이 항목은 Google Colab에서 파이썬 코드를 확인하는 용도입니다. 아래 버튼을 누르면 Colab에서 바로 열립니다.</p>
                  <a className="primary-button artifact-link" href={selectedDocumentUrl} target="_blank" rel="noreferrer">
                    Google Colab에서 코드 보기
                  </a>
                </div>
              ) : (
                <EmptyState title="미리보기를 표시할 수 없습니다." description="PDF 또는 연결된 문서 경로가 필요합니다." />
              )}
            </div>
          ) : (
            <EmptyState title="선택된 보고서가 없습니다." description="왼쪽 목록에서 보고서를 선택하세요." />
          )}
        </aside>
      </div>
    </section>
  );
}
