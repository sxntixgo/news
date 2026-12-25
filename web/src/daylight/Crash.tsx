import { Component, type ReactNode } from "react";
import { Empty } from "./ui";

/** Around the whole app: a page that breaks says so and offers a reload, instead of going blank. Also
    covers a tab left open during an update, whose old files are gone. */
export class Crash extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="dl-signin">
        <main role="alert">
          <Empty
            icon="warn"
            title="This page stopped working"
            action={<button type="button" className="dl-btn is-primary" onClick={() => location.reload()}>Load again</button>}
          >
            Your saved data is safe. Load the page again to go on.
          </Empty>
        </main>
      </div>
    );
  }
}
