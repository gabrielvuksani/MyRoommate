import { Component, type ReactNode } from "react";
import { MessagePage } from "./message-page";

/** Catches a page that breaks, so there is always a way back. Give it the address as its key. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <MessagePage title="This page did not open">
        Something went wrong while showing it. Your data is safe.
      </MessagePage>
    );
  }
}
