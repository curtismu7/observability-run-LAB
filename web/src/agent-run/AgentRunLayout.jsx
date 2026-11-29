// The two-column frame: agent column (left, sticky) + evidence column (right, flexible). Stacks below ~900px.
export default function AgentRunLayout({ agent, evidence }) {
  return <div className="work" data-testid="agent-run">{agent}{evidence}</div>;
}
