import React from "react";
import { AlertTriangle, Copy, RotateCcw } from "lucide-react";
import { recordDiagnosticEvent } from "../utils/diagnostics";

interface ErrorBoundaryProps {
  scopeLabel?: string;
  resetKey?: string | number;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: "",
      errorStack: "",
      copied: false,
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    const err = error instanceof Error ? error : new Error(String(error));
    return {
      hasError: true,
      errorMessage: err.message || "Unexpected rendering error",
      errorStack: err.stack || "",
      copied: false,
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    recordDiagnosticEvent(`ErrorBoundary:${this.props.scopeLabel || "app"}`, error);
    console.error(`[SnappyPDF ErrorBoundary:${this.props.scopeLabel || "app"}]`, error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: "", errorStack: "", copied: false });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: "", errorStack: "", copied: false });
  };

  private handleCopyDiagnostics = async () => {
    const payload = [
      `SnappyPDF Error Report`,
      `Scope: ${this.props.scopeLabel || "Application"}`,
      `Timestamp: ${new Date().toISOString()}`,
      `UserAgent: ${typeof navigator !== "undefined" ? navigator.userAgent : "unknown"}`,
      `Error: ${this.state.errorMessage}`,
      this.state.errorStack ? `\nStack:\n${this.state.errorStack}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(payload);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 28,
          background: "var(--bg-app, #f8fafc)",
          color: "var(--text-primary, #0f172a)",
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: "100%",
            padding: 22,
            borderRadius: 14,
            border: "1px solid var(--border, #e2e8f0)",
            background: "var(--bg-surface, #ffffff)",
            boxShadow: "0 10px 30px rgba(0,0,0,0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <AlertTriangle size={20} color="#ef4444" />
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              {this.props.scopeLabel
                ? `Unable to render ${this.props.scopeLabel}`
                : "Something went wrong"}
            </div>
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-secondary, #475569)", lineHeight: 1.5 }}>
            This tab encountered an unexpected error. Your other open tabs and unsaved drafts remain
            safe.
          </div>
          <pre
            style={{
              margin: 0,
              padding: "8px 10px",
              borderRadius: 8,
              background: "var(--bg-subtle, #f1f5f9)",
              fontSize: 11.5,
              maxHeight: 100,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              userSelect: "text",
            }}
          >
            {this.state.errorMessage}
          </pre>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
            <button className="icon-btn" onClick={this.handleCopyDiagnostics}>
              <Copy size={14} /> {this.state.copied ? "Copied!" : "Copy Diagnostics"}
            </button>
            <button className="icon-btn primary" onClick={this.handleReset}>
              <RotateCcw size={14} /> Reload View
            </button>
          </div>
        </div>
      </div>
    );
  }
}
