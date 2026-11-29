import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./standalone-ui.css";
import "./agent-run/agent-run.css";
import "./agent-run/ping-spinner.css";
import "./agent-run-tab/chainstrip.css";
import "./components/JsonPane.css";
import "./components/VerifyMark.css";
import "./top-menu/top-menu.css";
import "./app.css";

createRoot(document.getElementById("root")).render(<App />);
