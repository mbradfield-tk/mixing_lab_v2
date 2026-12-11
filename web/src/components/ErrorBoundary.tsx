import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Keeps the navigation usable when a page throws while rendering (or a page chunk fails to
 * load after the app was rebuilt). ``resetKey`` — the route — clears the error on navigation.
 */
export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page failed to render", error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" role="alert">
        <h2>This page could not be displayed</h2>
        <p className="error-note">⚠️ {this.state.error.message}</p>
        <p>
          Reload to try again. If the app was just updated, a reload also fetches the new version. Use “Reset page” after
          reloading if an imported case file caused the problem.
        </p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
