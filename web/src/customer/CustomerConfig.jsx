import { createContext, useContext, useEffect, useState } from "react";
import { get } from "../lib/api.js";

// The optional customer.config.json, as the server sanitised it. Fetched once; any failure means the lab defaults.
// Colours become CSS variables on :root only when they are readable (WCAG AA, 4.5:1); theme tokens keep every other look.
const NONE = {};
const Ctx = createContext(NONE);
export const useCustomer = () => useContext(Ctx);

const DARK_INK = "#051727";
const LIGHT_BG = "#ffffff";
const DARK_BG = "#172033";
const AA = 4.5;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const channel = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = (hex) => { const [r, g, b] = rgb(hex).map(channel); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const darken = (hex, f) => `#${rgb(hex).map((c) => Math.round(c * f).toString(16).padStart(2, "0")).join("")}`;
const readableOn = (...backgrounds) => {
  const score = (ink) => Math.min(...backgrounds.map((b) => contrast(ink, b)));
  const best = score("#ffffff") >= score(DARK_INK) ? "#ffffff" : DARK_INK;
  return score(best) >= AA ? best : null;
};

/** CSS variables for :root. An empty object means "keep the family defaults". */
export function brandVars(brand) {
  const vars = {};
  const { primary, headerStart, headerEnd } = brand || {};
  if (primary) {
    const deep = darken(primary, 0.8);
    const on = readableOn(primary, deep);
    const light = contrast(primary, LIGHT_BG) >= AA;
    const dark = contrast(primary, DARK_BG) >= AA;
    if (on && (light || dark)) {
      Object.assign(vars, { "--ping-red": primary, "--ping-red-deep": deep, "--brand-on": on });
      if (light) vars["--brand-text-light"] = primary;
      if (dark) vars["--brand-text-dark"] = primary;
    }
  }
  const ends = [headerStart, headerEnd].filter(Boolean);
  const headerOn = ends.length ? readableOn(...ends) : null;
  if (headerOn) {
    vars["--brand-header"] = `linear-gradient(90deg, ${headerStart || headerEnd}, ${headerEnd || headerStart})`;
    vars["--brand-header-on"] = headerOn;
    vars["--brand-header-soft"] = `${headerOn}c7`;
  }
  return vars;
}

export function CustomerProvider({ children }) {
  const [config, setConfig] = useState(NONE);
  useEffect(() => {
    let live = true;
    get("/api/customer-config")
      .then((r) => live && r.ok && r.data && typeof r.data === "object" && setConfig(r.data))
      .catch(() => { /* no config: defaults */ });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const style = document.documentElement.style;
    const vars = brandVars(config.brand);
    Object.entries(vars).forEach(([k, v]) => style.setProperty(k, v));
    return () => Object.keys(vars).forEach((k) => style.removeProperty(k));
  }, [config]);
  return <Ctx.Provider value={config}>{children}</Ctx.Provider>;
}
