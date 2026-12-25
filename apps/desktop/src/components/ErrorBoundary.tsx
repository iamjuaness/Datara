import { Component, type ReactNode } from "react";
import { Button } from "./ui";

/** Shows an error of the interface in its place, so that one fault does not hide the full window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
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
