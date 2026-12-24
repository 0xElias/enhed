import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { frontend_fehler_loggen } from "../lib/tauri";

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  quelle?: string;
}

interface ErrorBoundaryState {
  hatFehler: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hatFehler: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hatFehler: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    const quelle = this.props.quelle ?? "ansicht";
    const typ = `${error.name || "Error"}: ${error.message || "Unbekannter Fehler"}`;
    void frontend_fehler_loggen(quelle, typ);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hatFehler && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hatFehler: false });
    }
  }

  private handleReload = () => {
    this.setState({ hatFehler: false });
  };

  render(): ReactNode {
    if (!this.state.hatFehler) {
      return this.props.children;
    }

    return (
      <div className="surface-panel p-7 max-w-xl space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Ansicht konnte nicht dargestellt werden
            </h2>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Beim Laden dieser Ansicht ist ein unerwarteter Fehler aufgetreten.
              Ihre gespeicherten Daten in der Datenbank sind davon unberührt.
            </p>
          </div>
        </div>

        <div>
          <button
            type="button"
            onClick={this.handleReload}
            className="btn-primary"
          >
            <RotateCcw className="h-4 w-4" />
            Ansicht neu laden
          </button>
        </div>
      </div>
    );
  }
}
