export function LoadingState({ label = "데이터를 불러오는 중입니다." }: { label?: string }) {
  return (
    <div className="state-box" role="status">
      <div className="spinner" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ title = "표시할 데이터가 없습니다.", description }: { title?: string; description?: string }) {
  return (
    <div className="state-box">
      <strong>{title}</strong>
      {description ? <span>{description}</span> : null}
    </div>
  );
}

export function ErrorState({ title = "오류가 발생했습니다.", error, onRetry }: { title?: string; error?: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "요청을 처리하지 못했습니다.";

  return (
    <div className="state-box error">
      <strong>{title}</strong>
      <span>{message}</span>
      {onRetry ? (
        <button className="secondary-button" onClick={onRetry}>
          재시도
        </button>
      ) : null}
    </div>
  );
}
