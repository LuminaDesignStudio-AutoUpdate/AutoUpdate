import React from "react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error ?? "Unexpected error");
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[Draftline ErrorBoundary${this.props.scope ? ":" + this.props.scope : ""}]`, error, info);
  }

  handleRecover = () => {
    this.setState({ hasError: false, message: "" });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-boundary-card" role="alert">
          <div className="error-boundary-title">
            {this.props.scope ? `${this.props.scope} encountered an error` : "LUMINA encountered an error"}
          </div>
          <p className="error-boundary-msg">{this.state.message || "An unexpected tool error occurred."}</p>
          <div className="error-boundary-actions">
            <button type="button" className="top-btn accent" onClick={this.handleRecover}>
              Recover
            </button>
            <button type="button" className="top-btn" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
