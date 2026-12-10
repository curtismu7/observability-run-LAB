import React from "react";
import { BANNER } from "../lib/gateway.js";
import "./ReleaseBanner.css";

// Shown on every tab and in presenter mode (it sits in the shell, outside the page, and nothing hides it). It states the
// claim label and the mode the app is in. Mock simulates the feature in this process; Real asks the agent's own gateway.
// The phone disclosure preserves the provenance sentence without repeating its mode explanation.
export default function ReleaseBanner({ source }) {
  return (
    <details className="release-banner" data-testid="release-banner">
      <summary className="release-banner__summary">
        <span className="release-banner__short">{source === "real" ? "Real: calls go to your configured gateway; each record says what it returned." : "Mock: this lab simulates every run record."}</span>
        <span className="release-banner__claim">{BANNER}.</span>
      </summary>
    </details>
  );
}
