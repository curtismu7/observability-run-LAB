import "./ping-spinner.css";

// The dancing Ping mark, shown wherever an agent is working: the agent column's turn and the evidence column's header. The same lift / tilt / pulse
// motion as AI-DEMO2's shared PingIdentitySpinner, the same reduced-motion rule (the mark stays visible, still). The logo is the official 2026 mark:
// copy `branding/ping-logo.png` to the lab's `web/public/branding/` (or pass `src`).
export default function PingSpinner({ size = 56, label = "Working…", rings = false, className = "", src = "/branding/ping-logo.png" }) {
  return (
    <span className={`ping-spinner ${className}`.trim()} style={{ "--ping-spinner-size": `${size}px` }} role="status" aria-live="polite" aria-label={label} data-testid="ping-spinner">
      <span className="ping-spinner__visual" aria-hidden="true">
        {rings && <span className="ping-spinner__ring" />}
        <img className="ping-spinner__mark" src={src} alt="" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
      </span>
      {label && <span className="ping-spinner__label">{label}</span>}
    </span>
  );
}
