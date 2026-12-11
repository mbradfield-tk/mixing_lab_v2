import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { menuIcon, navItem } from "../nav";

export function Card({ title, id, children }: { title?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <section className="card" id={id}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

export function MenuIcon({ pageKey, size = "1.1em" }: { pageKey: string; size?: string }) {
  return <img className="menu-icon" src={menuIcon(pageKey)} alt="" style={{ height: size }} />;
}

/** Link to a page: in-app when it has been migrated, otherwise to the Taipy app. */
export function PageLink({ pageKey, children }: { pageKey: string; children?: ReactNode }) {
  const item = navItem(pageKey);
  const label = children ?? item.label;
  return <Link to={item.path}>{label}</Link>;
}

export function PageTitle({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  return (
    <h1 className="page-title">
      <MenuIcon pageKey={pageKey} size="72px" />
      {children}
    </h1>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return <p className="error-note">⚠️ {message}</p>;
}

/** Live status of an auto-updating page: what the inputs still need, what failed (with Retry), or "Updating…". */
export function ComputeStatus({
  inputError,
  error,
  pending,
  onRetry,
}: {
  inputError?: string | null;
  error?: string | null;
  pending?: boolean;
  onRetry?: () => void;
}) {
  return (
    <div className="va-compute-status" aria-live="polite">
      {inputError ? (
        <p className="stale-note">⚠️ {inputError}</p>
      ) : error ? (
        <>
          <ErrorNote error={new Error(error)} />
          {onRetry && (
            <button type="button" onClick={onRetry}>
              Retry
            </button>
          )}
        </>
      ) : pending ? (
        <p className="muted">Updating results…</p>
      ) : null}
    </div>
  );
}
