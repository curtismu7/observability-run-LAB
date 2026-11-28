# Architecture

One repo, one app: an Express server (`server/`) that serves a React + Vite page (`web/`), npm workspaces, Node ESM. One page does the teaching; Mock and Real are one toggle in the header.

```
browser (web/dist)  --same origin-->  Express (server/src/app.js)
                                        |-- security.js        loopback bind, Host check (+ LAB_ALLOWED_HOSTS), same-origin writes
                                        |-- gateway/sim.js     the simulated gateway (Mock): pure, no I/O
                                        |-- gateway/real.js    Real: tools/list and one hidden-name call against your gateway
                                        |-- gateway/routes.js  /api/gateway/*: Mock routes, Real routes, the mode gate, GET /run (rule 27)
                                        |-- runObs.js          rule 27: the lab's run records and stdout lines (the vendored runObservability.js builds the record)
                                        |-- scanner/           rule table, engine, unicode, report (Scan this listing)
                                        |-- mcp/http.js        the Streamable HTTP client Real uses (no redirects, caps)
                                        |-- redact.js          an agent key never leaves, even if the gateway echoes it
                                        |-- health.js          GET /api/health (demo-health/1) from doctor.js checks
diagrams/gateway.json  --loaded by name-->  web/src/diagrams/ (diagram-studio/1 to the ReactFlow picture)
```

## One path through it

1. **Mock.** The browser holds the policy it is editing and sends it with each request; the engine answers. The only thing the host keeps is the last few run records (rule 27, in memory, bounded; see the README).
2. **Real.** The header toggle calls `POST /api/mode`. Real reads `OBSRUN_GW_*` settings (environment, `STANDALONE_ENV`, then `~/Development/.env`), lists the chosen caller's tools in each configured app and compares them. A hidden name can be called to test the refusal.
3. **Scan.** `Scan this listing` runs the scanner over the list as that caller sees it.

## The web app

Pages: the observability run (the agent column, the evidence pane with the Logs / Chain / Tokens tabs, the run-observability panel, the glossary, the diagram), Stories (one, with presenter mode), Limits. Light and dark themes through tokens; no purple.

## Where the code came from

A fork of [aggregate-entitlement-LAB](https://github.com/curtismu7/aggregate-entitlement-LAB) (itself a fork of [mcp-tools-LAB](https://github.com/curtismu7/mcp-tools-LAB)), restyled and refocused to the observability page. The scanner, the simulated gateway and the HTTP client were written there and are copied here.
