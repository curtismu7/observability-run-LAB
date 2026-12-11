# Talk track: Ping Air observability run lab

Each `##` heading is one presenter step. A Demo-tier lab: run an agent for a Ping Air traveller and see what each layer logged for that one run. Everything here is simulated in this process in Mock; Real asks the gateway named in the lab's own settings. Say that first, and point at the banner that says it on every page.

## The pitch in one line

When an agent acts for a customer, its one request crosses agent, gateway, authorize and resource — four logs in four consoles. This lab puts the whole trail of one run in one pane.

## Read the label first

Open the run page. The banner says what is simulated, and the mode (Mock or Real). The evidence pane tags every row logged, simulated or not logged; an INFO row is never shown as a pass.

## Watch a preset fill and send

In Preset prompts, pick "what is the status of my flight to Toronto". Its words fill Chat and then send through the same composer. To make a change, edit while it fills: the full preset remains, automatic Send stops, and your edited request goes only when you press Send. Typing your own request also requires Send. The left column is the agent; the right pane fills with the run.

## Read the logs

The Logs tab: one row per layer, each with its time, its decision (ALLOW, STEP_UP, DENY or INFO) and the raw line, all labelled simulated in Mock. Point at one ALLOW and one DENY.

## Follow the chain and the token

The Chain tab shows each hop through the shared gateway trace: the exact request, the exact response, the decisions in between. The Tokens tab shows the mock-issued token raw, labelled as such — reading claims beats decoding by hand, and the label keeps it honest.

## Break it

Send an empty request (refused, no run). Send a hostile string (refused or escaped). Switch to Real with no settings (the button says what to set; the server answers 409). Press Reset: the run history clears and the page returns to empty.
