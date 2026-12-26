import { Component, type ReactNode } from "react";
import { Button } from "./ui";

/**
 * Shows an error of the interface in its place, so that one fault does not hide the full window. With `retry`, the
 * place is small, and it tries again when the text of `retry` changes.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; retry?: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidUpdate(before: { retry?: string }) {
    if (this.state.error && before.retry !== this.props.retry) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.retry !== undefined) {
      return (
        <p role="alert" className="p-2 text-xs text-danger-text">
          Datara cannot show this visual. Change its fields. {error.message}
        </p>
      );
    }
    return (
      <div role="alert" className="m-auto flex max-w-lg flex-col items-start gap-3 p-6">
        <h2 className="text-base font-semibold">Datara cannot show this view</h2>
        <p>Your data and your last saved changes are safe.</p>
        <p className="font-mono text-xs break-words text-text-muted">{error.message}</p>
        <Button onClick={() => this.setState({ error: null })}>Try again</Button>
      </div>
    );
  }
}
