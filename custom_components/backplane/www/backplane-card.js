/*
 * Backplane card - live switch front panel for Home Assistant.
 * Served by the Backplane integration (custom_components/backplane).
 */
const BP_VERSION = "0.10.33";
const FRONT_PANEL_REFERENCE_WIDTH = 1800;

const SPEED_COLORS = [
  [100000, "#f5f5f5", "100G"],
  [40000, "#e040fb", "40G"],
  [25000, "#448aff", "25G"],
  [10000, "#00e5ff", "10G"],
  [5000, "#1de9b6", "5G"],
  [2500, "#76ff03", "2.5G"],
  [1000, "#00bceb", "1G"],
  [100, "#ff9f1a", "100M"],
  [1, "#ff5252", "10M"],
];
const LAG_COLORS = ["#b388ff", "#69f0ae", "#ff80ab", "#40c4ff"];
const IN_COLOR = "#00bceb";
const GRADE_COLORS = { healthy: "#69f0ae", warning: "#ffb300", critical: "#ff5252" };
const LEVEL_COLORS = { critical: "#ff5252", warning: "#ffb300", info: "#40c4ff" };
const VLAN_COLORS = ["#40c4ff", "#69f0ae", "#ffd740", "#ff80ab", "#b388ff", "#ff9e80", "#84ffff", "#ccff90", "#ea80fc", "#ffab40", "#80d8ff", "#f4ff81"];

const fmtDur = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
};

// uplink port: named wan* by the device or renamed to "WAN" via port_names
const isWanPort = (p) => !!p.bp_wan || /^wan/i.test(p.n) || /^wan$/i.test(p.a || "");
const isMx75 = (sys) => /\bmx75\b/i.test(`${sys.name || ""} ${sys.model || ""} ${sys.descr || ""}`);
const isMx67w = (sys, item = {}) => /\bmx67w\b/i.test(`${sys.name || ""} ${sys.model || ""} ${sys.descr || ""} ${item.name || ""} ${item.model || ""} ${item.descr || ""}`);
const isCisco1111x = (sys, item = {}) => /c1111x(?:-8p)?/i.test(`${sys.name || ""} ${sys.model || ""} ${sys.descr || ""} ${item.name || ""} ${item.model || ""} ${item.descr || ""}`);
const firewallProfile = (sys, item = {}) => {
  const identity = `${sys.name || ""} ${sys.model || ""} ${sys.descr || ""} ${item.name || ""} ${item.model || ""} ${item.descr || ""}`;
  if (/\b(?:secure firewall|csf)[ -]?220\b/i.test(identity)) return { model: "Cisco Secure Firewall 220", copper: 4, sfp: 1 };
  if (/\b(?:secure firewall|csf)[ -]?1210\b/i.test(identity)) return { model: "Cisco Secure Firewall 1210 Compact", copper: 8, sfp: 0 };
  return null;
};
const isCisco2901 = (sys, item = {}) => /\b(?:cisco\s*)?2901(?:\/k9)?\b/i.test(`${sys.name || ""} ${sys.model || ""} ${sys.descr || ""} ${item.name || ""} ${item.model || ""} ${item.descr || ""}`);
// CLI-style short interface names (Dell OS, Cisco IOS, Arista …)
const SHORT_PORT = [
  [/^hundredGig(abit)?E(thernet)?\s*/i, "Hu "],
  [/^fiftyGig(abit)?E(thernet)?\s*/i, "Fi "],
  [/^fortyGig(abit)?E(thernet)?\s*/i, "Fo "],
  [/^twentyFiveGig(abit)?E(thernet)?\s*/i, "Tf "],
  [/^tenGig(abit)?E(thernet)?\s*/i, "Te "],
  [/^fiveGig(abit)?E(thernet)?\s*/i, "Fiv "],
  [/^twoGig(abit)?E(thernet)?\s*/i, "Tw "],
  [/^gigabitEthernet\s*/i, "Gi "],
  [/^fastEthernet\s*/i, "Fa "],
  [/^managementEthernet\s*/i, "Ma "],
];
const shortPort = (name) => {
  const n = String(name ?? "");
  for (const [re, short] of SHORT_PORT) if (re.test(n)) return n.replace(re, short).trim();
  return n;
};
const clip = (text, max) => {
  const t = String(text ?? "");
  return t.length > max ? `${t.slice(0, max - 1)}\u2026` : t;
};
const panelLabel = (p) =>
  p.bp_label || (/^wan/i.test(p.n) ? p.n.toUpperCase() : /^wan$/i.test(p.a || "") ? "WAN" : clip(shortPort(p.n), 9));
const promptedNeighborHost = (action) => {
  const advertised = action.dataset.addNeighbor;
  if (advertised !== "manual") return advertised;
  const name = action.dataset.neighborName || "this neighbor";
  return window.prompt(`Enter the management IP address or hostname for ${name}:`);
};
// QSFP / SFP28 / SFP+ cages: flagged by the device, or obvious from name / speed
const isCagePort = (p) => {
  if (p.bp_cage != null) return !!p.bp_cage;
  if (p.bp_copper) return false;
  return !!p.f ||
    (/^(hu|fi|fo|tf|te)\s?\d/i.test(shortPort(p.n)) && !/base-?t/i.test(p.a || "")) ||
    (p.spd || 0) >= 25000;
};

const isOffline = (state) =>
  !state || state.state === "unavailable" || !!(state.attributes.conn && state.attributes.conn.online === false);

const macName = (m) => m.n || (m.v && m.v !== "random / virtual" ? m.v : "");
const portLabel = (p) =>
  p.a || (p.nb && p.nb.name) || (p.mac && p.mac.length <= 3 ? p.mac.map(macName).find(Boolean) : "") || "";

const lagPorts = (item, hass) => {
  const state = hass && hass.states[item.entity];
  return ((state && state.attributes.ports) || []).filter((p) => p.k === "lag");
};

const fmtSince = (ts) => {
  if (!ts) return "-";
  return fmtUptime(Math.max(0, Date.now() / 1000 - ts));
};
const OUT_COLOR = "#8b6cff";

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const speedColor = (mbit) => {
  for (const [limit, color] of SPEED_COLORS) if (mbit >= limit) return color;
  return "#3a3a3a";
};

const speedLabel = (mbit) => {
  if (!mbit) return "down";
  if (mbit >= 1000) return `${mbit / 1000 % 1 ? (mbit / 1000).toFixed(1) : mbit / 1000} Gbit`;
  return `${mbit} Mbit`;
};

const fmtRate = (bps) => {
  const n = Number(bps);
  if (!Number.isFinite(n) || n < 1) return "0 b/s";
  const units = ["b/s", "kb/s", "Mb/s", "Gb/s"];
  let value = n;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
};

// port data comes from the switch over SNMP: numeric fields are forced to numbers, the index to an integer
const PORT_NUMERIC = ["in", "out", "spd", "pw", "ie", "oe", "bc", "util"];
const normPort = (p) => {
  const out = { ...p, i: parseInt(p.i, 10) || 0 };
  for (const k of PORT_NUMERIC) if (k in out && out[k] != null) { const v = Number(out[k]); out[k] = Number.isFinite(v) ? v : 0; }
  return out;
};

const fmtBytes = (bytes) => {
  const b = Number(bytes) || 0;
  if (b >= 1e12) return `${(b / 1e12).toFixed(2)} TB`;
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  if (b >= 1e3) return `${(b / 1e3).toFixed(0)} kB`;
  return `${b} B`;
};

const fmtUptime = (seconds) => {
  if (seconds == null) return "-";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
};

const blinkDuration = (bps) => {
  if (!bps || bps < 2000) return null;
  const d = 1.5 - 0.22 * Math.log10(bps);
  return Math.max(0.09, Math.min(1.2, d)).toFixed(2);
};

// ------------------------------------------------------------ appearance

// Presets for the card frame. Every value can be overridden per card (YAML or
// the visual editor) or for all cards through theme variables --backplane-*.
const PRESETS = {
  gold: {
    accent: "#00bceb",
    background: "linear-gradient(145deg, #041c2c 0%, #0b263c 58%, #171a3a 100%)",
    border_color: "color-mix(in srgb, var(--_bp-a) 55%, transparent)",
    border_width: "1px",
    border_radius: "16px",
    glow: "normal",
    chassis: "#041c2c",
  },
  theme: {
    accent: "var(--primary-color, #03a9f4)",
    background: "var(--ha-card-background, var(--card-background-color, #1c1c1c))",
    border_color: "var(--ha-card-border-color, var(--divider-color, rgba(255,255,255,0.12)))",
    border_width: "var(--ha-card-border-width, 1px)",
    border_radius: "var(--ha-card-border-radius, 12px)",
    glow: "theme",
    chassis: "#262626",
  },
  minimal: {
    accent: "var(--primary-color, #03a9f4)",
    background: "transparent",
    border_color: "transparent",
    border_width: "0px",
    border_radius: "var(--ha-card-border-radius, 12px)",
    glow: "none",
    chassis: "#262626",
  },
};
// blur / spread in px and strength of the glow colour
const GLOWS = { soft: [8, 0, 60], normal: [12, 2, 100], strong: [22, 5, 100] };

// Only plain CSS values are accepted (colours, var(), color-mix(), lengths):
// nothing that could close the declaration or the style attribute.
const cssValue = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return `${value}px`;
  if (Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(Number(n)))) {
    return `rgb(${value.map((n) => Math.max(0, Math.min(255, Math.round(Number(n))))).join(",")})`;
  }
  const text = String(value).trim();
  if (!text || text.length > 120 || !/^[#\w\s.,%()+\-/]+$/.test(text)) return null;
  return text;
};
const px = (value) => {
  const n = Number(value);
  return value !== "" && value !== null && value !== undefined && Number.isFinite(n) ? `${Math.max(0, Math.min(60, n))}px` : null;
};

function appearanceVars(config) {
  const preset = PRESETS[config.style] || PRESETS.gold;
  const pick = (key, themeVar, fallback) => cssValue(config[key]) || `var(--backplane-${themeVar}, ${fallback})`;
  const vars = {
    "--_bp-a": pick("accent_color", "accent-color", preset.accent),
    "--_bp-bg": pick("background", "background", preset.background),
    "--_bp-bc": pick("border_color", "border-color", preset.border_color),
    "--_bp-bw": px(config.border_width) || `var(--backplane-border-width, ${preset.border_width})`,
    "--_bp-r": px(config.border_radius) || `var(--backplane-border-radius, ${preset.border_radius})`,
    "--_bp-ch": pick("chassis_color", "chassis-color", preset.chassis),
  };
  let glow = config.glow === false ? "none" : config.glow === true ? "normal" : config.glow || preset.glow;
  const custom = config.glow_blur != null || config.glow_spread != null || config.glow_color;
  if (custom && (glow === "none" || glow === "theme")) glow = "normal";
  let shadow;
  if (glow === "none") shadow = "none";
  else if (glow === "theme") shadow = "var(--ha-card-box-shadow, none)";
  else {
    const [blur, spread, strength] = GLOWS[glow] || GLOWS.normal;
    const color = cssValue(config.glow_color) || (strength >= 100 ? "var(--_bp-a)" : `color-mix(in srgb, var(--_bp-a) ${strength}%, transparent)`);
    shadow = `0 0 ${px(config.glow_blur) || `${blur}px`} ${px(config.glow_spread) || `${spread}px`} ${color}`;
  }
  vars["--_bp-glow"] = config.glow == null && !custom ? `var(--backplane-box-shadow, ${shadow})` : shadow;
  return Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}

const STYLE = `
  :host { display: block; }
  ha-card {
    display: block;
    position: relative;
    background: var(--_bp-bg);
    border: var(--_bp-bw) solid var(--_bp-bc);
    box-shadow: var(--_bp-glow);
    border-radius: var(--_bp-r);
    padding: 12px 14px 14px;
    color: var(--primary-text-color, #eee);
    font-family: var(--primary-font-family, sans-serif);
    overflow: hidden;
  }
  ha-card::before {
    content: "";
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
    right: 0;
    height: 3px;
    border-radius: inherit;
    background: linear-gradient(100deg, #f58220 0%, #dc3e8b 30%, #7957d5 55%, #00bceb 78%, #1769d2 100%);
    pointer-events: none;
  }
  .sw + .sw { margin-top: 18px; padding-top: 16px; border-top: 1px solid color-mix(in srgb, var(--_bp-a) 25%, transparent); }
  .hdr { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; justify-content: space-between; }
  .ttl { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1 1 200px; }
  .hlogo { height: 22px; width: auto; max-width: 70px; object-fit: contain; flex: 0 0 auto; }
  .ttl ha-icon { flex: 0 0 22px; --mdc-icon-size: 22px; color: var(--_bp-a); }
  .name { font-size: 16px; font-weight: 600; color: var(--_bp-a); letter-spacing: .3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 11px; opacity: .7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .state { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 9px; background: #69f0ae; box-shadow: 0 0 8px #69f0ae; }
  .state.off { background: #ff5252; box-shadow: 0 0 8px #ff5252; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
  .chip { font-size: 11px; padding: 3px 8px; border-radius: 10px; background: color-mix(in srgb, var(--_bp-a) 8%, transparent); border: 1px solid color-mix(in srgb, var(--_bp-a) 25%, transparent); white-space: nowrap; }
  .chip b { color: var(--_bp-a); font-weight: 600; }
  .chip.bad { background: rgba(255,82,82,0.15); border-color: #ff5252; color: #ff8a80; }
  .panel { margin-top: 10px; }
  .panel svg { width: 100%; max-width: 1120px; height: auto; display: block; margin: 0 auto; }
  .sparkwrap { position: relative; }
  .sparkwrap .sl { position: absolute; font-size: 10px; opacity: .6; }
  .sparkwrap .tl { top: 0; left: 4px; }
  .sparkwrap .br { bottom: 2px; right: 4px; }
  .port { cursor: pointer; }
  .port:hover .body { stroke-width: 2.2; }
  .act.on { animation: bp-blink var(--d, .6s) steps(2, jump-none) infinite; }
  @keyframes bp-blink { 0% { opacity: 1; } 50% { opacity: .12; } 100% { opacity: 1; } }
  @keyframes bp-flow { to { stroke-dashoffset: -32; } }
  .topo { margin-bottom: 14px; padding-bottom: 6px; border-bottom: 1px solid color-mix(in srgb, var(--_bp-a) 25%, transparent); }
  .devs { display: grid; gap: 3px; margin-top: 8px; }
  .poebolt { filter: drop-shadow(0 0 3px #ffb300); }
  .sel .body { stroke: #ffffff !important; stroke-width: 2.6; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
  .box { flex: 1 1 220px; min-width: 0; background: color-mix(in srgb, var(--primary-text-color, #eee) 5%, transparent); border: 1px solid color-mix(in srgb, var(--_bp-a) 18%, transparent); border-radius: 12px; padding: 8px 10px 10px; }
  .box h4 { margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: .6px; text-transform: uppercase; color: color-mix(in srgb, var(--_bp-a) 85%, transparent); display: flex; justify-content: space-between; gap: 8px; }
  .box h4 span { text-transform: none; letter-spacing: 0; font-weight: 500; color: var(--primary-text-color, #eee); opacity: .85; white-space: nowrap; }
  details.box > summary { cursor: pointer; list-style: none; }
  details.box > summary::-webkit-details-marker { display: none; }
  details.box > summary h4 { margin-bottom: 0; }
  details.box[open] > summary h4 { margin-bottom: 6px; }
  .spark { width: 100%; height: 64px; display: block; }
  .bar { height: 10px; border-radius: 6px; background: color-mix(in srgb, var(--primary-text-color, #eee) 10%, transparent); overflow: hidden; }
  .bar i { display: block; height: 100%; border-radius: 6px; background: linear-gradient(90deg, color-mix(in srgb, var(--_bp-a) 70%, #ff8f00), var(--_bp-a)); box-shadow: 0 0 8px color-mix(in srgb, var(--_bp-a) 60%, transparent); }
  .muted { font-size: 11px; opacity: .65; margin-top: 6px; }
  .legend { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .lg { font-size: 11px; display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 10px; background: color-mix(in srgb, var(--primary-text-color, #eee) 6%, transparent); }
  .lg i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; flex: 0 0 8px; }
  .list { display: grid; gap: 4px; }
  .route-table { overflow-x: auto; margin-top: 8px; }
  .route-table table { width: 100%; border-collapse: collapse; font-size: 11px; }
  .route-table th,.route-table td { padding: 5px 7px; border-bottom: 1px solid color-mix(in srgb, var(--primary-text-color, #eee) 9%, transparent); text-align: left; white-space: nowrap; }
  .route-table th { color: var(--_bp-a); font-weight: 600; }
  .route-control { display:flex;align-items:center;gap:8px;flex-wrap:wrap; }
  .routes-btn { font: inherit; font-size: 11px; cursor: pointer; padding: 4px 8px; border-radius: 7px; color: var(--primary-text-color, #eee); background: color-mix(in srgb, var(--primary-text-color, #eee) 5%, transparent); border: 1px solid color-mix(in srgb, var(--_bp-a) 35%, transparent); }
  .routes-btn:hover:not(:disabled) { border-color: var(--_bp-a); color: var(--_bp-a); }
  .routes-btn:disabled { opacity: .45; cursor: not-allowed; }
  .badges { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
  .badge { border:1px solid color-mix(in srgb, var(--_bp-a) 28%, transparent); border-radius:999px; padding:3px 8px; font-size:10px; white-space:nowrap; }
  .badge b { margin-left:4px; }
  .li { display: grid; grid-template-columns: auto minmax(0,1fr) auto; gap: 8px; font-size: 12px; align-items: center; cursor: pointer; padding: 3px 4px; border-radius: 6px; }
  .li:hover { background: color-mix(in srgb, var(--_bp-a) 8%, transparent); }
  .li .p { color: var(--_bp-a); font-weight: 600; min-width: 34px; }
  .li .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .li .r { opacity: .7; font-size: 11px; white-space: nowrap; }
  .nb-actions { display: inline-flex; gap: 4px; margin-left: 8px; vertical-align: middle; }
  .tb.mini { font-size: 10px; padding: 2px 6px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 6px 10px; }
  .kv { min-width: 0; }
  .kv .k { font-size: 10px; text-transform: uppercase; letter-spacing: .5px; opacity: .6; }
  .kv .v { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .close { cursor: pointer; opacity: .7; font-size: 11px; }
  .warn { margin-top: 8px; font-size: 12px; color: #ff8a80; }
  .hb { display: grid; grid-template-columns: 64px minmax(0,1fr); gap: 10px; align-items: start; }
  .fd { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 6px; font-size: 12px; padding: 2px 0; align-items: baseline; }
  .fd i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: 0 0 8px; }
  .fd span { overflow: hidden; text-overflow: ellipsis; }
  .unavail { padding: 16px; text-align: center; opacity: .7; }
  .offline { margin-top: 10px; display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 12px; border: 1px solid #ff5252; background: rgba(255,82,82,0.12); box-shadow: 0 0 10px rgba(255,82,82,0.35); }
  .offline .big { font-size: 15px; font-weight: 800; letter-spacing: 1.5px; color: #ff5252; text-shadow: 0 0 6px rgba(255,82,82,.6); }
  .offline .txt { font-size: 12px; line-height: 1.45; color: #ffcdd2; }
  .offline .dot { width: 12px; height: 12px; border-radius: 50%; background: #ff5252; box-shadow: 0 0 10px #ff5252; flex: 0 0 12px; animation: bp-pulse 1.4s ease-in-out infinite; }
  @keyframes bp-pulse { 50% { opacity: .35; } }
  .dim { opacity: .35; filter: grayscale(.8); }
  .chip.tog { cursor: pointer; }
  .chip.tog.on { background: rgba(64,196,255,0.18); border-color: #40c4ff; color: #b3e5fc; }
  .chip.tog.on b { color: #40c4ff; }
`;

const fmtAgo = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
};

function wordmark(name, x, y, maxW) {
  const label = String(name || "").toUpperCase();
  if (!label) return "";
  const size = Math.max(9, Math.min(15, (maxW - 18) / (label.length * 0.74)));
  const w = Math.min(maxW, Math.round(label.length * size * 0.74 + 18));
  const h = Math.round(size + 12);
  return `<g class="wordmark">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" style="fill:color-mix(in srgb, var(--_bp-a) 7%, transparent);stroke:color-mix(in srgb, var(--_bp-a) 55%, transparent)" stroke-width="1"/>
    <text x="${x + w / 2}" y="${y + h / 2 + size * 0.36}" text-anchor="middle" style="fill:var(--_bp-a)" font-size="${size.toFixed(1)}" font-weight="800" letter-spacing="1.2">${esc(label)}</text>
  </g>`;
}

class BackplaneCard extends HTMLElement {
  constructor() {
    super();
    this._selected = {};
    this._neighborOpen = {};
    this._routesOpen = {};
    this._ignoredNeighbors = new Set();
    this._ignoredNeighborNames = new Set();
    this._poeOpen = {};
    this._vlanView = {};
    this._vctx = null;
    this._history = {};
    this._seeded = {};
    this._portHistory = {};
    this._signature = "";
    this._narrow = false;
    this._frontPanelWidth = 0;
  }

  connectedCallback() {
    if (!this._resize && window.ResizeObserver) {
      this._resize = new ResizeObserver((entries) => {
        const width = entries[0].contentRect.width;
        const narrow = width > 0 && width < 620;
        const frontWidthChanged = this._config && this._config.front_panel_only && Math.abs(width - this._frontPanelWidth) > 2;
        if (frontWidthChanged) this._frontPanelWidth = width;
        if (narrow !== this._narrow || frontWidthChanged) {
          this._narrow = narrow;
          this._render();
        }
      });
    }
    if (this._resize) this._resize.observe(this);
  }

  disconnectedCallback() {
    if (this._resize) this._resize.disconnect();
  }

  static getConfigElement() {
    return document.createElement("backplane-card-editor");
  }

  static getStubConfig(hass) {
    const found = Object.keys(hass.states).filter(
      (id) => id.startsWith("sensor.") && hass.states[id].attributes.backplane === true,
    );
    return { entities: found.slice(0, 2) };
  }

  setConfig(config) {
    if (!config || (!config.entity && !config.entities)) {
      throw new Error("Backplane: set 'entity' or 'entities' (sensor.*_backplane)");
    }
    const list = config.entities || [config.entity];
    this._items = list
      .map((item, index) => ({ item: typeof item === "string" ? { entity: item } : item, index }))
      .sort((a, b) => {
        const ao = orderNumber(a.item.order);
        const bo = orderNumber(b.item.order);
        if (ao !== null && bo !== null) return ao - bo || a.index - b.index;
        if (ao !== null) return -1;
        if (bo !== null) return 1;
        return a.index - b.index;
      })
      .map(({ item }) => item);
    this._config = config;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
      this.shadowRoot.addEventListener("toggle", (ev) => {
        const details = ev.target;
        if (details && details.dataset && details.dataset.neighbors) {
          this._neighborOpen[details.dataset.neighbors] = details.open;
        }
        if (details && details.dataset && details.dataset.poe) {
          this._poeOpen[details.dataset.poe] = details.open;
        }
      }, true);
    }
    this._signature = "";
    if (this._hass) this.hass = this._hass;
  }

  getCardSize() {
    return 6 * (this._items ? this._items.length : 1);
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._items) return;
    const signature = this._items
      .map((item) => {
        const state = hass.states[item.entity];
        return state ? `${state.last_updated}` : "x";
      })
      .join("|");
    if (signature === this._signature) return;
    this._signature = signature;
    for (const item of this._items) {
      this._record(item.entity);
      this._seed(item.entity);
    }
    this._render();
  }

  // ---------------------------------------------------------------- history

  _record(entityId) {
    const state = this._hass.states[entityId];
    const attrs = state && state.attributes;
    if (!attrs || !attrs.totals || !attrs.ts) return;
    const hist = (this._history[entityId] ||= { in: [], out: [] });
    const t = attrs.ts * 1000;
    const last = hist.in[hist.in.length - 1];
    if (last && last[0] >= t) return;
    hist.in.push([t, attrs.totals.in]);
    hist.out.push([t, attrs.totals.out]);
    this._trim(hist);
    const perPort = (this._portHistory[entityId] ||= {});
    for (const port of attrs.ports || []) {
      const ph = (perPort[port.i] ||= { in: [], out: [] });
      ph.in.push([t, port.in]);
      ph.out.push([t, port.out]);
      this._trim(ph);
    }
  }

  _trim(hist) {
    const cutoff = Date.now() - 3600 * 1000;
    for (const key of ["in", "out"]) {
      hist[key] = hist[key].filter((point) => point[0] >= cutoff);
    }
  }

  async _seed(entityId) {
    if (this._seeded[entityId] || !this._hass.callWS) return;
    this._seeded[entityId] = true;
    const base = entityId.replace(/_backplane$/, "");
    const ids = [`${base}_traffic_in`, `${base}_traffic_out`];
    if (!ids.every((id) => this._hass.states[id])) return;
    try {
      const start = new Date(Date.now() - 3600 * 1000).toISOString();
      const result = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: start,
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
        significant_changes_only: false,
      });
      const parse = (rows) =>
        (rows || [])
          .map((row) => {
            const value = parseFloat(row.s ?? row.state);
            const ts = row.lu ?? (row.last_updated ? Date.parse(row.last_updated) / 1000 : null) ?? row.lc;
            return Number.isFinite(value) && ts ? [ts * 1000, value * 1e6] : null;
          })
          .filter(Boolean);
      const hist = (this._history[entityId] ||= { in: [], out: [] });
      const seededIn = parse(result[ids[0]]);
      const seededOut = parse(result[ids[1]]);
      const firstLive = hist.in.length ? hist.in[0][0] : Infinity;
      hist.in = seededIn.filter((p) => p[0] < firstLive).concat(hist.in);
      hist.out = seededOut.filter((p) => p[0] < firstLive).concat(hist.out);
      this._trim(hist);
      this._render();
    } catch (err) {
      // history is a nice-to-have; live samples keep filling the chart
    }
  }

  // ---------------------------------------------------------------- events

  _onClick(ev) {
    const path = ev.composedPath();
    const action = path.find((el) => el.dataset && (el.dataset.addNeighbor || el.dataset.ignoreNeighbor));
    if (action && action.dataset.addNeighbor) {
      const host = promptedNeighborHost(action)?.trim();
      if (!host) return;
      this._hass.callService("backplane", "add_neighbor", { host, name: action.dataset.neighborName || "" }).catch((err) => {
        console.warn("Backplane could not start neighbor setup", err);
      });
      return;
    }
    if (action && action.dataset.ignoreNeighbor) {
      const host = action.dataset.ignoreNeighbor;
      const name = action.dataset.ignoreName || "";
      const identity = name.toLowerCase().split(".")[0];
      this._ignoredNeighbors.add(host);
      if (identity) this._ignoredNeighborNames.add(identity);
      this._render();
      this._hass.callService("backplane", "ignore_neighbor", { host, name }).catch((err) => {
        this._ignoredNeighbors.delete(host);
        if (identity) this._ignoredNeighborNames.delete(identity);
        this._render();
        console.warn("Backplane could not ignore neighbor", err);
      });
      return;
    }
    const routeToggle = path.find((el) => el.dataset && el.dataset.showRoutes);
    if (routeToggle) {
      const entity = routeToggle.dataset.showRoutes;
      this._routesOpen[entity] = !this._routesOpen[entity];
      this._render();
      if (this._routesOpen[entity] && routeToggle.dataset.refreshRoutes) {
        this._hass.callService("backplane", "refresh_routes", { entity_id: entity }).catch((err) => {
          console.warn("Backplane could not refresh firewall routes", err);
        });
      }
      return;
    }
    const target = path.find((el) => el.dataset && (el.dataset.port || el.dataset.close || el.dataset.vlan));
    if (!target) return;
    const entity = target.dataset.entity;
    if (target.dataset.vlan) {
      this._vlanView[entity] = !this._vlanView[entity];
    } else if (target.dataset.close) {
      delete this._selected[entity];
    } else {
      const port = Number(target.dataset.port);
      this._selected[entity] = this._selected[entity] === port ? undefined : port;
    }
    this._render();
  }

  // ---------------------------------------------------------------- render

  _render() {
    if (!this.shadowRoot || !this._hass) return;
    const frontOnly = !!this._config.front_panel_only;
    const sections = this._items.map((item) => this._renderSwitch(item)).join("");
    const topo = this._config.topology === false ? "" : this._renderTopology();
    const frontStyle = frontOnly ? `.front-only .front-panels { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr)); gap:12px; align-items:start; } .front-only .sw { min-width:0; margin:0; padding:12px; border:1px solid color-mix(in srgb, var(--_bp-a) 25%, transparent); border-radius:10px; } .front-only .sw.wide { grid-column:1/-1; } .front-only .face-title { color:var(--_bp-a); font-size:14px; font-weight:600; margin:0 0 8px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .front-only .chips { justify-content:flex-start; margin:0 0 8px; } .front-only .sw.compact .chips { flex-wrap:nowrap; overflow-x:auto; scrollbar-width:thin; } .front-only .sw.compact .chip { flex:0 0 auto; font-size:10px; padding:2px 5px; } .front-only .panel { margin:0; } .front-only .panel svg { display:block; margin:0; }` : "";
    const content = frontOnly ? `<div class="front-panels">${sections}</div>` : sections;
    this.shadowRoot.innerHTML = `<style>${STYLE}${frontStyle}</style><ha-card class="${frontOnly ? "front-only" : ""}" style="${esc(appearanceVars(this._config))}">${topo}${content}</ha-card>`;
  }

  _deviceName(item) {
    const state = this._hass.states[item.entity];
    const sys = state && state.attributes.system;
    return item.name || (sys && sys.name) || item.entity;
  }

  _renderTopology() {
    if (this._items.length < 2) return "";
    const nodes = this._items.map((item) => {
      const state = this._hass.states[item.entity];
      const attrs = (state && state.attributes) || {};
      const aliases = [item.name, attrs.system && attrs.system.name]
        .filter(Boolean)
        .map((n) => String(n).toLowerCase());
      return { item, attrs, name: this._deviceName(item), aliases, up: !isOffline(state) };
    });
    const links = [];
    const seen = new Set();
    nodes.forEach((node, a) => {
      for (const port of node.attrs.ports || []) {
        if (!port.nb || !port.nb.name) continue;
        const b = nodes.findIndex((other, idx) => idx !== a && other.aliases.includes(String(port.nb.name).toLowerCase()));
        if (b < 0) continue;
        const key = [Math.min(a, b), Math.max(a, b)].join("-");
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ a, b, pa: port.n, pb: port.nb.port || "?", spd: port.spd, bps: Math.max(port.in, port.out), up: port.up });
      }
    });
    if (!links.length) return "";
    const linked = [...new Set(links.flatMap((l) => [l.a, l.b]))];
    const W = 600;
    const H = 92;
    const pos = {};
    linked.forEach((n, i) => (pos[n] = linked.length === 1 ? W / 2 : 70 + (i * (W - 140)) / (linked.length - 1)));
    const lines = links
      .map((l) => {
        const x1 = pos[l.a];
        const x2 = pos[l.b];
        const color = l.up ? speedColor(l.spd) : "#555";
        const dur = blinkDuration(l.bps);
        return `<line x1="${x1}" y1="46" x2="${x2}" y2="46" stroke="${color}" stroke-width="3" opacity=".35"/>
          <line x1="${x1}" y1="46" x2="${x2}" y2="46" stroke="${color}" stroke-width="3" stroke-dasharray="6 10" ${
            dur ? `style="animation: bp-flow ${(dur * 3).toFixed(2)}s linear infinite"` : ""
          }/>
          <text x="${(x1 + x2) / 2}" y="36" text-anchor="middle" fill="#bdbdbd" font-size="10">${esc(l.pa)} ⟷ ${esc(l.pb)} · ${esc(speedLabel(l.spd))}</text>
          <text x="${(x1 + x2) / 2}" y="64" text-anchor="middle" fill="${IN_COLOR}" font-size="10">${esc(fmtRate(l.bps))}</text>`;
      })
      .join("");
    const boxes = linked
      .map((n) => {
        const node = nodes[n];
        const health = node.attrs.health;
        const color = health ? GRADE_COLORS[health.grade] : "#69f0ae";
        return `<g transform="translate(${pos[n] - 62} 30)">
          <rect width="124" height="32" rx="10" fill="#151515" style="stroke:color-mix(in srgb, var(--_bp-a) 60%, transparent)"/>
          <circle cx="14" cy="16" r="4" fill="${node.up ? color : "#ff5252"}" style="filter:drop-shadow(0 0 3px ${color})"/>
          <text x="26" y="20" style="fill:var(--_bp-a)" font-size="11" font-weight="600">${esc(String(node.name).slice(0, 16))}</text>
        </g>`;
      })
      .join("");
    return `<div class="topo"><svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W * 1.4}px;display:block;margin:0 auto">${lines}${boxes}</svg></div>`;
  }

  _renderSwitch(item) {
    const state = this._hass.states[item.entity];
    if (!state) {
      return `<div class="sw unavail">Entity ${esc(item.entity)} not found</div>`;
    }
    const a = state.attributes;
    let sys = a.system;
    if (!sys || !a.ports) {
      return `<div class="sw unavail">${esc(state.attributes.friendly_name || item.entity)}: waiting for data</div>`;
    }
    const offline = isOffline(state);
    const conn = a.conn || {};
    const names = item.port_names || {};
    const ports = a.ports.map(normPort).map((p) => {
      const named = names[p.n] ? { ...p, a: String(names[p.n]) } : p;
      if (!isMx75(sys)) return named;
      const match = /^port(\d+)$/i.exec(named.n);
      if (!match) return named;
      const number = Number(match[1]);
      return number <= 3
        ? { ...named, bp_wan: true, bp_label: `WAN ${number}` }
        : { ...named, bp_label: `LAN ${number - 3}` };
    });
    const allEth = ports.filter((p) => p.k === "eth");
    const firewall = firewallProfile(sys, item);
    const physicalItem = {
      ...item,
      physical_port_map: {
        ...(a.physical_port_map || {}),
        ...(firewall && /(?:secure\s*)?firewall\s*220/i.test(`${sys.model || ""} ${sys.descr || ""}`)
          ? { "1": "outside1", "2": "outside2", "5": "inside" }
          : {}),
        ...(item.physical_port_map || {}),
      },
    };
    const physical = this._physicalPorts(sys, allEth, physicalItem);
    const eth = physical.front;
    const otherMeasured = physical.other;
    const lags = ports.filter((p) => p.k === "lag");
    const lagColor = {};
    lags.forEach((lag, i) => (lagColor[lag.n] = LAG_COLORS[i % LAG_COLORS.length]));
    const title = item.name || sys.name || item.entity;
    sys = { ...sys, manufacturer: item.brand || sys.manufacturer, model: item.model || sys.model };
    const subParts = [sys.model, sys.firmware, sys.location, sys.host].filter(Boolean);
    const poe = a.poe;
    const totals = a.totals || {};
    const badSensors = (a.sensors || []).filter((s) => s.status === "bad" || s.status === "warning");

    // VLAN view: colours per PVID, tagged VLANs as dots
    const vids = [...new Set(ports.flatMap((p) => [p.vlan, ...(p.tag || [])]).filter((v) => v != null))].sort((x, y) => x - y);
    const hasVlans = vids.length > 1 || ports.some((p) => p.tag && p.tag.length);
    const vlanOn = hasVlans && !!this._vlanView[item.entity];
    const vlanColor = {};
    vids.forEach((v, i) => (vlanColor[v] = VLAN_COLORS[i % VLAN_COLORS.length]));
    this._vctx = vlanOn ? { color: vlanColor } : null;
    const vlanChip = hasVlans
      ? `<span class="chip tog ${vlanOn ? "on" : ""}" data-vlan="1" data-entity="${esc(item.entity)}">VLAN <b>${vlanOn ? "on" : vids.length}</b></span>`
      : "";
    const compactFront = !!(this._config.front_panel_only && eth.length <= 24);

    const chips = offline
      ? [
          `<span class="chip bad">Offline <b style="color:#ff8a80">${esc(fmtDur(conn.down_now))}</b></span>`,
          !compactFront && a.health ? `<span class="chip bad">Health <b style="color:#ff8a80">${esc(a.health.score)}</b></span>` : "",
        ].join("")
      : [
      !compactFront ? `<span class="chip">Up <b>${esc(fmtUptime(sys.uptime))}</b></span>` : "",
      sys.cpu != null ? `<span class="chip">CPU <b>${esc(sys.cpu)}%</b></span>` : "",
      !compactFront && !firewall ? `<span class="chip">Ports <b>${esc(totals.up)}/${esc(totals.total)}</b></span>` : "",
      `<span class="chip">&darr; <b>${esc(fmtRate(totals.in))}</b> &uarr; <b>${esc(fmtRate(totals.out))}</b></span>`,
      totals.day_in != null
        ? `<span class="chip">Today <b>&darr;${esc(fmtBytes(totals.day_in))} &uarr;${esc(fmtBytes(totals.day_out))}</b></span>`
        : "",
      poe ? `<span class="chip">PoE <b>${esc(poe.used)}/${esc(poe.budget)} W</b></span>` : "",
      !compactFront && a.health ? `<span class="chip ${a.health.grade === "critical" ? "bad" : ""}">Health <b style="color:${GRADE_COLORS[a.health.grade]}">${esc(a.health.score)}</b></span>` : "",
      ...badSensors.map((s) => `<span class="chip bad">${esc(s.name)}: ${esc(s.status)}</span>`),
      conn.outages_24h ? `<span class="chip ${conn.down_24h >= 300 ? "bad" : ""}">Outages 24 h <b>${esc(conn.outages_24h)}</b></span>` : "",
      conn.path_drops_24h ? `<span class="chip" title="The device kept running (uptime unchanged), only the network path to it dropped">Path drops 24 h <b>${esc(conn.path_drops_24h)}</b></span>` : "",
      vlanChip,
    ].join("");

    const selected = this._selected[item.entity];
    if (this._config.front_panel_only) {
      const svg = firewall
        ? this._renderFirewallPanel(firewall, eth, physicalItem, selected)
        : isMx67w(sys, item)
        ? this._renderMx67wPanel(eth, item, selected)
        : isCisco1111x(sys, item)
        ? this._renderCisco1111xPanel(eth, item, selected)
        : isCisco2901(sys, item)
        ? this._renderCisco2901Panel(eth, item, selected)
        : this._renderPanel(item, sys, eth, lagColor, selected, a.sensors || [], poe, 0);
      const wide = eth.length > 24 ? " wide" : "";
      const compact = compactFront ? " compact" : "";
      const detail = selected != null
        ? ports.some((p) => p.i === selected)
          ? this._renderDetail(item, ports.find((p) => p.i === selected), lagColor)
          : firewall && selected < 0
          ? this._renderFirewallUnmonitoredDetail(item, selected, firewall)
          : ""
        : "";
      return `<div class="sw faceplate${wide}${compact}"><div class="face-title">${esc(title)}</div><div class="chips">${chips}</div><div class="panel">${svg}</div>${detail}</div>`;
    }
    const smallDevice = isMx75(sys) || isMx67w(sys, item) || (sys.layout === "row" ? eth.length <= 12 : this._layout(item, eth, false, sys).copper.length <= 8);
    const svg = firewall
      ? this._renderFirewallPanel(firewall, eth, physicalItem, selected)
      : isMx67w(sys, item)
      ? this._renderMx67wPanel(eth, item, selected)
      : isCisco1111x(sys, item)
      ? this._renderCisco1111xPanel(eth, item, selected)
      : isCisco2901(sys, item)
      ? this._renderCisco2901Panel(eth, item, selected)
      : this._narrow && !smallDevice
      ? this._renderStacked(item, sys, eth, lagColor, selected, a.sensors || [], poe)
      : this._renderPanel(item, sys, eth, lagColor, selected, a.sensors || [], poe, this._narrow ? 3 : 0);

    const legend = vlanOn
      ? [
          ...vids.map((v) => {
            const name = (sys.vlans || {})[String(v)];
            return `<span class="lg"><i style="background:${vlanColor[v]}"></i>VLAN ${esc(v)}${name && name !== `VLAN${v}` && name !== String(v) ? ` &middot; ${esc(name)}` : ""}</span>`;
          }),
          `<span class="lg"><i style="background:transparent;border:1px solid #bbb;border-radius:50%"></i>dots = tagged</span>`,
        ].join("")
      : [
      ...lags.map(
        (lag) =>
          `<span class="lg"><i style="background:${lagColor[lag.n]}"></i>${esc(lag.n)} &middot; ${esc(
            speedLabel(lag.spd),
          )}${lag.mem && lag.mem.length ? ` &middot; ${esc(lag.mem.join("+"))}` : ""}</span>`,
      ),
      // only the speed classes that are in use on this device
      ...SPEED_COLORS.filter(([limit], i) =>
        ports.some((p) => p.k !== "lag" && p.up && p.spd >= limit && (i === 0 || p.spd < SPEED_COLORS[i - 1][0])),
      ).map(([, color, label]) => `<span class="lg"><i style="background:${color}"></i>${label}</span>`),
    ].join("");

    const hist = this._history[item.entity] || { in: [], out: [] };
    const traffic = `
      <div class="box">
        <h4>Traffic <span><span style="color:${IN_COLOR}">&darr; ${esc(fmtRate(totals.in))}</span> &nbsp; <span style="color:${OUT_COLOR}">&uarr; ${esc(fmtRate(totals.out))}</span></span></h4>
        ${this._renderSpark(hist)}
      </div>`;
    const poeBox = poe
      ? `
      <details class="box" data-poe="${esc(item.entity)}" ${this._poeOpen[item.entity] ? "open" : ""}>
        <summary><h4>PoE <span>${esc(poe.used)} W of ${esc(poe.budget)} W</span></h4></summary>
        <div class="bar"><i style="width:${Math.min(100, poe.budget ? (poe.used / poe.budget) * 100 : 0).toFixed(1)}%"></i></div>
        <div class="muted">${esc(poe.ports)} powered device${poe.ports === 1 ? "" : "s"} &middot; ${poe.on ? "PSE on" : "PSE off"}</div>
        ${this._renderPoeList(item, eth)}
      </details>`
      : "";

    const detail =
      selected != null
        ? ports.some((p) => p.i === selected)
          ? this._renderDetail(item, ports.find((p) => p.i === selected), lagColor)
          : firewall && selected < 0
          ? this._renderFirewallUnmonitoredDetail(item, selected, firewall)
          : ""
        : this._renderNeighbors(item, eth, a.routing || {});

    return `
      <div class="sw">
        <div class="hdr">
          <div class="ttl">
            <span class="state ${offline ? "off" : ""}"></span>
            ${this._narrow && smallDevice && item.logo ? `<img class="hlogo" src="${esc(item.logo)}" alt="">` : ""}
            <div style="min-width:0">
              <div class="name">${esc(title)}</div>
              <div class="sub">${esc(subParts.join(" · "))}</div>
            </div>
          </div>
          <div class="chips">${chips}</div>
        </div>
        ${offline ? this._renderOffline(conn) : ""}
        <div class="panel ${offline ? "dim" : ""}">${svg}</div>
        ${otherMeasured.length ? this._renderOtherMeasured(item, otherMeasured) : ""}
        <div class="legend ${offline ? "dim" : ""}">${legend}</div>
        <div class="row">${this._renderHealth(a.health, a.stp, conn)}${offline ? "" : traffic}${offline ? "" : poeBox}</div>
        ${offline ? "" : `<div class="row">${detail}</div>`}
      </div>`;
  }

  _renderOffline(conn) {
    const lastSeen = conn.last_seen ? `${fmtAgo(Date.now() / 1000 - conn.last_seen)} ago` : "never";
    const since = conn.since ? new Date(conn.since * 1000).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "-";
    const extra = conn.outages_24h > 1 ? ` &middot; ${esc(conn.outages_24h)} outages in 24 h (${esc(fmtDur(conn.down_24h))})` : "";
    return `<div class="offline"><span class="dot"></span><div>
      <div class="big">OFFLINE</div>
      <div class="txt">No SNMP answer since ${esc(since)} (${esc(fmtDur(conn.down_now))}) &middot; last data ${esc(lastSeen)}${extra}<br>The panel below shows the last known state.</div>
    </div></div>`;
  }

  _physicalPorts(sys, ports, item = {}) {
    const identity = `${sys.name || ""} ${sys.model || ""} ${sys.descr || ""} ${item.name || ""} ${item.model || ""} ${item.descr || ""}`;
    const firewall = firewallProfile(sys, item);
    if (firewall) {
      const mappedNames = new Set(Object.values(item.physical_port_map || {}).map(String));
      const front = ports
        .filter((p) => new RegExp(`^Ethernet1\\/[1-${firewall.copper + firewall.sfp}]$`, "i").test(p.n) || mappedNames.has(p.n) || /^management$/i.test(p.n))
        .sort((a, b) => {
          const number = (p) => {
            const direct = p.n.match(/^Ethernet1\/(\d+)$/i);
            if (direct) return Number(direct[1]);
            const mapped = Object.entries(item.physical_port_map || {}).find(([, name]) => String(name) === p.n);
            return mapped ? Number(mapped[0]) : /^management$/i.test(p.n) ? firewall.copper + firewall.sfp + 1 : 99;
          };
          return number(a) - number(b);
        });
      return { front, other: [] };
    }
    if (isCisco1111x(sys, item)) {
      const front = ports.filter((p) => /^(?:Gi|GigabitEthernet)0\/(?:0\/[01]|1\/[0-7])$/i.test(p.n))
        .sort((a, b) => {
          const aLan = a.n.match(/0\/1\/(\d+)$/i);
          const bLan = b.n.match(/0\/1\/(\d+)$/i);
          const aWan = a.n.match(/0\/0\/(\d+)$/i);
          const bWan = b.n.match(/0\/0\/(\d+)$/i);
          const order = (lan, wan) => lan ? Number(lan[1]) : 8 + Number(wan?.[1] || 0);
          return order(aLan, aWan) - order(bLan, bWan);
        });
      return { front, other: [] };
    }
    if (isCisco2901(sys, item)) {
      const front = ports.filter((p) => /^(?:Gi|GigabitEthernet)0\/(?:0|1)$/i.test(p.n) || /^(?:Gi|GigabitEthernet)0\/1\/0$/i.test(p.n))
        .map((p) => /0\/1\/0$/i.test(p.n) ? { ...p, bp_cage: true } : p)
        .sort((a, b) => {
          const portIndex = (p) => /0\/0$/i.test(p.n) ? 0 : /0\/1$/i.test(p.n) ? 1 : 2;
          return portIndex(a) - portIndex(b);
        });
      const frontIds = new Set(front.map((p) => p.i));
      return { front, other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
    }
    if (isMx67w(sys, item)) {
      const front = ports.filter((p) => /^port[1-5]$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0))
        .map((p) => {
          const number = Number(p.n.match(/\d+$/)?.[0]);
          const label = number === 1 ? "WAN 1" : number === 2 ? "WAN/LAN 2" : `LAN ${number}`;
          return { ...p, bp_label: label, ...(number === 1 ? { bp_wan: true } : {}) };
        });
      const frontIds = new Set(front.map((p) => p.i));
      return { front, other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
    }
    // The MX75's rear port panel is WAN1 (1GbE SFP), WAN2-3 (RJ45),
    // followed by ten dedicated LAN RJ45 ports (LAN1-10).
    if (isMx75(sys)) {
      const front = ports.filter((p) => /^port(?:[1-9]|1[0-3])$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      if (front.length) {
        const frontIds = new Set(front.map((p) => p.i));
        return { front, other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
      }
    }
    // C9300-48UXM with the installed C9300-NM-8X: 48 copper access jacks
    // (1-36 multigig, 37-48 multigig/10G) and eight SFP+ module cages.
    // IOS also exposes alternate-speed, stack, app-hosting and management
    // interfaces; those are measured but are not front-panel ports.
    if (/^c9300-1(?:\.|$)/i.test(sys.name || "")) {
      const copper = ports.filter((p) =>
        /^(?:Tw|TwentyFiveGigE)1\/0\/(?:[1-9]|[12]\d|3[0-6])$/i.test(p.n) ||
        /^(?:Te|TenGigabitEthernet)1\/0\/(?:3[7-9]|4[0-8])$/i.test(p.n),
      ).map((p) => ({ ...p, bp_copper: true }));
      const uplinks = ports.filter((p) => /^(?:Te|TenGigabitEthernet)1\/1\/[1-8]$/i.test(p.n));
      const byPortNumber = (a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0);
      copper.sort(byPortNumber);
      uplinks.sort(byPortNumber);
      const front = [...copper, ...uplinks];
      const frontIds = new Set(front.map((p) => p.i));
      return { front, other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
    }
    // The MS390-48UX inventory identifies 48 access ports plus an
    // MA-MOD-8X10G module, whose eight cages use Te1/1/1-8 interface names.
    if (/ms390-48ux/i.test(identity)) {
      const copper = ports.filter((p) =>
        /^(?:Gi|GigabitEthernet|Te|TenGigabitEthernet|Tw|Twe|TwentyFiveGigE)1\/0\/(?:[1-9]|[1-3]\d|4[0-8])$/i.test(p.n),
      ).map((p) => ({ ...p, bp_copper: true }))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const uplinks = ports.filter((p) => /^(?:Te|TenGigabitEthernet)1\/1\/[1-8]$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const front = [...copper, ...uplinks];
      if (copper.length >= 48) {
        const frontIds = new Set(front.map((p) => p.i));
        return { front, other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
      }
    }
    // The C9200CX-8UXG-2X has four mGig RJ45 downlinks followed by four
    // 1G RJ45 downlinks, then two SFP+ uplinks. IOS names the copper
    // mGig ports Te1/0/5-8, so force them to render as copper jacks.
    if (/c9200cx-8uxg-2x/i.test(identity)) {
      const multig = ports.filter((p) => /^(?:Te|TenGigabitEthernet)1\/0\/[5-8]$/i.test(p.n))
        .map((p) => ({ ...p, bp_copper: true }))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const oneGig = ports.filter((p) => /^(?:Gi|GigabitEthernet)1\/0\/[1-4]$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const uplinks = ports.filter((p) => /^(?:Te|TenGigabitEthernet)1\/1\/[1-2]$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const front = [...multig, ...oneGig, ...uplinks];
      if (multig.length === 4 && oneGig.length === 4) {
        const frontIds = new Set(front.map((p) => p.i));
        return { front, other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
      }
    }
    // The C9200CX-12P/T-2X2G has a 12-port downlink bank, separate 1G
    // copper uplinks, and two fixed 10G SFP+ cages. The 12T has a third
    // copper PD uplink; preserve that distinct group if IOS reports it.
    if (/c9200cx-12[pt]-2x2g/i.test(identity)) {
      const access = ports.filter((p) =>
        /^(?:Gi|GigabitEthernet)1\/0\/(?:[1-9]|1[0-2])$/i.test(p.n),
      ).sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const copperUplinks = ports.filter((p) =>
        /^(?:Gi|GigabitEthernet)1\/1\/(?:[1-5])$/i.test(p.n),
      ).sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const fiberUplinks = ports.filter((p) => /^(?:Te|TenGigabitEthernet)1\/1\/[1-4]$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      const front = [...access, ...copperUplinks, ...fiberUplinks];
      if (access.length >= 12) {
        const frontIds = new Set(front.map((p) => p.i));
        return {
          front,
          groupBreaks: copperUplinks.length === 3 ? [12, 14] : [12],
          other: ports.filter((p) => !frontIds.has(p.i) && p.up),
        };
      }
    }
    // The WS-C3560CPD-8PT-S has eight PoE downlinks and two copper uplinks.
    if (/ws-c3560cpd-8pt-s/i.test(identity)) {
      const front = ports.filter((p) => /^(?:Gi|GigabitEthernet)(?:0\/[1-9]|0\/10|1\/0\/(?:[1-9]|10))$/i.test(p.n))
        .sort((a, b) => Number(a.n.match(/\d+$/)?.[0] || 0) - Number(b.n.match(/\d+$/)?.[0] || 0));
      if (front.length >= 8) {
        const frontIds = new Set(front.map((p) => p.i));
        return { front, groupBreaks: [8], other: ports.filter((p) => !frontIds.has(p.i) && p.up) };
      }
    }
    return { front: ports, other: [] };
  }

  _renderOtherMeasured(item, ports) {
    const rows = ports.map((p) => `<div class="li" data-port="${p.i}" data-entity="${esc(item.entity)}">
      <span class="p" title="${esc(p.n)}">${esc(shortPort(p.n))}</span>
      <span class="n">${p.up ? "Up" : "Down"} · ${esc(speedLabel(p.spd))}</span>
      <span class="r">↓${esc(fmtRate(p.in))} ↑${esc(fmtRate(p.out))}</span></div>`).join("");
    return `<div class="box"><h4>Other measured interfaces <span>${ports.length} · not front-panel jacks</span></h4><div class="list">${rows}</div></div>`;
  }

  _renderFirewallPanel(profile, ports, item = {}, selected = null) {
    // Cisco calls these connector-bearing faces the I/O or rear panel. The
    // decorative front faces of these desktop appliances have no ports/LEDs.
    // Keep visible air between physical connectors. The 1210 has two banks
    // of four RJ45 jacks; the wider gap reflects the break between those
    // banks on the chassis.
    const LEFT = 150;
    const JACK_W = 46;
    const PITCH = 60;
    const GROUP_GAP = profile.copper > 4 ? 16 : 0;
    const copperWidth = profile.copper * PITCH + GROUP_GAP;
    const sfpWidth = profile.sfp ? 64 : 0;
    const managementWidth = 58;
    const W = LEFT + copperWidth + sfpWidth + managementWidth + 34;
    const H = 154;
    const measured = new Map(ports.map((p) => [Number(p.n.match(/Ethernet1\/(\d+)$/i)?.[1]), p]));
    for (const [port, interfaceName] of Object.entries(item.physical_port_map || {})) {
      const p = ports.find((candidate) => candidate.n === String(interfaceName));
      if (p && Number.isInteger(Number(port))) measured.set(Number(port), p);
    }
    const management = ports.find((p) => /^management$/i.test(p.n));
    const portSlot = (label, x, fiber = false, measuredPort = null, fallbackId = null) => {
      const p = measuredPort ?? (fiber ? undefined : measured.get(Number(label.match(/\d+$/)?.[0])));
      const blink = p?.up ? blinkDuration(Math.max(p.in || 0, p.out || 0)) : null;
      const linkColor = p?.up ? speedColor(p.spd) : "#262626";
      const activityColor = p?.up ? "#76ff03" : "#262626";
      const status = p ? (p.up ? speedLabel(p.spd) : p.adm ? "no link" : "disabled") : "link telemetry unavailable";
      const title = [`Port ${p?.n || label}${p?.a ? ` (${p.a})` : ""}`, status, p?.up ? `in ${fmtRate(p.in)} / out ${fmtRate(p.out)}` : ""].filter(Boolean).join("\n");
      const portIndex = p ? p.i : fallbackId;
      const isSelected = selected === portIndex;
      const link = `<rect x="${x + 4}" y="53.5" width="9" height="3.2" rx="1" fill="${linkColor}"${p?.up ? ` style="filter:drop-shadow(0 0 3px ${linkColor})"` : ""}/>`;
      const activity = `<rect class="act ${blink ? "on" : ""}" x="${x + JACK_W - 13}" y="53.5" width="9" height="3.2" rx="1" fill="${activityColor}" ${blink ? `style="--d:${blink}s"` : ""}/>`;
      const disabledX = p && !p.adm ? `<path d="M${x + 14} 61 L${x + JACK_W - 14} 83 M${x + JACK_W - 14} 61 L${x + 14} 83" stroke="#ff5252" stroke-width="2"/>` : "";
      return `<g class="port ${isSelected ? "sel" : ""}" ${portIndex != null ? `data-port="${portIndex}" data-entity="${esc(item.entity)}"` : ""}>
        <title>${esc(title)}</title>
        <text x="${x + JACK_W / 2}" y="42" text-anchor="middle" fill="#d8e0e4" font-size="10" font-weight="600">${esc(label)}</text>
        <rect class="body" x="${x}" y="51" width="${JACK_W}" height="36" rx="4" fill="#141414" stroke="${p?.up ? speedColor(p.spd) : "#444"}" stroke-width="1.4"${p?.up ? ` style="filter:drop-shadow(0 0 2px ${speedColor(p.spd)}66)"` : ""}/>
        ${fiber
          ? `<rect x="${x + 7}" y="58" width="${JACK_W - 14}" height="20" rx="2" fill="url(#bp-fw-jack)" stroke="#333"/><rect x="${x + 12}" y="63" width="${JACK_W - 24}" height="10" rx="1" fill="#000"/>`
          : `<path d="M${x + 8} 58 H${x + JACK_W - 8} V${51 + 36 - 13} H${x + JACK_W - 15} V${51 + 36 - 8} H${x + 15} V${51 + 36 - 13} H${x + 8} Z" fill="url(#bp-fw-jack)" stroke="#2c2c2c"/><path d="M${x + 13} 60 h${JACK_W - 26}" stroke="#7a6a20" stroke-width="2" stroke-dasharray="2 2" opacity="${p?.up ? 0.9 : 0.35}"/>`}
        ${link}${activity}${disabledX}
      </g>`;
    };
    let x = LEFT;
    const dataPorts = [];
    for (let n = 1; n <= profile.copper; n += 1) {
      if (profile.copper > 4 && n === 5) x += GROUP_GAP;
      dataPorts.push(portSlot(`Ethernet1/${n}`, x, false, null, -n));
      x += PITCH;
    }
    for (let n = 1; n <= profile.sfp; n += 1) {
      x += profile.copper ? 8 : 0;
      dataPorts.push(portSlot(`SFP ${profile.copper + n}`, x, true, null, -(100 + profile.copper + n)));
      x += PITCH;
    }
    x += 8;
    dataPorts.push(portSlot("MGMT", x, false, management, -200));
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}px" style="max-width:min(${W}px,100%);height:auto;display:block;margin:8px auto 0" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)">
      <defs><linearGradient id="bp-fw-chassis" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--_bp-ch, #39434a)"/><stop offset="1" style="stop-color:color-mix(in srgb, var(--_bp-ch, #39434a) 40%, #000)"/></linearGradient><linearGradient id="bp-fw-jack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050505"/><stop offset="1" stop-color="#1a1a1a"/></linearGradient></defs>
      <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="10" fill="url(#bp-fw-chassis)" style="stroke:color-mix(in srgb, var(--_bp-a, #00bceb) 55%, transparent)" stroke-width="1.5"/>
      <circle cx="12" cy="35" r="3.2" fill="#000" stroke="#555"/><circle cx="12" cy="119" r="3.2" fill="#000" stroke="#555"/>
      <circle cx="${W - 12}" cy="35" r="3.2" fill="#000" stroke="#555"/><circle cx="${W - 12}" cy="119" r="3.2" fill="#000" stroke="#555"/>
      <text x="26" y="39" style="fill:var(--_bp-a, #00bceb)" font-size="12" font-weight="700">CISCO</text>
      <text x="26" y="58" fill="#e0e0e0" font-size="9">${esc(profile.model)}</text>
      <text x="26" y="75" fill="#9da8ad" font-size="8" letter-spacing="1">NETWORK PORTS</text>
      <text x="26" y="132" style="fill:color-mix(in srgb, var(--_bp-a, #00bceb) 45%, transparent)" font-size="8" letter-spacing="2">BACKPLANE</text>
      <rect x="${LEFT - 8}" y="102" width="${W - LEFT - 20}" height="28" rx="4" fill="#141a1e" stroke="#333d43" opacity=".9"/>
      ${dataPorts.join("")}
      <text x="${W - 22}" y="145" text-anchor="end" fill="#849197" font-size="8">Cisco hardware layout · connector side</text>
    </svg>`;
  }

  _renderFirewallUnmonitoredDetail(item, selected, profile) {
    let label = "Management";
    if (selected > -100) label = `Ethernet1/${-selected}`;
    else if (selected > -200) label = `SFP ${-selected - 100}`;
    return `<div class="box" style="flex-basis:100%"><h4>${esc(profile.model)} · ${esc(label)}<span class="close" data-close="1" data-entity="${esc(item.entity)}">close &times;</span></h4><div class="muted">No SNMP interface row is available for this physical jack, so link state and traffic counters cannot be reported.</div></div>`;
  }

  _renderMx67wPanel(ports, item = {}, selected = null) {
    // MX67W connector side: one separated Internet jack, then a bank of four
    // LAN/WAN jacks, with antennas and the USB/power/reset hardware shown at
    // the ends. Only Ethernet ports have network activity telemetry.
    const W = 760;
    const H = 154;
    const byName = new Map(ports.map((p) => [p.n.toLowerCase(), p]));
    const labels = ["WAN 1", "WAN/LAN 2", "LAN 3", "LAN 4", "LAN 5"];
    const positions = [280, 370, 424, 478, 532];
    const JACK_W = 46;
    const JACK_H = 36;
    const jacks = labels.map((label, i) => {
      const port = byName.get(`port${i + 1}`);
      const x = positions[i];
      const blink = port?.up ? blinkDuration(Math.max(port.in || 0, port.out || 0)) : null;
      const linkColor = port?.up ? speedColor(port.spd) : "#262626";
      const activityColor = port?.up ? "#76ff03" : "#262626";
      const status = port ? (port.up ? speedLabel(port.spd) : port.adm ? "no link" : "disabled") : "link telemetry unavailable";
      const title = [`Port ${port?.n || label}${port?.a ? ` (${port.a})` : ""}`, status, port?.up ? `in ${fmtRate(port.in)} / out ${fmtRate(port.out)}` : ""].filter(Boolean).join("\n");
      const isSelected = port && selected === port.i;
      const disabledX = port && !port.adm ? `<path d="M${x + 14} 68 L${x + JACK_W - 14} 90 M${x + JACK_W - 14} 68 L${x + 14} 90" stroke="#ff5252" stroke-width="2"/>` : "";
      return `<g class="port ${isSelected ? "sel" : ""}" ${port ? `data-port="${port.i}" data-entity="${esc(item.entity)}"` : ""}>
        <title>${esc(title)}</title>
        <text x="${x + JACK_W / 2}" y="51" text-anchor="middle" fill="${i < 2 ? "#40c4ff" : "#d8e0e4"}" font-size="10" font-weight="600">${esc(label)}</text>
        <rect class="body" x="${x}" y="58" width="${JACK_W}" height="${JACK_H}" rx="4" fill="#141414" stroke="${port?.up ? speedColor(port.spd) : "#444"}" stroke-width="1.4"${port?.up ? ` style="filter:drop-shadow(0 0 2px ${speedColor(port.spd)}66)"` : ""}/>
        <path d="M${x + 8} 65 H${x + JACK_W - 8} V${58 + JACK_H - 13} H${x + JACK_W - 15} V${58 + JACK_H - 8} H${x + 15} V${58 + JACK_H - 13} H${x + 8} Z" fill="url(#bp-mx67w-jack)" stroke="#2c2c2c"/>
        <path d="M${x + 13} 67 h${JACK_W - 26}" stroke="#7a6a20" stroke-width="2" stroke-dasharray="2 2" opacity="${port?.up ? 0.9 : 0.35}"/>
        <rect x="${x + 4}" y="60.5" width="9" height="3.2" rx="1" fill="${linkColor}"${port?.up ? ` style="filter:drop-shadow(0 0 3px ${linkColor})"` : ""}/>
        <rect class="act ${blink ? "on" : ""}" x="${x + JACK_W - 13}" y="60.5" width="9" height="3.2" rx="1" fill="${activityColor}" ${blink ? `style="--d:${blink}s"` : ""}/>
        ${disabledX}
      </g>`;
    }).join("");
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}px" style="max-width:min(${W}px,100%);height:auto;display:block;margin:8px auto 0" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)">
      <defs><linearGradient id="bp-mx67w-chassis" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--_bp-ch, #39434a)"/><stop offset="1" style="stop-color:color-mix(in srgb, var(--_bp-ch, #39434a) 40%, #000)"/></linearGradient><linearGradient id="bp-mx67w-jack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050505"/><stop offset="1" stop-color="#1a1a1a"/></linearGradient></defs>
      <rect x="2" y="18" width="${W - 4}" height="116" rx="12" fill="url(#bp-mx67w-chassis)" style="stroke:color-mix(in srgb, var(--_bp-a, #00bceb) 55%, transparent)" stroke-width="1.5"/>
      <path d="M22 32v-19q0-7 7-7t7 7v19M724 32v-19q0-7 7-7t7 7v19" fill="none" stroke="#78858b" stroke-width="4" stroke-linecap="round"/>
      <text x="28" y="67" style="fill:var(--_bp-a, #00bceb)" font-size="12" font-weight="700">MERAKI</text><text x="28" y="84" fill="#e0e0e0" font-size="10">MX67W</text>
      <text x="28" y="105" fill="#9da8ad" font-size="8" letter-spacing="1">WIRELESS WAN</text>
      <rect x="218" y="64" width="28" height="22" rx="2" fill="#070b0e" stroke="#65737a"/><text x="232" y="100" text-anchor="middle" fill="#aab5ba" font-size="8">USB</text>
      ${jacks}
      <circle cx="635" cy="75" r="8" fill="#070b0e" stroke="#77838a"/><circle cx="635" cy="75" r="3" fill="#2a353b"/><text x="635" y="98" text-anchor="middle" fill="#aab5ba" font-size="8">POWER</text>
      <circle cx="675" cy="75" r="4" fill="#070b0e" stroke="#77838a"/><text x="675" y="98" text-anchor="middle" fill="#aab5ba" font-size="8">RESET</text>
      <text x="${W - 24}" y="148" text-anchor="end" fill="#849197" font-size="8">Meraki MX67W · rear panel</text>
    </svg>`;
  }

  _renderCisco1111xPanel(ports, item = {}, selected = null) {
    const W = 940;
    const H = 202;
    const byName = new Map(ports.map((p) => [p.n.replace(/^GigabitEthernet/i, "Gi").toLowerCase(), p]));
    const jack = (name, label, x, y, fiber = false) => {
      const p = byName.get(name.toLowerCase());
      const color = p?.up ? speedColor(p.spd) : "#262626";
      const blink = p?.up ? blinkDuration(Math.max(p.in || 0, p.out || 0)) : null;
      const isSelected = p && selected === p.i;
      const title = [`${label} · ${p?.n || name}`, p ? (p.up ? speedLabel(p.spd) : p.adm ? "no link" : "disabled") : "link telemetry unavailable", p?.up ? `in ${fmtRate(p.in)} / out ${fmtRate(p.out)}` : ""].filter(Boolean).join("\n");
      const socket = fiber
        ? `<rect x="${x + 7}" y="${y + 8}" width="32" height="19" rx="2" fill="url(#bp-1111x-jack)" stroke="#333"/><rect x="${x + 12}" y="${y + 13}" width="22" height="9" fill="#000"/>`
        : `<path d="M${x + 8} ${y + 7} H${x + 38} V${y + 23} H${x + 31} V${y + 28} H${x + 15} V${y + 23} H${x + 8} Z" fill="url(#bp-1111x-jack)" stroke="#2c2c2c"/><path d="M${x + 13} ${y + 9} h20" stroke="#7a6a20" stroke-width="2" stroke-dasharray="2 2" opacity="${p?.up ? 0.9 : 0.35}"/>`;
      const xmark = p && !p.adm ? `<path d="M${x + 14} ${y + 10}l18 19m0-19L${x + 14} ${y + 29}" stroke="#ff5252" stroke-width="2"/>` : "";
      return `<g class="port ${isSelected ? "sel" : ""}" ${p ? `data-port="${p.i}" data-entity="${esc(item.entity)}"` : ""}>
        <title>${esc(title)}</title><text x="${x + 23}" y="${y - 6}" text-anchor="middle" fill="${label.startsWith("WAN") ? "#40c4ff" : "#d8e0e4"}" font-size="9" font-weight="600">${esc(label)}</text>
        <rect class="body" x="${x}" y="${y}" width="46" height="36" rx="4" fill="#141414" stroke="${p?.up ? speedColor(p.spd) : "#444"}" stroke-width="1.4"${p?.up ? ` style="filter:drop-shadow(0 0 2px ${speedColor(p.spd)}66)"` : ""}/>
        <rect x="${x + 4}" y="${y + 2.5}" width="9" height="3.2" rx="1" fill="${color}"${p?.up ? ` style="filter:drop-shadow(0 0 3px ${color})"` : ""}/>
        <rect class="act ${blink ? "on" : ""}" x="${x + 33}" y="${y + 2.5}" width="9" height="3.2" rx="1" fill="${p?.up ? "#76ff03" : "#262626"}" ${blink ? `style="--d:${blink}s"` : ""}/>
        ${socket}${xmark}</g>`;
    };
    // Cisco numbers the switch block 0,2,4,6 across the upper row and
    // 1,3,5,7 across the lower row.
    const lan = Array.from({ length: 8 }, (_, n) => {
      const row = n % 2;
      const col = Math.floor(n / 2);
      return jack(`Gi0/1/${n}`, `LAN ${n}`, 304 + col * 58, 57 + row * 65);
    });
    const wan = [
      jack("Gi0/0/1", "WAN · GE0/0/1", 566, 84),
      jack("Gi0/0/0", "WAN · GE0/0/0", 640, 84),
      jack("Gi0/0/0", "SFP combo", 696, 84, true),
    ].join("");
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}px" style="max-width:min(${W}px,100%);height:auto;display:block;margin:8px auto 0" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)">
      <defs><linearGradient id="bp-1111x-case" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--_bp-ch, #39434a)"/><stop offset="1" style="stop-color:color-mix(in srgb, var(--_bp-ch, #39434a) 40%, #000)"/></linearGradient><linearGradient id="bp-1111x-jack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050505"/><stop offset="1" stop-color="#1a1a1a"/></linearGradient></defs>
      <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="10" fill="url(#bp-1111x-case)" style="stroke:color-mix(in srgb, var(--_bp-a, #00bceb) 55%, transparent)" stroke-width="1.5"/>
      <circle cx="12" cy="38" r="3.2" fill="#000" stroke="#555"/><circle cx="12" cy="164" r="3.2" fill="#000" stroke="#555"/><circle cx="${W - 12}" cy="38" r="3.2" fill="#000" stroke="#555"/><circle cx="${W - 12}" cy="164" r="3.2" fill="#000" stroke="#555"/>
      <text x="26" y="43" style="fill:var(--_bp-a, #00bceb)" font-size="12" font-weight="700">CISCO</text><text x="26" y="62" fill="#e0e0e0" font-size="10">1111X-8P</text><text x="26" y="80" fill="#9da8ad" font-size="8" letter-spacing="1">8-PORT SWITCH</text>
      <rect x="24" y="96" width="232" height="58" rx="4" fill="#252b2e" stroke="#414a4e"/><path d="M34 105h212M34 112h212M34 119h212M34 126h212M34 133h212M34 140h212" stroke="#5a6367" stroke-width="1" opacity=".65"/>
      <text x="284" y="39" fill="#9da8ad" font-size="8" letter-spacing="1">LAN SWITCH · 0, 2, 4, 6 ABOVE 1, 3, 5, 7</text>
      ${lan.join("")}
      <text x="564" y="66" fill="#9da8ad" font-size="8" letter-spacing="1">WAN · ONE RJ45 + COMBO RJ45/SFP</text>${wan}
      <rect x="790" y="75" width="38" height="24" rx="2" fill="#070b0e" stroke="#65737a"/><text x="809" y="111" text-anchor="middle" fill="#aab5ba" font-size="8">USB</text>
      <rect x="844" y="75" width="38" height="24" rx="2" fill="#070b0e" stroke="#65737a"/><text x="863" y="111" text-anchor="middle" fill="#aab5ba" font-size="8">CONSOLE</text>
      <circle cx="797" cy="143" r="4" fill="#151a1d" stroke="#7b8589"/><text x="807" y="146" fill="#aab5ba" font-size="8">RESET</text><circle cx="862" cy="143" r="4" fill="#151a1d" stroke="#7b8589"/><text x="872" y="146" fill="#aab5ba" font-size="8">POWER</text>
      <text x="${W - 22}" y="190" text-anchor="end" fill="#849197" font-size="8">Cisco C1111X-8P · I/O panel</text>
    </svg>`;
  }

  _renderCisco2901Panel(ports, item = {}, selected = null) {
    const W = 1060;
    const H = 174;
    const measured = new Map(ports.map((p) => [p.n.replace(/^GigabitEthernet/i, "Gi").toLowerCase(), p]));
    const jack = (name, label, x, fiber = false, y = 62) => {
      const p = measured.get(name.toLowerCase());
      const color = p?.up ? speedColor(p.spd) : "#262626";
      const blink = p?.up ? blinkDuration(Math.max(p.in || 0, p.out || 0)) : null;
      const isSelected = p && selected === p.i;
      const title = [`${label} · ${p?.n || name}`, p ? (p.up ? speedLabel(p.spd) : p.adm ? "no link" : "disabled") : "link telemetry unavailable", p?.up ? `in ${fmtRate(p.in)} / out ${fmtRate(p.out)}` : ""].filter(Boolean).join("\n");
      return `<g class="port ${isSelected ? "sel" : ""}" ${p ? `data-port="${p.i}" data-entity="${esc(item.entity)}"` : ""}>
        <title>${esc(title)}</title><text x="${x + 25}" y="${y - 8}" text-anchor="middle" fill="#d8e0e4" font-size="9" font-weight="600">${esc(label)}</text>
        <rect class="body" x="${x}" y="${y}" width="50" height="38" rx="4" fill="#141414" stroke="${p?.up ? speedColor(p.spd) : "#444"}" stroke-width="1.4"${p?.up ? ` style="filter:drop-shadow(0 0 2px ${speedColor(p.spd)}66)"` : ""}/>
        <rect x="${x + 4}" y="${y + 2.5}" width="9" height="3.2" rx="1" fill="${color}"${p?.up ? ` style="filter:drop-shadow(0 0 3px ${color})"` : ""}/><rect class="act ${blink ? "on" : ""}" x="${x + 37}" y="${y + 2.5}" width="9" height="3.2" rx="1" fill="${p?.up ? "#76ff03" : "#262626"}" ${blink ? `style="--d:${blink}s"` : ""}/>
        ${fiber ? `<rect x="${x + 9}" y="${y + 11}" width="32" height="19" rx="2" fill="url(#bp-2901-jack)" stroke="#333"/><rect x="${x + 14}" y="${y + 16}" width="22" height="9" fill="#000"/>` : `<path d="M${x + 9} ${y + 8} H${x + 41} V${y + 25} H${x + 34} V${y + 30} H${x + 16} V${y + 25} H${x + 9} Z" fill="url(#bp-2901-jack)" stroke="#2c2c2c"/><path d="M${x + 14} ${y + 10}h22" stroke="#7a6a20" stroke-width="2" stroke-dasharray="2 2" opacity="${p?.up ? 0.9 : 0.35}"/>`}
      </g>`;
    };
    const slots = [3, 2, 1, 0].map((slot, i) => {
      const x = 232 + i * 120;
      if (slot !== 0) return `<g><text x="${x + 52}" y="33" text-anchor="middle" fill="#c3c8c8" font-size="9">EHWIC ${slot}</text><rect x="${x}" y="40" width="104" height="98" rx="3" fill="#12181c" stroke="#7d8587"/><text x="${x + 52}" y="92" text-anchor="middle" fill="#62696b" font-size="8">empty slot</text></g>`;
      return `<g><text x="${x + 52}" y="33" text-anchor="middle" fill="#c3c8c8" font-size="9">EHWIC 0 · SUBSLOTS 0 / 1</text><rect x="${x}" y="40" width="104" height="98" rx="3" fill="#12181c" stroke="#7d8587"/>
        <rect x="${x + 5}" y="45" width="94" height="39" rx="2" fill="#222a2e" stroke="#687479"/><text x="${x + 52}" y="59" text-anchor="middle" fill="#e0e5e6" font-size="8">HWIC-16A</text><text x="${x + 52}" y="73" text-anchor="middle" fill="#9da8ad" font-size="7">16-port async · serial</text><rect x="${x + 38}" y="77" width="28" height="4" fill="#080b0e" stroke="#798489"/>
        <rect x="${x + 5}" y="89" width="94" height="44" rx="2" fill="#222a2e" stroke="#687479"/><text x="${x + 52}" y="101" text-anchor="middle" fill="#e0e5e6" font-size="8">HWIC-1GE-SFP</text>${jack("Gi0/1/0", "GE0/1/0", x + 27, true, 95)}</g>`;
    }).join("");
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}px" style="max-width:min(${W}px,100%);height:auto;display:block;margin:8px auto 0" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)">
      <defs><linearGradient id="bp-2901-case" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--_bp-ch, #39434a)"/><stop offset="1" style="stop-color:color-mix(in srgb, var(--_bp-ch, #39434a) 40%, #000)"/></linearGradient><linearGradient id="bp-2901-jack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050505"/><stop offset="1" stop-color="#1a1a1a"/></linearGradient></defs>
      <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="10" fill="url(#bp-2901-case)" style="stroke:color-mix(in srgb, var(--_bp-a, #00bceb) 55%, transparent)" stroke-width="1.5"/>
      <circle cx="12" cy="35" r="3.2" fill="#000" stroke="#555"/><circle cx="12" cy="139" r="3.2" fill="#000" stroke="#555"/><circle cx="${W - 12}" cy="35" r="3.2" fill="#000" stroke="#555"/><circle cx="${W - 12}" cy="139" r="3.2" fill="#000" stroke="#555"/>
      <text x="24" y="48" style="fill:var(--_bp-a, #00bceb)" font-size="12" font-weight="700">CISCO</text><text x="24" y="66" fill="#e0e0e0" font-size="10">2901 / K9</text><text x="24" y="83" fill="#9da8ad" font-size="8" letter-spacing="1">EHWIC · REAR I/O</text>
      <rect x="24" y="95" width="180" height="34" rx="3" fill="#151a1d" stroke="#384247"/><text x="34" y="108" fill="#9da8ad" font-size="7">AUX</text><rect x="68" y="103" width="32" height="12" fill="#050607" stroke="#65737a"/><text x="84" y="126" text-anchor="middle" fill="#aab5ba" font-size="7">CONSOLE</text><rect x="112" y="102" width="24" height="14" fill="#050607" stroke="#65737a"/><rect x="145" y="102" width="24" height="14" fill="#050607" stroke="#65737a"/><text x="140" y="126" text-anchor="middle" fill="#aab5ba" font-size="7">USB / CF</text>
      ${slots}<text x="808" y="33" text-anchor="middle" fill="#c3c8c8" font-size="9">BUILT-IN GIGABIT ETHERNET</text>
      ${jack("Gi0/0", "GE0/0", 770)}${jack("Gi0/1", "GE0/1", 836)}
      <text x="${W - 18}" y="158" text-anchor="end" fill="#849197" font-size="8">Cisco 2901 · installed HWIC-16A + HWIC-1GE-SFP</text>
    </svg>`;
  }

  _layout(item, eth, row = false, sys = {}) {
    if (isCisco2901(sys, item)) {
      return { copper: eth.filter((p) => !isCagePort(p)), fiber: eth.filter(isCagePort) };
    }
    if (isMx67w(sys, item)) return { copper: eth, fiber: [], groupBreaks: [1] };
    if (isMx75(sys)) {
      return {
        copper: eth.filter((p) => !/^port1$/i.test(p.n)),
        fiber: eth.filter((p) => /^port1$/i.test(p.n)),
        fiberFirst: true,
      };
    }
    // device describes its own front panel (bp-ports): one row in that order
    if (row) return { copper: eth, fiber: [] };
    const identity = `${sys.name || ""} ${sys.model || item.model || ""} ${sys.descr || item.descr || ""} ${item.name || ""} ${item.model || ""} ${item.descr || ""}`;
    const is9200cx12 = /c9200cx-12[pt]-2x2g/i.test(identity);
    const is9200cx8uxg = /c9200cx-8uxg-2x/i.test(identity);
    const is3560cpd = /ws-c3560cpd-8pt-s/i.test(identity);
    const modelGroups = is9200cx8uxg
      ? { groupBreaks: [4] }
      : is9200cx12
      ? { groupBreaks: eth.some((p) => /^(?:Gi|GigabitEthernet)1\/1\/5$/i.test(p.n)) ? [12, 14] : [12] }
      : is3560cpd ? { groupBreaks: [8] }
      : {};
    if (eth.some(isCagePort)) {
      return { copper: eth.filter((p) => !isCagePort(p)), fiber: eth.filter(isCagePort), ...modelGroups };
    }
    const cages = eth.filter(isCagePort);
    if (cages.length && item.sfp_ports == null && this._config.sfp_ports == null) {
      // mostly cages (spine / ToR switch): keep the port order, draw each as a cage
      if (cages.length * 2 >= eth.length) return { copper: eth, fiber: [] };
      return { copper: eth.filter((p) => !isCagePort(p)), fiber: cages };
    }
    let sfp = item.sfp_ports ?? this._config.sfp_ports;
    if (sfp == null && /ms390-48ux/i.test(`${sys.name || item.name || ""} ${sys.model || item.model || ""} ${sys.descr || item.descr || ""}`)) sfp = 8;
    if (sfp == null && is9200cx12) sfp = 2;
    if (sfp == null) sfp = eth.length === 28 || eth.length === 52 ? 4 : 0;
    sfp = Math.max(0, Math.min(sfp, eth.length));
    const copper = eth.slice(0, eth.length - sfp);
    const fiber = eth.slice(eth.length - sfp);
    // Cisco's 9200CX faceplate has a 12-port downlink bank, then separate
    // copper uplinks, then the SFP cages. Don't flow the copper uplinks into
    // the last columns of the downlink grid.
    return { copper, fiber, ...modelGroups };
  }

  _renderStacked(item, sys, eth, lagColor, selected, sensors, poe) {
    // phone: one chassis, two port banks stacked (1-12 above 13-24 + SFP)
    const top = this._renderPanel(item, sys, eth, lagColor, selected, sensors, poe, 1, true);
    const bottom = this._renderPanel(item, sys, eth, lagColor, selected, sensors, poe, 2, true);
    const width = Math.max(top.width, bottom.width);
    const overlap = 14;
    const height = top.height + bottom.height - overlap;
    const screws = [height * 0.25, height * 0.75]
      .map(
        (y) =>
          `<circle cx="12" cy="${y}" r="3.2" fill="#000" stroke="#555"/><circle cx="${width - 12}" cy="${y}" r="3.2" fill="#000" stroke="#555"/>`,
      )
      .join("");
    // brand block in the free space above the SFP cage
    const x0 = width - 26 - 2 * 54 + 4;
    const ledColor = (match) => {
      const found = sensors.find((x) => x.name.toLowerCase().includes(match));
      if (!found) return null;
      return { good: "#69f0ae", warning: "#ffb300", bad: "#ff5252" }[found.status] || "#555";
    };
    const leds = [
      ["PWR", ledColor("power") || "#69f0ae"],
      ["FAN", ledColor("fan")],
      ["PoE", poe ? (poe.on ? "#ffb300" : "#555") : null],
    ].filter((led) => led[1]);
    // only when the top bank reserves room for an SFP group (otherwise it would cover ports)
    const hasFiber = this._layout(item, eth, sys.layout === "row", sys).fiber.length > 0;
    const brandBlock = hasFiber && width - x0 > 80
      ? `${item.logo ? `<image href="${esc(item.logo)}" x="${x0}" y="18" width="100" height="38" preserveAspectRatio="xMinYMid meet"/>` : wordmark(sys.manufacturer, x0, 22, width - x0 - 22)}
        <text x="${x0}" y="${item.logo ? 70 : 62}" fill="#e0e0e0" font-size="11">${esc(clip(sys.model, 18))}</text>
        ${leds
          .map(
            ([label, color], i) =>
              `<circle cx="${x0 + 5 + i * 36}" cy="94" r="4" fill="${color}" style="filter:drop-shadow(0 0 3px ${color})"/><text x="${x0 + 12 + i * 36}" y="98" fill="#bdbdbd" font-size="9">${label}</text>`,
          )
          .join("")}`
      : "";
    return `<svg style="max-width:${Math.round(width * 2.6)}px;margin-top:8px" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)">
      ${top.defs}
      <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="10" fill="url(#bp-chassis)" style="stroke:color-mix(in srgb, var(--_bp-a) 55%, transparent)" stroke-width="1.5"/>
      <line x1="24" y1="${top.height - overlap / 2}" x2="${width - 24}" y2="${top.height - overlap / 2}" style="stroke:color-mix(in srgb, var(--_bp-a) 12%, transparent)" stroke-dasharray="3 4"/>
      ${screws}
      <g>${top.inner}</g>
      ${brandBlock}
      <g transform="translate(0 ${top.height - overlap})">${bottom.inner}</g>
    </svg>`;
  }

  _renderPanel(item, sys, eth, lagColor, selected, sensors, poe, part, bare = false) {
    const row = sys.layout === "row";
    const portLayout = this._layout(item, eth, row, sys);
    let { copper, fiber } = portLayout;
    let groupBreaks = portLayout.groupBreaks || [];
    const fiberFirst = !!portLayout.fiberFirst;
    const compact = part > 0;
    const fiberAll = fiber.length;
    const single = isMx75(sys) || (copper.length <= 8 && groupBreaks.length === 0) || (row && copper.length <= 12);
    if (compact && part !== 3) {
      const totalCols = Math.ceil(copper.length / 2);
      const split = Math.min(totalCols, Math.max(1, Math.ceil(totalCols / 2 / 6) * 6)) * 2;
      if (part === 1) {
        copper = copper.slice(0, split);
        fiber = [];
        groupBreaks = groupBreaks.filter((n) => n < copper.length);
      } else {
        copper = copper.slice(split);
        groupBreaks = groupBreaks.map((n) => n - split).filter((n) => n > 0 && n < copper.length);
      }
    }
    const PW = 46;
    const PH = 36;
    const PITCH = 54;
    const GROUP = 6;
    const GROUP_GAP = 12;
    const LEFT = compact ? 24 : 156;
    let TOP = 34;
    const ROW2 = TOP + PH + 24;
    const wanGap = single && copper.some(isWanPort) ? 16 : 0;
    const bankStarts = [0, ...groupBreaks];
    const bankEnds = [...groupBreaks, copper.length];
    const bankColumnStarts = [];
    let bankColumnCount = 0;
    bankStarts.forEach((start, idx) => {
      bankColumnStarts[idx] = bankColumnCount;
      bankColumnCount += Math.ceil((bankEnds[idx] - start) / 2);
    });
    const cols = single ? copper.length : bankColumnCount;
    const groups = Math.max(1, Math.ceil(cols / GROUP));
    const splitGap = 22;
    const copperWidth = cols * PITCH + (groups - 1) * GROUP_GAP + (single ? 0 : groupBreaks.length * splitGap) + wanGap;
    const fiberCols = Math.ceil(fiber.length / 2);
    const fiberWidth = fiberCols * PITCH;
    const copperX = LEFT + (fiberFirst && fiber.length ? fiberWidth + 22 : 0);
    const fiberX = LEFT + (fiberFirst ? 0 : copperWidth + (fiber.length ? 22 : 0));
    let width = LEFT + copperWidth + (fiber.length ? 22 + fiberWidth : 0) + 26;
    if (part === 1 && fiberAll) width += 22 + Math.ceil(fiberAll / 2) * PITCH;
    let height = ROW2 + PH + 30;
    if (single) {
      height = compact ? TOP + PH + 26 : item.logo ? 140 : 132;
      TOP = Math.round((height - PH) / 2) + 2;
    }

    const parts = [];
    const logo = item.logo;
    const ledTop = logo ? 90 : 72;
    const brand = compact
      ? ""
      : logo
      ? `<image href="${esc(logo)}" x="26" y="12" width="112" height="44" preserveAspectRatio="xMinYMid meet"/>
      <text x="26" y="72" fill="#e0e0e0" font-size="12">${esc(clip(sys.model, 19))}</text>`
      : `${wordmark(sys.manufacturer, 26, 14, 130)}
      <text x="26" y="57" fill="#e0e0e0" font-size="12">${esc(clip(sys.model, 19))}</text>
      <text x="26" y="${height - 16}" style="fill:color-mix(in srgb, var(--_bp-a) 45%, transparent)" font-size="9" letter-spacing="2">BACKPLANE</text>`;
    const defs = `
      <defs>
        <linearGradient id="bp-chassis" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style="stop-color:var(--_bp-ch)"/><stop offset="1" style="stop-color:color-mix(in srgb, var(--_bp-ch) 40%, #000)"/>
        </linearGradient>
        <linearGradient id="bp-jack" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#050505"/><stop offset="1" stop-color="#1a1a1a"/>
        </linearGradient>
      </defs>`;
    if (!bare) parts.push(`${defs}
      <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="10" fill="url(#bp-chassis)" style="stroke:color-mix(in srgb, var(--_bp-a) 55%, transparent)" stroke-width="1.5"/>
      <circle cx="12" cy="${height / 2 - 18}" r="3.2" fill="#000" stroke="#555"/>
      <circle cx="12" cy="${height / 2 + 18}" r="3.2" fill="#000" stroke="#555"/>
      <circle cx="${width - 12}" cy="${height / 2 - 18}" r="3.2" fill="#000" stroke="#555"/>
      <circle cx="${width - 12}" cy="${height / 2 + 18}" r="3.2" fill="#000" stroke="#555"/>
      ${brand}`);

    // status LEDs (PWR / FAN / PoE)
    const sensorColor = (match) => {
      const s = sensors.find((x) => x.name.toLowerCase().includes(match));
      if (!s) return null;
      if (s.status === "good") return "#69f0ae";
      if (s.status === "warning") return "#ffb300";
      if (s.status === "bad") return "#ff5252";
      return "#555";
    };
    const leds = [
      ["PWR", sensorColor("power") || "#69f0ae"],
      ["FAN", sensorColor("fan")],
      ["PoE", poe ? (poe.on ? "#ffb300" : "#555") : null],
    ].filter((led) => led[1] && !compact && !(this._config && this._config.front_panel_only && led[0] === "PoE"));
    leds.forEach(([label, color], i) => {
      const y = ledTop + i * 16;
      parts.push(
        `<circle cx="31" cy="${y}" r="4" fill="${color}" style="filter:drop-shadow(0 0 3px ${color})"/>` +
          `<text x="41" y="${y + 4}" fill="#bdbdbd" font-size="10">${label}</text>`,
      );
    });

    const place = (port, x, y, bottom, isFiber) => {
      const up = port.up;
      const color = up ? speedColor(port.spd) : port.adm ? "#3a3a3a" : "#7a2a2a";
      const util = up && port.spd ? Math.max(port.in, port.out) / (port.spd * 1e6) : 0;
      const frontOnly = !!(this._config && this._config.front_panel_only);
      const utilWidth = up && !frontOnly ? Math.max(util > 0 ? 2 : 0, Math.min(1, Math.sqrt(util)) * (PW - 8)) : 0;
      const blink = up ? blinkDuration(Math.max(port.in, port.out)) : null;
      const poeOn = port.poe === "delivering";
      const isSel = selected === port.i;
      const lag = port.lag ? lagColor[port.lag] : null;
      const tip = [
        `Port ${port.n}${port.a ? ` (${port.a})` : ""}`,
        up ? speedLabel(port.spd) : port.adm ? "no link" : "disabled",
        !frontOnly && up ? `in ${fmtRate(port.in)} / out ${fmtRate(port.out)}` : "",
        !frontOnly && (port.pw ? `PoE ${port.pw} W` : poeOn ? "PoE on" : ""),
        port.lag ? `trunk ${port.lag}` : "",
        port.vlan != null ? `VLAN ${port.vlan}${port.tag && port.tag.length ? ` + tagged ${port.tag.join(", ")}` : ""}` : "",
        port.nb ? `LLDP: ${port.nb.name || ""} ${port.nb.port ? `(${port.nb.port})` : ""}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const flip = bottom ? `transform="translate(0 ${PH}) scale(1 -1)"` : "";
      const socket = isFiber
        ? `<rect x="7" y="8" width="${PW - 14}" height="${PH - 16}" rx="2" fill="url(#bp-jack)" stroke="#333"/>
           <rect x="12" y="13" width="${PW - 24}" height="${PH - 26}" rx="1" fill="#000"/>`
        : `<path d="M8 7 H${PW - 8} V${PH - 13} H${PW - 15} V${PH - 8} H15 V${PH - 13} H8 Z" fill="url(#bp-jack)" stroke="#2c2c2c"/>
           <path d="M13 9 h${PW - 26}" stroke="#7a6a20" stroke-width="2" stroke-dasharray="2 2" opacity="${up ? 0.9 : 0.35}"/>`;
      const linkLed = `<rect x="4" y="2.5" width="9" height="3.2" rx="1" fill="${up ? color : "#262626"}" ${
        up ? `style="filter:drop-shadow(0 0 3px ${color})"` : ""
      }/>`;
      const actLed = `<rect class="act ${blink ? "on" : ""}" x="${PW - 13}" y="2.5" width="9" height="3.2" rx="1" fill="${
        up ? "#76ff03" : "#262626"
      }" ${blink ? `style="--d:${blink}s"` : ""}/>`;
      const utilBar = utilWidth
        ? `<rect x="4" y="${PH - 5}" width="${utilWidth.toFixed(1)}" height="2.6" rx="1" fill="${color}" opacity=".9"/>`
        : "";
      const bolt = poeOn && !frontOnly
        ? `<path class="poebolt" d="M${PW / 2 + 1} 12 l-5 8 h4 l-2 7 l6 -9 h-4 z" fill="#ffb300"/>`
        : "";
      const ring = lag
        ? `<rect x="-3.5" y="-3.5" width="${PW + 7}" height="${PH + 7}" rx="6" fill="none" stroke="${lag}" stroke-width="1.6" stroke-dasharray="4 3"/>`
        : "";
      const vctx = this._vctx;
      let vlanFill = "";
      if (vctx) {
        const vc = port.vlan != null ? vctx.color[port.vlan] : null;
        vlanFill = vc
          ? `<rect x="2" y="2" width="${PW - 4}" height="${PH - 4}" rx="3" fill="${vc}" opacity="${up ? 0.38 : 0.18}" stroke="${vc}" stroke-width="1.6"/>`
          : "";
        (port.tag || []).slice(0, 5).forEach((v, k) => {
          const tc = vctx.color[v] || "#bbb";
          vlanFill += `<circle cx="${7 + k * 7.5}" cy="${bottom ? -4 : PH + 5}" r="2.8" fill="${tc}" stroke="#000" stroke-width=".6"/>`;
        });
        if (vc) vlanFill += `<text x="${PW / 2}" y="${PH / 2 + 4}" text-anchor="middle" fill="#fff" font-size="11" font-weight="700" style="paint-order:stroke;stroke:#000;stroke-width:2px">${esc(port.vlan)}</text>`;
      }
      const nbDot = port.nb ? `<circle cx="${PW - 4}" cy="${PH - 9}" r="2.6" fill="#40c4ff" style="filter:drop-shadow(0 0 3px #40c4ff)"/>` : "";
      const disabledX = !port.adm
        ? `<path d="M14 10 L${PW - 14} ${PH - 10} M${PW - 14} 10 L14 ${PH - 10}" stroke="#ff5252" stroke-width="2"/>`
        : "";
      const isWan = isWanPort(port);
      const labelY = bottom ? PH + 13 : -6;
      return `
        <g class="port ${isSel ? "sel" : ""}" data-port="${port.i}" data-entity="${esc(item.entity)}" transform="translate(${x} ${y})">
          <title>${esc(tip)}</title>
          ${ring}
          <rect class="body" x="0" y="0" width="${PW}" height="${PH}" rx="4" fill="#141414" stroke="${up ? color : "#444"}" stroke-width="1.4" ${
            up ? `style="filter:drop-shadow(0 0 2px ${color}66)"` : ""
          }/>
          <g ${flip}>${socket}${linkLed}${actLed}${utilBar}</g>
          ${bolt}${nbDot}${disabledX}${vlanFill}
          <text x="${PW / 2}" y="${labelY}" text-anchor="middle" fill="${isWan ? "#40c4ff" : up ? "#e0e0e0" : "#777"}" font-size="10" ${isWan ? 'font-weight="700"' : ""}>${esc(panelLabel(port))}</text>
        </g>`;
    };

    let pastWan = 0;
    copper.forEach((port, k) => {
      if (!single && /ws-c3560cpd-8pt-s/i.test(`${sys.name || ""} ${sys.model || ""} ${sys.descr || ""}`) && /(?:0\/9|1\/0\/9)$/i.test(port.n)) pastWan = wanGap;
      const bank = groupBreaks.filter((n) => k >= n).length;
      const local = k - bankStarts[bank];
      const col = single ? k : bankColumnStarts[bank] + Math.floor(local / 2);
      const bottom = single ? false : local % 2 === 1;
      const x = copperX + col * PITCH + Math.floor(col / GROUP) * GROUP_GAP + (single ? 0 : bank * splitGap) + pastWan;
      parts.push(place(port, x, bottom ? ROW2 : TOP, bottom, isCagePort(port)));
      if (single && (isMx75(sys) ? /^port3$/i.test(port.n) : isWanPort(port))) pastWan = wanGap;
    });
    fiber.forEach((port, k) => {
      const col = Math.floor(k / 2);
      const bottom = k % 2 === 1;
      parts.push(place(port, fiberX + col * PITCH, bottom ? ROW2 : TOP, bottom, true));
    });
    if (fiber.length) {
      parts.push(
        `<text x="${fiberX + (fiberCols * PITCH - 8) / 2}" y="${height - 6}" text-anchor="middle" fill="#777" font-size="9" letter-spacing="1">SFP</text>`,
      );
    }
    if (bare) return { defs, inner: parts.join(""), width, height };
    const frontScale = this._config && this._config.front_panel_only
      ? Math.min(1, Math.max(0.15, ((this._frontPanelWidth || 1120) - 44) / FRONT_PANEL_REFERENCE_WIDTH))
      : null;
    const maxWidth = frontScale != null ? Math.round(width * frontScale) : Math.round(width * (compact ? 2.6 : 1.25));
    const sizing = frontScale != null
      ? `width:${maxWidth}px;height:auto;max-width:min(${maxWidth}px,100%);`
      : `max-width:${maxWidth}px;${compact ? "margin-top:8px" : ""}`;
    return `<svg style="${sizing}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)">${parts.join("")}</svg>`;
  }

  _renderSpark(hist) {
    const W = 300;
    const H = 64;
    const now = Date.now();
    const start = now - 3600 * 1000;
    const all = hist.in.concat(hist.out);
    if (hist.in.length < 2) {
      return `<div class="spark" style="display:flex;align-items:center;justify-content:center;font-size:11px;opacity:.6">collecting samples...</div>`;
    }
    const max = Math.max(1000, ...all.map((p) => p[1])) * 1.1;
    const sx = (t) => ((t - start) / (now - start)) * W;
    const sy = (v) => H - 4 - (v / max) * (H - 10);
    const line = (points) => points.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join(" ");
    const inLine = line(hist.in);
    const first = hist.in[0];
    const last = hist.in[hist.in.length - 1];
    const area = `${inLine} L${sx(last[0]).toFixed(1)} ${H} L${sx(first[0]).toFixed(1)} ${H} Z`;
    return `<div class="sparkwrap"><span class="sl tl">${esc(fmtRate(max / 1.1))}</span><span class="sl br">60 min</span>
      <svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs><linearGradient id="bp-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${IN_COLOR}" stop-opacity=".35"/><stop offset="1" stop-color="${IN_COLOR}" stop-opacity="0"/>
        </linearGradient></defs>
        <line x1="0" y1="${H - 4}" x2="${W}" y2="${H - 4}" stroke="rgba(255,255,255,.08)"/>
        <path d="${area}" fill="url(#bp-area)"/>
        <path d="${inLine}" fill="none" stroke="${IN_COLOR}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
        <path d="${line(hist.out)}" fill="none" stroke="${OUT_COLOR}" stroke-width="1.4" vector-effect="non-scaling-stroke" opacity=".9"/>
      </svg></div>`;
  }

  _renderHealth(health, stp, conn) {
    if (!health) return "";
    const color = GRADE_COLORS[health.grade] || "#888";
    const r = 26;
    const circ = 2 * Math.PI * r;
    const dash = ((health.score / 100) * circ).toFixed(1);
    const ring = `<svg viewBox="0 0 64 64" width="64" height="64">
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="6"/>
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round"
        stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 32 32)" style="filter:drop-shadow(0 0 4px ${color})"/>
      <text x="32" y="37" text-anchor="middle" fill="${color}" font-size="16" font-weight="700">${esc(health.score)}</text>
    </svg>`;
    const shown = health.findings.slice(0, 5);
    const more = health.findings.length - shown.length;
    const list = shown.length
      ? shown
          .map((f) => `<div class="fd"><i style="background:${LEVEL_COLORS[f.level]};box-shadow:0 0 5px ${LEVEL_COLORS[f.level]}"></i><span>${esc(f.msg)}</span></div>`)
          .join("") + (more > 0 ? `<div class="muted">+${more} more</div>` : "")
      : `<div class="fd"><i style="background:#69f0ae;box-shadow:0 0 5px #69f0ae"></i><span>All ports and hardware healthy</span></div>`;
    const stpLine =
      stp && stp.tc != null
        ? `<div class="muted" style="margin-top:6px">Spanning tree: ${esc(stp.tc)} topology changes${stp.since != null ? ` &middot; last ${esc(fmtAgo(stp.since))} ago` : ""}</div>`
        : "";
    const c = conn || {};
    // outages are listed as findings; only confirm a clean 24 h here
    const reachLine = c.online === false || c.outages_24h
      ? ""
      : `<div class="muted" style="margin-top:6px">Reachability: no outages in 24 h</div>`;
    return `<div class="box"><h4>Health <span style="color:${color}">${esc(health.grade)}</span></h4><div class="hb">${ring}<div>${list}${stpLine}${c.last_seen != null || c.online != null ? reachLine : ""}</div></div></div>`;
  }

  _renderPoeList(item, eth) {
    const powered = eth.filter((p) => p.poe === "delivering");
    if (!powered.length) return "";
    return `<div class="list" style="margin-top:6px">${powered
      .map(
        (p) => `<div class="li" data-port="${p.i}" data-entity="${esc(item.entity)}">
          <span class="p" title="${esc(p.n)}">${esc(shortPort(p.n))}</span>
          <span class="n">${esc((p.nb && p.nb.name) || p.a || "powered device")}</span>
          <span class="r">${p.pw != null ? `${esc(p.pw)} W` : "on"}</span></div>`,
      )
      .join("")}</div>`;
  }

  _renderNeighbors(item, eth, routing = {}) {
    const withNb = [...eth, ...lagPorts(item, this._hass)].filter((p) =>
      (p.nb && !this._ignoredNeighbors.has(p.nb.ip) && !this._ignoredNeighborNames.has(String(p.nb.name || "").toLowerCase().split(".")[0])) || (!p.nb && p.mac && p.mac.length && p.mac.length <= 3 && p.mac.some(macName)),
    );
    const busiest = eth
      .filter((p) => p.up)
      .sort((a, b) => Math.max(b.in, b.out) - Math.max(a.in, a.out))
      .slice(0, 5);
    const nbList = withNb.length
      ? withNb
          .map(
            (p) => `<div class="li" data-port="${p.i}" data-entity="${esc(item.entity)}">
              <span class="p" title="${esc(p.n)}">${esc(shortPort(p.n))}</span>
              <span class="n">${esc(p.nb ? p.nb.name || (p.mac || []).map((m) => m.n).find(Boolean) || p.a || p.nb.descr || "unknown" : [...new Set(p.mac.map(macName).filter(Boolean))].join(", "))}</span>
              <span class="r">${esc(p.nb ? p.nb.port || "LLDP" : (p.mac.find((m) => m.ip) || {}).ip || "MAC")}</span>
              ${p.nb ? `<span class="nb-actions"><button class="tb mini" data-add-neighbor="${esc(p.nb.ip || "manual")}" data-neighbor-name="${esc(p.nb.name || "")}">Probe / add</button>${p.nb.ip ? `<button class="tb mini" data-ignore-neighbor="${esc(p.nb.ip)}" data-ignore-name="${esc(p.nb.name || "")}">Ignore</button>` : ""}</span>` : ""}</div>`,
          )
          .join("")
      : "";
    const topList = busiest.length
      ? busiest
          .map(
            (p) => `<div class="li" data-port="${p.i}" data-entity="${esc(item.entity)}">
              <span class="p" title="${esc(p.n)}">${esc(shortPort(p.n))}</span>
              <span class="n">${esc(portLabel(p) || speedLabel(p.spd))}</span>
              <span class="r">&darr;${esc(fmtRate(p.in))} &uarr;${esc(fmtRate(p.out))}</span></div>`,
          )
          .join("")
      : "";
    const neighborBox = withNb.length
      ? `<details class="box" data-neighbors="${esc(item.entity)}" ${this._neighborOpen[item.entity] ? "open" : ""}><summary><h4>Neighbours &amp; devices <span>LLDP + MAC</span></h4></summary><div class="list">${nbList}</div></details>`
      : "";
    const interfacesBox = busiest.length
      ? `<div class="box"><h4>Top Interfaces by Traffic <span>tap a port for details</span></h4><div class="list">${topList}</div></div>`
      : `<div class="box"><h4>Top Interfaces by Traffic</h4><div class="muted">No active physical interfaces with traffic.</div></div>`;
    const routes = Array.isArray(routing.routes) ? routing.routes : [];
    const routeCount = Number.isInteger(routing.total) ? `${routing.total}` : "—";
    const protocols = Object.entries(routing.by_protocol || {}).sort((a, b) => b[1] - a[1]);
    const protocolBadges = protocols.length
      ? `<div class="badges">${protocols.map(([name, count]) => `<span class="badge">${esc(name)} <b>${count}</b></span>`).join("")}</div>`
      : "";
    const vrfBadges = Object.entries(routing.by_vrf || {}).length
      ? `<div class="badges">${Object.entries(routing.by_vrf).map(([name, counts]) => `<span class="badge">VRF ${esc(name)} <b>${Object.values(counts).reduce((sum, count) => sum + Number(count || 0), 0)}</b></span>`).join("")}</div>`
      : "";
    const routeButton = routes.length
      ? `<button class="routes-btn" data-show-routes="${esc(item.entity)}" ${routing.api_enabled ? `data-refresh-routes="${esc(item.entity)}"` : ""}>${this._routesOpen[item.entity] ? "Hide routes" : "Show routes"}</button>`
      : routing.api_enabled
        ? `<button class="routes-btn" data-show-routes="${esc(item.entity)}" data-refresh-routes="${esc(item.entity)}">${this._routesOpen[item.entity] ? "Hide routes" : "Load routes"}</button>`
        : `<button class="routes-btn" disabled title="No live route API is configured for this device">Show routes</button>`;
    const routeMessage = !routing.supported
      ? `<div class="muted">Route table data is unavailable from this SNMP agent.</div>`
      : routes.length
      ? ""
      : routing.api_error
        ? `<div class="muted">${esc(routing.source || "Route API")} query failed: ${esc(routing.api_error)}</div>`
        : routing.api_enabled
          ? `<div class="muted">${routing.last_polled ? `Last refreshed ${esc(routing.last_polled)}.` : "Click Load routes to query the configured cloud API now."} Routes refresh automatically every 15 minutes.</div>`
          : `<div class="muted">The agent reports the route count but does not expose route entries over SNMP.</div>`;
    const routeBox = `<div class="box"><h4>Route Count</h4><div class="route-control"><strong>${esc(routeCount)}</strong><span>${Number.isInteger(routing.total) ? "routes" : "entries unavailable"}</span>${routeButton}</div>${protocolBadges}${vrfBadges}${routeMessage}</div>`;
    const routeDetails = this._routesOpen[item.entity] && routes.length
      ? `<div class="box" style="flex-basis:100%"><h4>Routes${routing.source ? ` · ${esc(routing.source)}` : ""} <span>${routes.length}${routing.routes_truncated ? "+" : ""} entries${routing.last_polled ? ` · updated ${esc(routing.last_polled)}` : ""}</span></h4><div class="route-table"><table><thead><tr>${routes.some((route) => route.vrf) ? "<th>VRF</th>" : ""}<th>Destination</th><th>Next hop</th><th>Protocol</th><th>Interface</th><th>Metric</th></tr></thead><tbody>${routes.map((route) => `<tr>${route.vrf ? `<td>${esc(route.vrf)}</td>` : ""}<td>${esc(route.prefix || "—")}</td><td>${esc(route.next_hop || "—")}</td><td>${esc(route.protocol || "—")}${route.type ? ` · ${esc(route.type)}` : ""}</td><td>${esc(route.interface || "—")}</td><td>${route.metric != null ? esc(route.metric) : "—"}</td></tr>`).join("")}</tbody></table></div>${routing.routes_truncated ? `<div class="muted">Showing the first ${routes.length} routes; the source reported additional entries.</div>` : ""}</div>`
      : "";
    return `${neighborBox}<div class="row">${interfacesBox}${routeBox}</div>${routeDetails}`;
  }

  _renderDetail(item, port, lagColor) {
    if (!port) return "";
    const kv = (k, v, color) =>
      `<div class="kv"><div class="k">${esc(k)}</div><div class="v" ${color ? `style="color:${color}"` : ""}>${esc(v)}</div></div>`;
    const util =
      port.up && port.spd ? `${((Math.max(port.in, port.out) / (port.spd * 1e6)) * 100).toFixed(2)} %` : "-";
    const fields = [
      kv("Status", port.up ? "link up" : port.adm ? "no link" : "disabled", port.up ? "#69f0ae" : "#ff8a80"),
      kv("Speed", port.up ? speedLabel(port.spd) : "-", port.up ? speedColor(port.spd) : null),
      kv("In", fmtRate(port.in), IN_COLOR),
      kv("Out", fmtRate(port.out), OUT_COLOR),
      port.sfp ? kv("Transceiver", port.sfp.type || "SFP") : "",
      port.sfp && port.sfp.t != null ? kv("SFP temp", `${Number(port.sfp.t).toFixed(1)} \u00b0C`, port.sfp.t >= 70 ? "#ffb300" : null) : "",
      port.sfp ? kv("Optical Rx / Tx", `${port.sfp.rx != null ? Number(port.sfp.rx).toFixed(1) : "-"} / ${port.sfp.tx != null ? Number(port.sfp.tx).toFixed(1) : "-"} dBm`, port.sfp.rx != null && port.sfp.rx <= -20 ? "#ff5252" : null) : "",
      port.vd ? kv("Today", `\u2193 ${fmtBytes(port.vd[0])}  \u2191 ${fmtBytes(port.vd[1])}`) : "",
      kv("Utilization", util),
      kv("Errors in/out", `${port.ie} / ${port.oe}`, port.ie || port.oe ? "#ffb300" : null),
      port.err_h != null ? kv("Errors last hour", port.err_h, port.err_h ? "#ffb300" : null) : "",
      port.fcs != null ? kv("CRC errors", port.fcs, port.fcs ? "#ffb300" : null) : "",
      port.dup ? kv("Duplex", port.dup, port.dup === "half" ? "#ffb300" : null) : "",
      port.ls ? kv(port.up ? "Link up since" : "Down since", fmtSince(port.ls)) : "",
      port.flaps_h ? kv("Link changes (1 h)", port.flaps_h, "#ffb300") : "",
      port.bc != null ? kv("Broadcast", `${port.bc} pkt/s`, port.bc >= 1000 ? "#ff5252" : null) : "",
      port.vlan != null ? kv("VLAN (PVID)", port.vlan) : "",
      port.tag && port.tag.length ? kv("Tagged VLANs", port.tag.join(", "), "#40c4ff") : "",
      port.poe ? kv("PoE", port.pw != null ? `${port.pw} W` : port.poe, port.poe === "delivering" ? "#ffb300" : null) : "",
      port.lag ? kv("Trunk", port.lag, lagColor[port.lag]) : "",
      port.nb ? kv("Neighbour", port.nb.name || "-", "#40c4ff") : "",
      port.nb && port.nb.port ? kv("Remote port", port.nb.port) : "",
    ].join("");
    return `
      <div class="box" style="flex-basis:100%">
        <h4>Port ${esc(port.n)}${port.a && !port.poe ? ` &middot; ${esc(port.a)}` : ""}
          <span class="close" data-close="1" data-entity="${esc(item.entity)}">close &times;</span></h4>
        <div class="grid">${fields}</div>
        ${!port.poe && port.nb && port.nb.descr ? `<div class="muted">${esc(port.nb.descr)}</div>` : ""}
        ${this._renderDevices(port)}
        <div style="margin-top:8px">${this._renderSpark(((this._portHistory[item.entity] || {})[port.i]) || { in: [], out: [] })}</div>
      </div>`;
  }

  _renderDevices(port) {
    if (port.mac && port.mac.length) {
      return `<div class="devs"><div class="k" style="font-size:10px;opacity:.6;text-transform:uppercase;letter-spacing:.5px">Devices on this port</div>${port.mac
        .map(
          (m) => `<div class="li" style="cursor:default"><span class="p" style="min-width:0">●</span><span class="n">${esc(m.n || (m.v ? `${m.v} · ${m.m}` : m.m))}</span><span class="r">${esc(m.ip || (m.n ? m.m : ""))}</span></div>`,
        )
        .join("")}</div>`;
    }
    if (port.mac_n) return `<div class="muted">${esc(port.mac_n)} MAC addresses behind this port (uplink)</div>`;
    return "";
  }
}

const APPEARANCE_KEYS = [
  "style",
  "glow",
  "accent_color",
  "background",
  "border_color",
  "border_width",
  "border_radius",
  "glow_color",
  "glow_blur",
  "glow_spread",
  "chassis_color",
];

const orderField = (entityId) => `order_${String(entityId).replace(/[^a-z0-9]/gi, "_")}`;
const orderNumber = (value) => {
  const n = Number(value);
  return value !== null && value !== undefined && value !== "" && Number.isFinite(n) && n >= 1 ? n : null;
};

class BackplaneCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  _render() {
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (schema) =>
        ({
          entities: "Backplane devices",
          ordering: "Switch card order",
          sfp_ports: "SFP ports at the end (empty = auto)",
          topology: "Show topology links",
          front_panel_only: "Front panels only (hide stats and details)",
          appearance: "Appearance",
          style: "Style",
          accent_color: "Accent colour (e.g. #00bceb, var(--primary-color))",
          background: "Card background",
          border_color: "Border colour",
          border_width: "Border width (px)",
          border_radius: "Corner radius (px)",
          glow: "Glow",
          glow_color: "Glow colour",
          glow_blur: "Glow blur (px)",
          glow_spread: "Glow spread (px)",
          chassis_color: "Switch chassis colour",
        })[schema.name] || schema.name;
      this._form.addEventListener("value-changed", (ev) => this._changed(ev.detail.value));
      this.appendChild(this._form);
    }
    const list = this._config.entities || (this._config.entity ? [this._config.entity] : []);
    const configuredItems = list.map((e) => (typeof e === "string" ? { entity: e } : e));
    const labels = {};
    const orderSchema = configuredItems.map((item) => {
      const key = orderField(item.entity);
      const state = this._hass && this._hass.states[item.entity];
      const label = (state && (state.attributes.friendly_name || state.attributes.system?.name)) || item.entity;
      labels[key] = `Order: ${label}`;
      return { name: key, selector: { number: { min: 1, max: 999, step: 1, mode: "box" } } };
    });
    this._form.computeLabel = (schema) => labels[schema.name] || ({
      entities: "Backplane devices",
      ordering: "Switch card order",
      sfp_ports: "SFP ports at the end (empty = auto)",
      topology: "Show topology links",
      front_panel_only: "Front panels only (hide stats and details)",
      appearance: "Appearance",
      style: "Style",
      accent_color: "Accent colour (e.g. #00bceb, var(--primary-color))",
      background: "Card background",
      border_color: "Border colour",
      border_width: "Border width (px)",
      border_radius: "Border radius (px)",
      glow: "Glow",
      glow_color: "Glow colour",
      glow_blur: "Glow blur (px)",
      glow_spread: "Glow spread (px)",
      chassis_color: "Switch chassis colour",
    })[schema.name] || schema.name;
    this._form.schema = [
      { name: "entities", selector: { entity: { multiple: true, filter: { integration: "backplane", domain: "sensor" } } } },
      ...(orderSchema.length ? [{ name: "ordering", type: "expandable", flatten: true, icon: "mdi:sort-numeric-ascending", schema: orderSchema }] : []),
      { name: "sfp_ports", selector: { number: { min: 0, max: 8, mode: "box" } } },
      { name: "topology", selector: { boolean: {} } },
      { name: "front_panel_only", selector: { boolean: {} } },
      {
        name: "appearance",
        type: "expandable",
        flatten: true,
        icon: "mdi:palette",
        schema: [
          {
            name: "style",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "gold", label: "Cisco Cloud Control (default)" },
                  { value: "theme", label: "Follow my theme" },
                  { value: "minimal", label: "Minimal (no frame)" },
                ],
              },
            },
          },
          {
            name: "glow",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "", label: "Style default" },
                  { value: "none", label: "None" },
                  { value: "soft", label: "Soft" },
                  { value: "normal", label: "Normal" },
                  { value: "strong", label: "Strong" },
                ],
              },
            },
          },
          { name: "accent_color", selector: { text: {} } },
          { name: "background", selector: { text: {} } },
          { name: "border_color", selector: { text: {} } },
          { name: "border_width", selector: { number: { min: 0, max: 10, step: 1, mode: "box" } } },
          { name: "border_radius", selector: { number: { min: 0, max: 40, step: 1, mode: "box" } } },
          { name: "glow_color", selector: { text: {} } },
          { name: "glow_blur", selector: { number: { min: 0, max: 60, step: 1, mode: "box" } } },
          { name: "glow_spread", selector: { number: { min: 0, max: 30, step: 1, mode: "box" } } },
          { name: "chassis_color", selector: { text: {} } },
        ],
      },
    ];
    const data = {
      entities: list.map((e) => (typeof e === "string" ? e : e.entity)),
      sfp_ports: this._config.sfp_ports,
      topology: this._config.topology !== false,
      front_panel_only: !!this._config.front_panel_only,
      style: this._config.style || "gold",
      glow: typeof this._config.glow === "string" ? this._config.glow : this._config.glow === false ? "none" : "",
    };
    for (const item of configuredItems) {
      const order = orderNumber(item.order);
      if (order !== null) data[orderField(item.entity)] = order;
    }
    for (const key of APPEARANCE_KEYS) {
      if (key !== "style" && key !== "glow" && this._config[key] !== undefined) data[key] = this._config[key];
    }
    this._form.data = data;
    if (this._hass) this._form.hass = this._hass;
  }

  _changed(value) {
    const previous = this._config.entities || (this._config.entity ? [this._config.entity] : []);
    const byId = {};
    for (const e of previous) byId[typeof e === "string" ? e : e.entity] = e;
    const config = {
      ...this._config,
      entities: (value.entities || []).map((id) => {
        const previousItem = byId[id];
        const item = typeof previousItem === "string" || !previousItem ? { entity: id } : { ...previousItem };
        const order = orderNumber(value[orderField(id)]);
        if (order === null) delete item.order;
        else item.order = order;
        return item;
      }),
    };
    delete config.entity;
    if (value.sfp_ports === undefined || value.sfp_ports === null || value.sfp_ports === "") delete config.sfp_ports;
    else config.sfp_ports = Number(value.sfp_ports);
    if (value.topology === false) config.topology = false;
    else delete config.topology;
    if (value.front_panel_only) config.front_panel_only = true;
    else delete config.front_panel_only;
    for (const key of APPEARANCE_KEYS) {
      const v = value[key];
      if (v === undefined || v === null || v === "" || (key === "style" && v === "gold")) delete config[key];
      else config[key] = typeof v === "string" ? v.trim() : v;
    }
    this._config = config;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
  }
}

if (!customElements.get("backplane-card-editor")) customElements.define("backplane-card-editor", BackplaneCardEditor);

if (!customElements.get("backplane-card")) {
  customElements.define("backplane-card", BackplaneCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "backplane-card",
    name: "Backplane",
    description: "Live switch front panel: link speed, traffic, PoE, trunks and LLDP neighbours.",
    preview: true,
    documentationURL: "https://github.com/mb26-dev/ha-backplane",
  });
  console.info(`%c BACKPLANE %c v${BP_VERSION} `, "background:#00bceb;color:#041c2c;font-weight:700", "background:#041c2c;color:#00bceb");
}

class BackplaneVpnCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) {
    this._config = config || {};
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    const count = Object.values(this._hass?.states || {}).reduce(
      (sum, state) => sum + (state.attributes?.backplane
        ? (state.attributes?.vpn_tunnels?.length || 0) + (state.attributes?.loopbacks?.length || 0)
        : 0),
      0,
    );
    return Math.max(2, Math.ceil(count / 4) + 1);
  }

  _render() {
    if (!this._hass) return;
    const devices = Object.values(this._hass.states || {})
      .filter((state) => state.attributes?.backplane && (state.attributes?.vpn_tunnels?.length || state.attributes?.loopbacks?.length))
      .sort((a, b) => String(a.attributes.system?.name || a.attributes.friendly_name).localeCompare(String(b.attributes.system?.name || b.attributes.friendly_name)));
    const body = devices.length
      ? devices.map((state) => {
          const attrs = state.attributes;
          const title = attrs.system?.name || attrs.friendly_name || state.entity_id;
          const model = attrs.system?.model || "";
          const renderRows = (rows) => rows.map((tunnel) => {
            const up = tunnel.up === true;
            const status = up ? "Up" : "Down";
            const statusColor = up ? "var(--success-color, #43a047)" : "var(--error-color, #db4437)";
            const traffic = tunnel.rate_available
              ? `<span class="rate">↓ ${esc(fmtRate(tunnel.in || 0))} &nbsp; ↑ ${esc(fmtRate(tunnel.out || 0))}</span>`
              : `<span class="rate muted">RX/TX unavailable</span>`;
            const errors = Number(tunnel.ie || 0) + Number(tunnel.oe || 0);
            return `<div class="tunnel"><span class="led ${up && (Number(tunnel.in || 0) + Number(tunnel.out || 0) > 0) ? "active" : ""}" style="background:${statusColor}"></span><span class="label" title="${esc(tunnel.a || "")}">${esc(tunnel.n || tunnel.name || "Interface")}</span>${traffic}${errors ? `<span class="errors">${errors} err</span>` : ""}<span class="state" style="color:${statusColor}">${status}</span></div>`;
          }).join("");
          const tunnels = attrs.vpn_tunnels || [];
          const loopbacks = attrs.loopbacks || [];
          return `<section><header><strong>${esc(title)}</strong>${model ? `<span>${esc(model)}</span>` : ""}</header>
            ${tunnels.length ? `<h3>VTI / tunnel interfaces</h3>${renderRows(tunnels)}` : ""}
            ${loopbacks.length ? `<h3>Loopbacks</h3>${renderRows(loopbacks)}` : ""}</section>`;
        }).join("")
      : `<p class="empty">No VPN tunnel or loopback interfaces detected.</p>`;
    this.shadowRoot.innerHTML = `<ha-card><style>
      ha-card{padding:16px}h2{margin:0 0 12px;font-size:var(--ha-font-size-l,20px)}section+section{border-top:1px solid var(--divider-color);margin-top:14px;padding-top:12px}
      header{display:flex;align-items:baseline;gap:10px;margin:0 0 6px}header strong{font-size:var(--ha-font-size-m,16px)}header span{color:var(--secondary-text-color);font-size:var(--ha-font-size-s,12px)}
      h3{font-size:var(--ha-font-size-s,12px);font-weight:700;color:var(--secondary-text-color);margin:9px 0 3px}
      .tunnel{display:flex;align-items:center;gap:9px;min-height:34px;border-bottom:1px solid color-mix(in srgb,var(--divider-color) 45%,transparent)}.led{width:9px;height:9px;border-radius:50%;flex:none}.led.active{animation:bp-vpn-pulse 1.2s ease-in-out infinite;box-shadow:0 0 7px currentColor}
      @keyframes bp-vpn-pulse{50%{opacity:.4;transform:scale(.8)}}
      .label{flex:1;overflow-wrap:anywhere}.rate{font-size:var(--ha-font-size-xs,11px);font-variant-numeric:tabular-nums;white-space:nowrap}.muted{color:var(--secondary-text-color)}.errors{font-size:var(--ha-font-size-xs,11px);color:var(--warning-color,#ff9800);white-space:nowrap}.state{font-weight:600;min-width:42px;text-align:right}.empty{color:var(--secondary-text-color);margin:0}
      @media(max-width:700px){.tunnel{flex-wrap:wrap;padding:5px 0}.rate{margin-left:18px}.errors{margin-left:auto}}
      </style><h2>${esc(this._config.title || "VPN and loopback interfaces")}</h2>${body}</ha-card>`;
  }
}

if (!customElements.get("backplane-vpn-card")) {
  customElements.define("backplane-vpn-card", BackplaneVpnCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "backplane-vpn-card",
    name: "Backplane VPN tunnels",
    description: "Automatically lists active and inactive VPN tunnel interfaces reported by Backplane devices.",
    preview: true,
    documentationURL: "https://github.com/jefanell/ha-backplane-home",
  });
}

class BackplaneRouteCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) { this._config = config || {}; }
  set hass(hass) { this._hass = hass; this._render(); }
  getCardSize() { return this._config?.entity ? 2 : 5; }

  _render() {
    if (!this._hass) return;
    const selected = this._config.entity
      ? new Set([this._config.entity])
      : Array.isArray(this._config.entities)
      ? new Set(this._config.entities)
      : null;
    const devices = Object.values(this._hass.states || {})
      .filter((state) => state.attributes?.backplane && (selected ? selected.has(state.entity_id) : state.attributes?.routing?.supported))
      .sort((a, b) => String(a.attributes.system?.name || a.attributes.friendly_name).localeCompare(String(b.attributes.system?.name || b.attributes.friendly_name)));
    const body = devices.length ? devices.map((state) => {
      const attrs = state.attributes;
      const route = attrs.routing || {};
      const title = attrs.system?.name || attrs.friendly_name || state.entity_id;
      const protocols = Object.entries(route.by_protocol || {}).sort((a, b) => b[1] - a[1]);
      const badges = protocols.map(([name, count]) => `<span class="badge">${esc(name)} <b>${count}</b></span>`).join("");
      const note = !route.supported
        ? `<p class="muted">This SNMP agent does not expose route table data.</p>`
        : protocols.length
        ? ""
        : `<p class="muted">This device exposes a total count but not per-protocol route rows over SNMP.</p>`;
      return `<section><header><strong>${esc(title)}</strong><span>${Number.isInteger(route.total) ? `${route.total} routes` : "Route data unavailable"}</span></header><div class="badges">${badges}</div>${note}</section>`;
    }).join("") : selected
      ? `<p class="muted">The selected Backplane entity is not available.</p>`
      : `<p class="muted">No routing table data is exposed by the configured SNMP agents.</p>`;
    const heading = this._config.entity ? "" : `<h2>${esc(this._config.title || "Routing table counts")}</h2>`;
    this.shadowRoot.innerHTML = `<ha-card><style>
      ha-card{padding:16px}h2{margin:0 0 12px;font-size:var(--ha-font-size-l,20px)}section+section{border-top:1px solid var(--divider-color);margin-top:12px;padding-top:12px}
      header{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 0 8px}header strong{font-size:var(--ha-font-size-m,16px)}header span,.muted{color:var(--secondary-text-color);font-size:var(--ha-font-size-s,12px)}
      .badges{display:flex;flex-wrap:wrap;gap:6px}.badge{border:1px solid var(--divider-color);border-radius:999px;padding:4px 9px;font-size:var(--ha-font-size-s,12px)}.badge b{margin-left:4px}
      </style>${heading}${body}</ha-card>`;
  }
}

class BackplaneFlowCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) { this._config = config || {}; }
  set hass(hass) { this._hass = hass; this._render(); }
  getCardSize() { return 2; }

  _render() {
    if (!this._hass) return;
    const state = this._hass.states?.[this._config.entity];
    const attrs = state?.attributes || {};
    const title = this._config.title || attrs.system?.name || attrs.friendly_name || this._config.entity || "Device";
    this.shadowRoot.innerHTML = `<ha-card><style>
      ha-card{padding:16px}h2{margin:0 0 10px;font-size:var(--ha-font-size-l,20px)}
      p{margin:0;color:var(--secondary-text-color);font-size:var(--ha-font-size-s,12px);line-height:1.5}
      .period{font-weight:600;color:var(--primary-text-color);margin-bottom:6px}
      </style><h2>Top traffic flows · ${esc(title)}</h2>
      <p class="period">Top 5 conversations over the last 5 minutes</p>
      <p>Per-conversation flow records are not available from this device's current SNMP data. SNMP polling provides interface counters, not source/destination conversation rates. Populate this card by exporting NetFlow/IPFIX to a collector and connecting that flow data to Home Assistant.</p></ha-card>`;
  }
}

if (!customElements.get("backplane-flow-card")) {
  customElements.define("backplane-flow-card", BackplaneFlowCard);
}
window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "backplane-flow-card")) {
  window.customCards.push({
    type: "backplane-flow-card",
    name: "Backplane Top Traffic Flows",
    description: "Explains flow visibility and NetFlow/IPFIX requirements for one device.",
  });
}

if (!customElements.get("backplane-route-card")) {
  customElements.define("backplane-route-card", BackplaneRouteCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "backplane-route-card",
    name: "Backplane route counters",
    description: "Shows route totals and protocol counts reported by SNMP routing tables.",
    preview: true,
    documentationURL: "https://github.com/jefanell/ha-backplane-home",
  });
}

// ==================================================================== network map
//
// <backplane-map>: every Backplane device of the dashboard as one live network
// diagram. Links come from LLDP (switch to switch, router to host), endpoints
// from the MAC tables, the uplink from the WAN port. Nothing has to be placed by
// hand; dragged nodes keep their position in this browser.

const MAP_W = 156;
const MAP_H = 46;
const MAP_R = 22;
const MAP_GAP = 38;
const MAP_LEVEL_V = 112;
const MAP_LEVEL_H = 236;
const MAP_SLOT_H = MAP_H + 22;
const MAP_PAD = 34;
const MAP_SITE_GAP = 56;
const MAP_DOWN = "#ff5252";
const MAP_VPN = "#7c6cf2";
const MAP_UNKNOWN = "#8d8d8d";
const MAP_GATEWAY_RE = /fritz!?\s*box|router|gateway|firewall|opnsense|pfsense|openwrt|edgerouter|dream ?machine|\budm\b|\busg\b|fortigate|sophos/i;
const MAP_DOMAIN_RE = /\.(pve|lan|local|localdomain|home|internal|intra|fritz\.box)$/i;

const utilColor = (u) => (u == null ? MAP_UNKNOWN : u >= 70 ? "#ff5252" : u >= 30 ? "#ffb300" : "#69f0ae");
const linkWidth = (mbit) =>
  !mbit ? 2 : mbit >= 40000 ? 7 : mbit >= 10000 ? 5.5 : mbit >= 2500 ? 4.5 : mbit >= 1000 ? 3.5 : mbit >= 100 ? 2.5 : 1.8;
const speedShort = (mbit) => (!mbit ? "?" : mbit >= 1000 ? `${+(mbit / 1000).toFixed(1)}G` : `${mbit}M`);
const hostFromDescr = (descr) => {
  const m = /^Linux\s+([A-Za-z0-9][\w.-]{0,62})\s/.exec(String(descr || ""));
  return m ? m[1] : "";
};
const shortHost = (name) => {
  const n = String(name || "").trim();
  return /^\d+\.\d+\.\d+\.\d+$/.test(n) ? n : n.replace(MAP_DOMAIN_RE, "");
};
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const finite = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const ipv4Num = (address) => {
  const parts = String(address || "").split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
};
const ipv4Cidr = (prefix) => {
  const [address, bitsText] = String(prefix || "").split("/");
  const value = ipv4Num(address);
  const bits = bitsText == null ? 32 : Number(bitsText);
  if (value == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { value: value & mask, mask, bits };
};
const inIpv4Cidr = (address, prefix) => {
  const value = ipv4Num(address);
  const network = ipv4Cidr(prefix);
  return value != null && network != null && (value & network.mask) === network.value;
};

function mapDeviceName(item, state) {
  const a = (state && state.attributes) || {};
  const sys = a.system || {};
  const sysName = sys.name && !/^heartofgold$/i.test(sys.name) ? sys.name : "";
  const friendly = String(a.friendly_name || "").replace(/\s*backplane$/i, "");
  return String(item.name || sysName || hostFromDescr(sys.descr) || friendly || item.entity);
}

function mapItems(config) {
  const seen = new Set();
  const out = [];
  const add = (entry, site) => {
    const item = typeof entry === "string" ? { entity: entry } : { ...(entry || {}) };
    if (!item.entity || typeof item.entity !== "string" || seen.has(item.entity)) return;
    seen.add(item.entity);
    out.push({ ...item, site });
  };
  (Array.isArray(config.sites) ? config.sites : []).forEach((site, i) => {
    for (const e of (site && Array.isArray(site.entities) ? site.entities : [])) add(e, i);
  });
  for (const e of Array.isArray(config.entities) ? config.entities : []) add(e, null);
  return out;
}

// Graph of the network: devices Backplane polls, LLDP neighbours it only sees,
// the internet uplink and one endpoint bubble per device.
function buildMapGraph(hass, config, manualLinks = []) {
  const items = mapItems(config);
  const wanLinks = Array.isArray(config.wan_links) ? config.wan_links.filter((link) => link && Array.isArray(link.entities)) : [];
  const wanEntities = new Set(wanLinks.flatMap((link) => link.entities));
  const siteDefs = Array.isArray(config.sites) ? config.sites : [];
  const sites = siteDefs.map((s, i) => ({
    id: `s${i}`,
    name: String((s && s.name) || `Site ${String.fromCharCode(65 + (i % 26))}`),
  }));
  const loose = items.some((it) => it.site == null);
  if (loose || !sites.length) sites.push({ id: "s_", name: sites.length ? String(config.other_site || "Other") : "" });
  const siteId = (it) => (it.site == null ? "s_" : `s${it.site}`);

  const nodes = new Map();
  const edges = new Map();
  const alias = new Map();
  const addAlias = (key, id) => {
    const k = String(key || "").trim().toLowerCase();
    if (k && !alias.has(k)) alias.set(k, id);
    const s = shortHost(k);
    if (s && !alias.has(s)) alias.set(s, id);
  };

  for (const item of items) {
    const state = hass.states[item.entity];
    const a = (state && state.attributes) || {};
    if (state && a.backplane !== true) continue;
    const sys = a.system || {};
    const id = `d:${item.entity}`;
    const ports = (a.ports || []).map(normPort);
    const conn = a.conn || {};
    nodes.set(id, {
      id,
      kind: "device",
      entity: item.entity,
      site: siteId(item),
      name: mapDeviceName(item, state),
      sub: String(item.model || sys.model || ""),
      brand: String(item.brand || sys.manufacturer || ""),
      host: String(sys.host || ""),
      firmware: String(sys.firmware || ""),
      uptime: sys.uptime,
      up: !!state && !isOffline(state),
      missing: !state,
      health: a.health || null,
      conn,
      totals: a.totals || {},
      ports,
      routing: a.routing || {},
      switch: /\b(?:catalyst|switch|ms\d{2,3}|(?:ws-)?c\d{3,4})\b/i.test(`${sys.model || ""} ${sys.descr || ""}`),
      internetSide: item.internet_side === true || (Array.isArray(config.internet_peers) && config.internet_peers.includes(item.entity)),
      router: ports.some((p) => p.k === "eth" && isWanPort(p)) || /router|openwrt/i.test(`${sys.model} ${sys.descr}`),
    });
    addAlias(item.name, id);
    addAlias(sys.name, id);
    addAlias(hostFromDescr(sys.descr), id);
    addAlias(sys.host, id);
  }

  const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const addLink = (from, to, port, kind, remotePort) => {
    const key = edgeKey(from, to);
    let e = edges.get(key);
    if (!e) {
      e = { id: key, a: from, b: to, kind, sides: {}, links: [] };
      edges.set(key, e);
    }
    const side = (e.sides[from] ||= { ports: [], remote: [] });
    if (!side.ports.some((p) => p.i === port.i)) {
      side.ports.push(port);
      side.remote.push(remotePort || "");
    }
  };

  for (const dev of [...nodes.values()]) {
    if (dev.kind !== "device") continue;
    // a router can have several WAN-capable ports; only the ones with link carry the uplink
    const wans = dev.ports.filter((p) => p.k === "eth" && isWanPort(p));
    const wanUsed = wans.some((p) => p.up) ? wans.filter((p) => p.up) : wans.slice(0, 1);
    for (const p of dev.ports) {
      if (p.k !== "eth") continue;
      if (isWanPort(p)) {
        if (wanEntities.has(dev.entity)) continue;
        if (!wanUsed.includes(p)) continue;
        const iid = `i:${dev.id}`;
        nodes.set(iid, { id: iid, kind: "internet", site: dev.site, name: "Internet", sub: `${panelLabel(p)} · ${speedLabel(p.spd)}`, up: true });
        addLink(dev.id, iid, p, "wan", "");
        continue;
      }
      if (!p.nb || !(p.nb.name || p.nb.ip)) continue;
      const nbName = String(p.nb.name || "");
      let target = alias.get(nbName.toLowerCase()) || alias.get(shortHost(nbName).toLowerCase()) || alias.get(String(p.nb.ip || "").toLowerCase());
      if (target === dev.id) continue;
      if (!target) {
        target = `x:${String(p.nb.ip || nbName).toLowerCase()}`;
        if (!nodes.has(target)) {
          const descr = String(p.nb.descr || "");
          nodes.set(target, {
            id: target,
            kind: "ext",
            site: dev.site,
            name: shortHost(nbName) || String(p.nb.ip || "?"),
            sub: clip(descr.replace(/\s+\d[\d.()a-z-]*\s*$/i, "").replace(/^Debian GNU\/Linux.*$/i, "Linux host"), 30),
            host: String(p.nb.ip || ""),
            descr,
            up: true,
            gateway: MAP_GATEWAY_RE.test(`${nbName} ${descr}`),
            isSwitch: !!p.nb.switch,
          });
        }
      }
      addLink(dev.id, target, p, "lldp", String(p.nb.port || ""));
    }
  }

  // Explicit ISP handoffs and routed subnets belong in the same topology as
  // discovered Ethernet links, but have no LLDP port counters of their own.
  wanLinks.forEach((link, index) => {
    const id = `m:${index}`;
    const title = String(link.name || `Cable modem ${index + 1}`);
    const address = String(link.gateway || link.address || "");
    const subnet = String(link.subnet || "");
    const site = link.entities.map((entity) => nodes.get(`d:${entity}`)).find(Boolean)?.site || "s_";
    nodes.set(id, {
      id, kind: "modem", name: title, sub: [address, subnet].filter(Boolean).join(" · "),
      host: address, subnet, site, up: true,
    });
    for (const entity of link.entities) {
      const target = `d:${entity}`;
      if (!nodes.has(target)) continue;
      const key = edgeKey(id, target);
      edges.set(key, {
        id: key, a: id, b: target, kind: "routed", label: subnet || address,
        gateway: address, subnet, sides: {}, links: [],
      });
    }
  });

  // Add route-aware links from the routing information already polled by
  // Backplane. Connected networks identify directly attached peers; a
  // learned route links to the device advertising its next-hop address.
  const deviceNodes = [...nodes.values()].filter((node) => node.kind === "device");
  const directAddress = (route) => /^(local|connected|local\/connected)$/i.test(route.protocol || "");
  const deviceAddresses = new Map();
  const hostOwners = new Map();
  for (const dev of deviceNodes) {
    const addresses = new Set([String(dev.host || "").trim()]);
    for (const route of dev.routing.routes || []) {
      if (directAddress(route) && /\/32$/.test(route.prefix || "")) {
        addresses.add(String(route.prefix.split("/")[0] || "").trim());
      }
    }
    addresses.delete("");
    deviceAddresses.set(dev.id, addresses);
    for (const ip of addresses) {
      if (ipv4Num(ip) == null) continue;
      const owners = hostOwners.get(ip) || new Set();
      owners.add(dev.id);
      hostOwners.set(ip, owners);
    }
  }
  const hostOwner = (ip) => {
    const owners = hostOwners.get(String(ip || "").trim());
    return owners?.size === 1 ? [...owners][0] : null;
  };
  const routedEdge = (from, to, label) => {
    if (!from || !to || from === to) return;
    const key = edgeKey(from, to);
    const existing = edges.get(key);
    if (existing) {
      if (existing.kind === "routed" && label && !existing.label) existing.label = label;
      return;
    }
    edges.set(key, { id: key, a: from, b: to, kind: "routed", label, sides: {}, links: [] });
  };
  for (const source of deviceNodes) {
    const routes = Array.isArray(source.routing.routes) ? source.routing.routes : [];
    for (const route of routes) {
      const nextHop = String(route.next_hop || "").trim();
      const peer = hostOwner(nextHop);
      if (peer) routedEdge(source.id, peer, [route.prefix, route.protocol].filter(Boolean).join(" · "));
    }
    const connected = routes.filter((route) => /^(connected|local\/connected)$/i.test(route.protocol || "") && ipv4Cidr(route.prefix));
    for (const route of connected) {
      for (const peer of deviceNodes) {
        const peerAddresses = deviceAddresses.get(peer.id) || new Set([peer.host]);
        if (peer.id !== source.id && peer.switch && [...peerAddresses].some((address) => inIpv4Cidr(address, route.prefix))) {
          routedEdge(source.id, peer.id, `${route.prefix} · connected`);
        }
      }
    }
  }

  // A single cloud node represents the Internet between local WAN routers
  // and explicitly tagged remote-side devices (for example Hangar).
  const internetPeers = Array.isArray(config.internet_peers) ? config.internet_peers : [];
  const localWanDevices = new Set(wanLinks.flatMap((link) => link.entities));
  if (internetPeers.length && (localWanDevices.size || internetPeers.length)) {
    const id = "i:configured-cloud";
    const site = [...nodes.values()].find((node) => node.kind === "device" && localWanDevices.has(node.entity))?.site || "s_";
    nodes.set(id, { id, kind: "internet", site, name: "Internet", sub: "Routed WAN", up: true });
    const connectCloud = (device) => {
      if (!device || device.kind !== "device") return;
      const key = edgeKey(id, device.id);
      if (!edges.has(key)) edges.set(key, { id: key, a: id, b: device.id, kind: "uplink", sides: {}, links: [] });
    };
    for (const entity of localWanDevices) connectCloud(nodes.get(`d:${entity}`));
    for (const entity of internetPeers) connectCloud(nodes.get(`d:${entity}`));
  }

  // User-created links cover devices that do not advertise LLDP/CDP.
  for (const link of manualLinks) {
    const from = `d:${link.entity_a}`;
    const to = `d:${link.entity_b}`;
    if (from === to || !nodes.has(from) || !nodes.has(to)) continue;
    const makePort = (name) => ({ i: name ? `manual:${name}` : "manual", n: name || "", k: "eth", spd: 0, up: true });
    const key = edgeKey(from, to);
    const existed = edges.has(key);
    const edge = edges.get(key);
    // If discovery already connected this pair, annotate its edge rather than
    // inflating the displayed link count or traffic with a duplicate.
    if (!existed || edge.kind === "manual") {
      addLink(from, to, makePort(link.port_a), "manual", link.port_b || "");
      // Store reverse port metadata on the opposite side for accurate details.
      const updated = edges.get(key);
      const aSide = updated.sides[from];
      const bSide = (updated.sides[to] ||= { ports: [], remote: [] });
      if (!bSide.ports.some((p) => p.i === `manual:${link.port_b || ""}`)) {
        bSide.ports.push(makePort(link.port_b));
        bSide.remote.push(link.port_a || "");
      }
      if (aSide) aSide.remote[aSide.remote.length - 1] = link.port_b || "";
    }
    const updated = edges.get(key);
    if (!existed) updated.kind = "manual";
    updated.manual = true;
    updated.manualLinks = [...(updated.manualLinks || []), link];
  }

  // endpoints from the MAC tables, one bubble per device
  for (const dev of [...nodes.values()]) {
    if (dev.kind !== "device") continue;
    const linked = new Set();
    for (const e of edges.values()) if (e.sides[dev.id]) for (const p of e.sides[dev.id].ports) linked.add(p.n);
    const lagged = new Set(dev.ports.filter((p) => p.k === "lag" && linked.has(p.n)).map((p) => p.n));
    const rows = dev.ports.filter(
      (p) => (p.k === "eth" ? !p.lag : p.k === "lag") && !isWanPort(p) && !(p.nb && (p.nb.name || p.nb.ip)) && !linked.has(p.n) && !lagged.has(p.n) && num(p.mac_n) > 0,
    );
    const count = rows.reduce((s, p) => s + num(p.mac_n), 0);
    if (!count) continue;
    const cid = `c:${dev.id}`;
    const names = rows.map((p) => panelLabel(p));
    const numeric = rows.map((p) => parseInt(p.n, 10)).filter(Number.isFinite);
    const span = numeric.length === rows.length && numeric.length > 1 ? `${Math.min(...numeric)}–${Math.max(...numeric)}` : names.slice(0, 3).join(", ") + (names.length > 3 ? " …" : "");
    nodes.set(cid, { id: cid, kind: "clients", site: dev.site, name: `+${count}`, count, sub: `clients on ${rows.length > 1 ? "ports" : "port"} ${span}`, rows, owner: dev.id, up: true });
    edges.set(`${dev.id}|${cid}`, { id: `${dev.id}|${cid}`, a: dev.id, b: cid, kind: "clients", sides: {}, links: [] });
  }

  // internet above a gateway Backplane only sees as a neighbour (e.g. an ISP router)
  for (const n of [...nodes.values()]) {
    if (n.kind === "ext" && n.gateway) {
      const iid = `i:${n.id}`;
      nodes.set(iid, { id: iid, kind: "internet", site: n.site, name: "Internet", sub: "via the ISP router", up: true });
      edges.set(edgeKey(n.id, iid), { id: edgeKey(n.id, iid), a: n.id, b: iid, kind: "uplink", sides: {}, links: [] });
    }
  }

  // metrics per edge
  for (const e of edges.values()) {
    const devA = nodes.get(e.a);
    const devB = nodes.get(e.b);
    const all = [];
    for (const [owner, side] of Object.entries(e.sides)) {
      const dev = nodes.get(owner);
      side.ports.forEach((p, i) => all.push({ owner, dev, p, remote: side.remote[i] }));
    }
    const first = all[0];
    let ports = first ? e.sides[first.owner].ports : [];
    const dev = first ? first.dev : null;
    const lagName = ports.map((p) => p.lag).find(Boolean) || "";
    const lagPort = lagName && dev ? dev.ports.find((p) => p.k === "lag" && p.n === lagName) : null;
    const count = Math.max(ports.length, ...Object.values(e.sides).map((s) => s.ports.length), 0);
    const measure = lagPort ? [lagPort] : ports;
    e.trunk = count > 1 || !!lagPort;
    e.lag = lagName;
    e.count = count;
    e.spd = lagPort ? num(lagPort.spd) : ports.reduce((s, p) => s + num(p.spd), 0);
    e.linkSpd = ports.length ? num(ports[0].spd) : 0;
    const us = all.map((x) => finite(x.p.u)).filter((u) => u != null);
    e.util = us.length ? Math.max(...us) : null;
    e.owner = first ? first.owner : null;
    e.out = measure.reduce((s, p) => s + num(p.out), 0);
    e.in = measure.reduce((s, p) => s + num(p.in), 0);
    e.errors = all.reduce((s, x) => s + num(x.p.ie) + num(x.p.oe) + num(x.p.fcs), 0);
    e.portsUp = all.length ? all.every((x) => x.p.up !== false) : true;
    const ends = [devA, devB].filter(Boolean);
    e.down = (!!all.length && !e.portsUp) || ends.some((n) => n.kind === "device" && !n.up);
    e.downFor = Math.max(0, ...ends.filter((n) => n.kind === "device" && !n.up).map((n) => num(n.conn && n.conn.down_now)));
    e.ends = {};
    for (const [owner, side] of Object.entries(e.sides)) {
      e.ends[owner] = { ports: side.ports.map((p) => p.n), lag: side.ports.map((p) => p.lag).find(Boolean) || "", remote: side.remote.filter(Boolean) };
    }
  }

  // DOM keys carry no names or addresses (exports with hidden names stay anonymous)
  const byKey = new Map();
  [...nodes.values()].forEach((n, i) => { n.key = `n${i}`; byKey.set(n.key, n.id); });
  [...edges.values()].forEach((e, i) => { e.key = `e${i}`; byKey.set(e.key, e.id); });
  return { nodes, edges, sites, items, byKey };
}

// Tree layout per site: the uplink on top (or left), every network device under
// the device it hangs off, endpoints at the end.
function layoutMap(graph, orientation, pinned, stack = false) {
  const vertical = orientation !== "horizontal";
  const adj = new Map();
  for (const n of graph.nodes.keys()) adj.set(n, []);
  for (const e of graph.edges.values()) {
    if (!adj.has(e.a) || !adj.has(e.b)) continue;
    adj.get(e.a).push(e.b);
    adj.get(e.b).push(e.a);
  }
  const rank = (id) => {
    const n = graph.nodes.get(id);
    return n.kind === "modem" ? 0 : n.kind === "device" ? (n.internetSide ? 4 : n.router ? 1 : 2) : n.kind === "internet" ? 3 : n.kind === "ext" ? (n.gateway ? 1 : n.isSwitch ? 3 : 4) : 5;
  };
  const sortKids = (list) => list.sort((x, y) => rank(x) - rank(y) || graph.nodes.get(x).name.localeCompare(graph.nodes.get(y).name));
  const pos = {};
  const treeEdges = new Set();
  const frames = [];
  const slotW = (id) => (graph.nodes.get(id).kind === "clients" || graph.nodes.get(id).kind === "internet" ? MAP_R * 2 + 70 : MAP_W);
  let cursor = 0;
  const siteBoxes = [];

  for (const site of graph.sites) {
    const members = [...graph.nodes.values()].filter((n) => n.site === site.id).map((n) => n.id);
    if (!members.length) continue;
    const left = new Set(members);
    const comps = [];
    while (left.size) {
      const seed = [...left].sort((x, y) => rank(x) - rank(y))[0];
      const comp = [];
      const q = [seed];
      left.delete(seed);
      while (q.length) {
        const c = q.shift();
        comp.push(c);
        for (const nb of adj.get(c)) if (left.has(nb)) { left.delete(nb); q.push(nb); }
      }
      comps.push(comp);
    }
    comps.sort((x, y) => y.length - x.length);
    let offset = 0;
    const placed = [];
    for (const comp of comps) {
      const inComp = new Set(comp);
      const root = [...comp].sort((x, y) => {
        const dx = rank(x) - rank(y);
        if (dx) return dx;
        return adj.get(y).length - adj.get(x).length;
      })[0];
      const kids = new Map();
      const depth = { [root]: 0 };
      const seen = new Set([root]);
      const q = [root];
      while (q.length) {
        const c = q.shift();
        const ch = sortKids(adj.get(c).filter((n) => inComp.has(n) && !seen.has(n)));
        ch.forEach((n) => { seen.add(n); depth[n] = depth[c] + 1; treeEdges.add(c < n ? `${c}|${n}` : `${n}|${c}`); });
        kids.set(c, ch);
        q.push(...ch);
      }
      const size = {};
      const span = (id) => {
        const ch = kids.get(id) || [];
        const own = vertical ? slotW(id) : MAP_SLOT_H;
        if (!ch.length) return (size[id] = own);
        const sum = ch.reduce((s, c) => s + span(c), 0) + MAP_GAP * (ch.length - 1);
        return (size[id] = Math.max(own, sum));
      };
      span(root);
      const place = (id, start) => {
        const ch = kids.get(id) || [];
        const along = start + size[id] / 2;
        const across = depth[id] * (vertical ? MAP_LEVEL_V : MAP_LEVEL_H);
        pos[id] = vertical ? { x: along + offset, y: across } : { x: across, y: along + offset };
        const total = ch.reduce((s, c) => s + size[c], 0) + MAP_GAP * Math.max(0, ch.length - 1);
        let x = start + (size[id] - total) / 2;
        for (const c of ch) { place(c, x); x += size[c] + MAP_GAP; }
      };
      place(root, 0);
      placed.push({ comp, root });
      offset += size[root] + MAP_GAP * 2;
    }
    // shift the whole site to its slot
    const ids = placed.flatMap((p) => p.comp);
    if (vertical && stack) {
      // phones: sites one below the other
      const minX = Math.min(...ids.map((id) => pos[id].x));
      const minY = Math.min(...ids.map((id) => pos[id].y));
      for (const id of ids) {
        pos[id].x += MAP_PAD + MAP_W / 2 - minX;
        pos[id].y += cursor - minY + MAP_PAD + 30;
      }
      cursor = Math.max(...ids.map((id) => pos[id].y)) + MAP_H / 2 + MAP_PAD + MAP_SITE_GAP + 30;
    } else {
      const minA = Math.min(...ids.map((id) => (vertical ? pos[id].x : pos[id].y)));
      for (const id of ids) {
        if (vertical) pos[id].x += cursor - minA + MAP_PAD + MAP_W / 2;
        else pos[id].y += cursor - minA + MAP_PAD + MAP_SLOT_H / 2;
      }
      const maxA = Math.max(...ids.map((id) => (vertical ? pos[id].x : pos[id].y)));
      cursor = maxA + (vertical ? MAP_W / 2 : MAP_SLOT_H / 2) + MAP_PAD + MAP_SITE_GAP;
    }
    siteBoxes.push({ site, ids, roots: placed.map((p) => p.root) });
  }

  for (const [id, p] of Object.entries(pinned || {})) {
    if (pos[id] && Number.isFinite(p.x) && Number.isFinite(p.y)) pos[id] = { x: p.x, y: p.y };
  }
  const modems = [...graph.nodes.values()].filter((n) => n.kind === "modem" && pos[n.id]);
  if (!vertical && modems.length) {
    modems.forEach((node, i) => {
      if (!(pinned && pinned[node.id] && Number.isFinite(pinned[node.id].x) && Number.isFinite(pinned[node.id].y))) {
        pos[node.id] = { x: MAP_PAD + MAP_W / 2, y: MAP_PAD + MAP_H / 2 + i * (MAP_H + MAP_GAP) };
      }
    });
    const rightEdge = Math.max(...modems.map((node) => pos[node.id].x + MAP_W / 2));
    const nonModems = Object.keys(pos).filter((id) => graph.nodes.get(id)?.kind !== "modem");
    const minX = Math.min(...nonModems.map((id) => pos[id].x - MAP_W / 2));
    const shift = Math.max(0, rightEdge + MAP_GAP - minX);
    if (shift) for (const id of nonModems) pos[id].x += shift;
  }
  for (const box of siteBoxes) {
    const xs = box.ids.map((id) => pos[id].x);
    const ys = box.ids.map((id) => pos[id].y);
    frames.push({
      site: box.site,
      roots: box.roots,
      ids: box.ids,
      x: Math.min(...xs) - MAP_W / 2 - MAP_PAD,
      y: Math.min(...ys) - MAP_H / 2 - MAP_PAD - 16,
      w: Math.max(...xs) - Math.min(...xs) + MAP_W + MAP_PAD * 2,
      h: Math.max(...ys) - Math.min(...ys) + MAP_H + MAP_PAD * 2 + 30,
    });
  }
  return { pos, frames, treeEdges, vertical };
}

// Path between two nodes: a smooth S-curve along the tree direction.
function mapPath(p1, p2, vertical) {
  if (vertical) {
    const dy = p2.y - p1.y;
    if (Math.abs(dy) < 30) return `M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    const s = Math.sign(dy);
    const y1 = p1.y + s * MAP_H / 2;
    const y2 = p2.y - s * MAP_H / 2;
    const m = (y1 + y2) / 2;
    return `M${p1.x.toFixed(1)} ${y1.toFixed(1)} C${p1.x.toFixed(1)} ${m.toFixed(1)} ${p2.x.toFixed(1)} ${m.toFixed(1)} ${p2.x.toFixed(1)} ${y2.toFixed(1)}`;
  }
  const dx = p2.x - p1.x;
  if (Math.abs(dx) < 40) return `M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  const s = Math.sign(dx);
  const x1 = p1.x + s * MAP_W / 2;
  const x2 = p2.x - s * MAP_W / 2;
  const m = (x1 + x2) / 2;
  return `M${x1.toFixed(1)} ${p1.y.toFixed(1)} C${m.toFixed(1)} ${p1.y.toFixed(1)} ${m.toFixed(1)} ${p2.y.toFixed(1)} ${x2.toFixed(1)} ${p2.y.toFixed(1)}`;
}

const MAP_STYLE = `
  .mhdr { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 12px; align-items: flex-start; }
  .mttl { font-size: 18px; font-weight: 700; color: var(--_bp-a); letter-spacing: .2px; }
  .msub { font-size: 12px; opacity: .65; margin-top: 2px; }
  .tools { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 10px; padding-bottom: 10px; border-bottom: 1px solid color-mix(in srgb, var(--_bp-a) 18%, transparent); }
  .tb { font: inherit; font-size: 12px; cursor: pointer; padding: 5px 11px; border-radius: 8px; color: var(--primary-text-color, #eee); background: color-mix(in srgb, var(--primary-text-color, #eee) 5%, transparent); border: 1px solid color-mix(in srgb, var(--_bp-a) 22%, transparent); }
  .tb:hover { border-color: var(--_bp-a); }
  .tb.on { background: color-mix(in srgb, var(--_bp-a) 16%, transparent); color: var(--_bp-a); border-color: color-mix(in srgb, var(--_bp-a) 60%, transparent); font-weight: 600; }
  .tb.right { margin-left: auto; }
  .mfield { display: grid; gap: 5px; margin: 10px 0; font-size: 12px; }
  .mfield select { width: 100%; min-width: 0; padding: 7px 8px; border-radius: 7px; color: var(--primary-text-color, #eee); background: var(--card-background-color, #1c1c1c); border: 1px solid color-mix(in srgb, var(--_bp-a) 35%, transparent); font: inherit; }
  .mbody { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 14px; }
  .mbody.narrow { grid-template-columns: minmax(0, 1fr); }
  .stage { position: relative; border-radius: 12px; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none;
    background-color: color-mix(in srgb, var(--primary-text-color, #eee) 2%, transparent);
    background-image: radial-gradient(color-mix(in srgb, var(--primary-text-color, #eee) 9%, transparent) 1px, transparent 1px); background-size: 22px 22px; }
  .stage svg { display: block; width: 100%; height: 100%; cursor: grab; }
  .stage svg.panning { cursor: grabbing; }
  .node { cursor: pointer; }
  .node.dragging { cursor: grabbing; }
  .edge { cursor: pointer; }
  .edge .hit { stroke: transparent; fill: none; }
  .side { min-width: 0; font-size: 12px; }
  .side h5 { margin: 0 0 8px; font-size: 11px; letter-spacing: .8px; text-transform: uppercase; color: var(--_bp-a); font-weight: 700; }
  .side .big { font-size: 15px; font-weight: 600; margin-bottom: 10px; overflow-wrap: anywhere; }
  .side .sec { margin-top: 16px; }
  .side p { margin: 0 0 6px; line-height: 1.5; opacity: .8; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .kc { border: 1px solid color-mix(in srgb, var(--_bp-a) 16%, transparent); border-radius: 8px; padding: 6px 8px; min-width: 0; background: color-mix(in srgb, var(--primary-text-color, #eee) 3%, transparent); }
  .kc .k { font-size: 10px; opacity: .6; }
  .kc .v { font-family: var(--code-font-family, monospace); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mlegend { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 10px; font-size: 11px; opacity: .8; }
  .mlegend span { display: inline-flex; align-items: center; gap: 6px; }
  .mlegend i { display: inline-block; width: 22px; height: 0; border-top: 3px solid; }
  .clrow { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; padding: 3px 0; border-bottom: 1px solid color-mix(in srgb, var(--_bp-a) 8%, transparent); }
  .clrow b { color: var(--_bp-a); font-weight: 600; }
  .clrow span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .spk { width: 100%; height: 46px; display: block; margin-top: 6px; }
  @keyframes bp-dash { to { stroke-dashoffset: -22; } }
`;

class BackplaneMap extends HTMLElement {
  constructor() {
    super();
    this._view = null;
    this._ignoredNeighbors = new Set();
    this._ignoredNeighborNames = new Set();
    this._sel = null;
    this._hist = {};
    this._narrow = false;
    this._width = 0;
    this._busy = false;
    this._pending = false;
    this._anon = null;
    this._orient = null;
    this._manualLinks = [];
    this._manualLinksLoadedAt = 0;
    this._diagramCollapsed = null;
  }

  static getStubConfig(hass) {
    const found = Object.keys(hass.states).filter((id) => id.startsWith("sensor.") && hass.states[id].attributes.backplane === true);
    return { entities: found };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "entities", selector: { entity: { multiple: true, filter: { integration: "backplane", domain: "sensor" } } } },
        { name: "internet_peers", selector: { entity: { multiple: true, filter: { integration: "backplane", domain: "sensor" } } } },
        { name: "title", selector: { text: {} } },
        {
          name: "layout",
          selector: { select: { mode: "dropdown", options: [{ value: "vertical", label: "Tree, top down" }, { value: "horizontal", label: "Tree, left to right" }] } },
        },
        { name: "height", selector: { number: { min: 300, max: 1400, step: 20, mode: "box", unit_of_measurement: "px" } } },
        { name: "hide_names", selector: { boolean: {} } },
        { name: "details", selector: { boolean: {} } },
        {
          name: "appearance",
          type: "expandable",
          flatten: true,
          icon: "mdi:palette",
          schema: [
        { name: "style", selector: { select: { mode: "dropdown", options: [{ value: "gold", label: "Cisco Cloud Control (default)" }, { value: "theme", label: "Follow my theme" }, { value: "minimal", label: "Minimal (no frame)" }] } } },
            { name: "glow", selector: { select: { mode: "dropdown", options: [{ value: "none", label: "None" }, { value: "soft", label: "Soft" }, { value: "normal", label: "Normal" }, { value: "strong", label: "Strong" }] } } },
            { name: "accent_color", selector: { text: {} } },
            { name: "background", selector: { text: {} } },
            { name: "border_radius", selector: { number: { min: 0, max: 40, step: 1, mode: "box" } } },
          ],
        },
      ],
      computeLabel: (s) =>
        ({
          entities: "Backplane devices",
          internet_peers: "Devices on the far side of the Internet cloud",
          title: "Title",
          layout: "Layout",
          height: "Height",
          hide_names: "Hide names (for screenshots)",
          details: "Show the details panel",
          appearance: "Appearance",
          style: "Style",
          glow: "Glow",
          accent_color: "Accent colour",
          background: "Card background",
          border_radius: "Corner radius (px)",
        })[s.name],
      computeHelper: (s) =>
        s.name === "entities" ? "Select the devices shown on the map." : s.name === "internet_peers" ? "These are linked to the Internet cloud, such as devices at a remote site." : undefined,
    };
  }

  setConfig(config) {
    if (!config || (!Array.isArray(config.entities) && !Array.isArray(config.sites))) {
      throw new Error("Backplane map: set 'entities' (sensor.*_backplane) or 'sites'");
    }
    this._config = config;
    this._anon = null;
    this._orient = null;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      const root = this.shadowRoot;
      root.addEventListener("click", (ev) => this._onClick(ev));
      root.addEventListener("change", (ev) => this._onChange(ev));
      root.addEventListener("pointerdown", (ev) => this._onDown(ev));
      root.addEventListener("pointermove", (ev) => this._onMove(ev));
      root.addEventListener("pointerup", (ev) => this._onUp(ev));
      root.addEventListener("pointercancel", (ev) => this._onUp(ev));
      // on the host: Chrome does not always register a wheel handler on a shadow root
      this.addEventListener("wheel", (ev) => this._onWheel(ev), { passive: false });
    }
    this._view = null;
    this._sig = "";
    if (this._hass) this.hass = this._hass;
  }

  connectedCallback() {
    if (!this._ro && window.ResizeObserver) {
      this._ro = new ResizeObserver((entries) => {
        const w = entries[0].contentRect.width;
        if (!w || Math.abs(w - this._width) < 2) return;
        this._width = w;
        const narrow = w < 720;
        if (narrow !== this._narrow) this._narrow = narrow;
        this._view = null;
        this._render();
      });
    }
    if (this._ro) this._ro.observe(this);
  }

  disconnectedCallback() {
    if (this._ro) this._ro.disconnect();
  }

  getCardSize() {
    return 10;
  }

  getGridOptions() {
    return { columns: "full", min_columns: 6, rows: "auto" };
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    this._refreshManualLinks();
    const items = mapItems(this._config);
    const sig = items.map((it) => (hass.states[it.entity] ? hass.states[it.entity].last_updated : "x")).join("|");
    if (sig === this._sig) return;
    this._sig = sig;
    this._graph = buildMapGraph(hass, this._config, this._manualLinks);
    this._remember();
    if (this._busy) this._pending = true;
    else this._render();
  }

  async _refreshManualLinks(force = false) {
    if (!this._hass || (!force && Date.now() - this._manualLinksLoadedAt < 30000)) return;
    this._manualLinksLoadedAt = Date.now();
    try {
      const result = await this._hass.callWS({
        type: "call_service",
        domain: "backplane",
        service: "get_manual_links",
        service_data: {},
        return_response: true,
      });
      const response = result && (result.response || result);
      if (!Array.isArray(response && response.links)) return;
      this._manualLinks = response.links;
      if (this._hass && this._config) {
        this._graph = buildMapGraph(this._hass, this._config, this._manualLinks);
        this._remember();
        this._render();
      }
    } catch (err) {
      console.warn("Backplane could not load manual topology links", err);
    }
  }

  get _orientation() {
    return this._orient || (this._config.layout === "horizontal" ? "horizontal" : "vertical");
  }

  get _hidden() {
    return this._anon == null ? !!this._config.hide_names : this._anon;
  }

  get _storeKey() {
    const id = this._config.id || mapItems(this._config).map((i) => i.entity).join(",");
    return `backplane-map:${id}:${this._orientation}${this._narrow ? ":narrow" : ""}`;
  }

  _pins() {
    try {
      return JSON.parse(window.localStorage.getItem(this._storeKey) || "{}") || {};
    } catch (err) {
      return {};
    }
  }

  _savePins(pins) {
    try {
      window.localStorage.setItem(this._storeKey, JSON.stringify(pins));
    } catch (err) {
      // storage can be unavailable (private mode, companion app); positions then last for the session
    }
  }

  _collapseKey() {
    const id = this._config.id || mapItems(this._config).map((item) => item.entity).join(",");
    return `backplane-map-collapsed:${id}`;
  }

  _isDiagramCollapsed() {
    if (this._diagramCollapsed !== null) return this._diagramCollapsed;
    try {
      return window.localStorage.getItem(this._collapseKey()) === "true";
    } catch (err) {
      return false;
    }
  }

  _toggleDiagram() {
    this._diagramCollapsed = !this._isDiagramCollapsed();
    try {
      window.localStorage.setItem(this._collapseKey(), String(this._diagramCollapsed));
    } catch (err) {
      // The map still collapses until the card is removed if storage is unavailable.
    }
    this._render();
  }

  // per-link traffic history for the details panel (this browser session, 1 h)
  _remember() {
    const now = Date.now();
    for (const e of this._graph.edges.values()) {
      if (!e.owner) continue;
      const h = (this._hist[e.id] ||= []);
      const last = h[h.length - 1];
      if (last && now - last[0] < 5000) continue;
      h.push([now, e.in, e.out]);
      while (h.length && h[0][0] < now - 3600 * 1000) h.shift();
    }
  }

  _label(node) {
    if (!this._hidden) return node.name;
    if (!this._alias) this._alias = new Map();
    if (!this._alias.has(node.id)) {
      const kind = node.kind === "device" ? (node.router ? "gw" : "sw") : node.kind === "ext" ? (node.gateway ? "isp-router" : node.isSwitch ? "ap" : "host") : "";
      const n = [...this._alias.keys()].filter((k) => this._alias.get(k).startsWith(`${kind}-`)).length + 1;
      this._alias.set(node.id, `${kind}-${String(n).padStart(2, "0")}`);
    }
    return node.kind === "device" || node.kind === "ext" ? this._alias.get(node.id) : node.name;
  }

  _siteName(site, i) {
    return this._hidden ? `Site ${String.fromCharCode(65 + i)}` : site.name;
  }

  // ------------------------------------------------------------ render

  _render() {
    if (!this.shadowRoot || !this._hass || !this._graph) return;
    const g = this._graph;
    if (this._hidden) this._alias = null;
    const lay = layoutMap(g, this._orientation, this._pins(), this._narrow);
    this._lay = lay;
    const devices = [...g.nodes.values()].filter((n) => n.kind === "device");
    const online = devices.filter((n) => n.up).length;
    const endpoints = [...g.nodes.values()].filter((n) => n.kind === "clients").reduce((s, n) => s + n.count, 0) + [...g.nodes.values()].filter((n) => n.kind === "ext").length;
    const utils = [...g.edges.values()].filter((e) => e.util != null && !e.down).map((e) => e.util);
    const hottest = utils.length ? Math.max(...utils) : null;
    const siteCount = lay.frames.filter((f) => f.site.name).length;
    const title = this._config.title != null ? String(this._config.title) : "Network map";
    const height = Math.max(300, Math.min(1400, num(this._config.height) || (this._narrow ? 460 : 560)));
    const showSide = this._config.details !== false || (this._sel && this._sel.type === "manual-form");
    const vertical = this._orientation !== "horizontal";
    const collapsed = this._isDiagramCollapsed();

    const header = `<div class="mhdr">
      <div><div class="mttl">${esc(title)}</div>
        <div class="msub">${siteCount > 1 ? `${siteCount} sites &middot; ` : ""}${devices.length} network ${devices.length === 1 ? "device" : "devices"} &middot; ${endpoints} endpoints &middot; LLDP + MAC discovery, with manual links</div></div>
      <div class="chips">
        <span class="chip ${online < devices.length ? "bad" : ""}">Online <b>${online}/${devices.length}</b></span>
        ${hottest != null ? `<span class="chip">Hottest link <b style="color:${utilColor(hottest)}">${esc(Math.round(hottest))} %</b></span>` : ""}
      </div></div>`;
    const tools = collapsed
      ? `<div class="tools"><button class="tb" data-act="toggle-diagram">Expand diagram</button></div>`
      : `<div class="tools">
      <button class="tb ${vertical ? "on" : ""}" data-act="vertical">Top down</button>
      <button class="tb ${vertical ? "" : "on"}" data-act="horizontal">Left to right</button>
      <button class="tb" data-act="fit">Fit</button>
      <button class="tb" data-act="scan-lldp" title="Refresh LLDP and CDP neighbors on every Backplane switch">Scan LLDP</button>
      <button class="tb" data-act="link-devices" title="Create a manual link between two devices">Link devices</button>
      <button class="tb" data-act="toggle-diagram">Collapse diagram</button>
      <button class="tb" data-act="reset" title="Forget dragged positions">Reset layout</button>
      <button class="tb ${this._hidden ? "on" : ""}" data-act="names">Hide names</button>
      <button class="tb right" data-act="png">Export PNG</button>
      <button class="tb" data-act="svg">SVG</button>
    </div>`;
    const svg = `<svg id="map" xmlns="http://www.w3.org/2000/svg" font-family="var(--primary-font-family, sans-serif)"><g id="vp">${this._svgContent(lay)}</g></svg>`;
    const legend = `<div class="mlegend">
      <span><i style="border-color:#69f0ae"></i>load &lt; 30 %</span><span><i style="border-color:#ffb300"></i>30&ndash;70 %</span>
      <span><i style="border-color:#ff5252"></i>&gt; 70 %</span><span><i style="border-color:${MAP_UNKNOWN};border-top-width:6px"></i>thicker = faster</span>
      <span><i style="border-color:${MAP_DOWN};border-top-style:dashed"></i>down</span>
      ${this._config.vpn ? `<span><i style="border-color:${MAP_VPN};border-top-style:dashed"></i>${esc(this._vpnLabel())}</span>` : ""}
      <span>moving dots = live traffic &middot; drag nodes, scroll to zoom</span></div>`;
    const body = collapsed ? "" : `<div class="mbody ${this._narrow || !showSide ? "narrow" : ""}">
      <div><div class="stage" style="height:${height}px">${svg}</div>${legend}</div>
      ${showSide ? `<div class="side">${this._sidePanel()}</div>` : ""}</div>`;
    this.shadowRoot.innerHTML = `<style>${STYLE}${MAP_STYLE}</style><ha-card style="${esc(appearanceVars(this._config))}">${header}${tools}${body}</ha-card>`;
    this._svg = this.shadowRoot.getElementById("map");
    this._vp = this.shadowRoot.getElementById("vp");
    if (!this._view || this._auto) {
      this._auto = true;
      this._fit();
      // the stage gets its final size only after the dashboard laid the card out
      requestAnimationFrame(() => this._auto && this._fit());
      setTimeout(() => this._auto && this._fit(), 400);
    } else this._applyView();
  }

  _vpnLabel() {
    const v = this._config.vpn;
    return String((v && typeof v === "object" && v.label) || "VPN");
  }

  _svgContent(lay) {
    const g = this._graph;
    const P = lay.pos;
    const frames = lay.frames
      .map((f, i) =>
        f.site.name
          ? `<g class="frame"><rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" rx="16" style="fill:color-mix(in srgb, var(--_bp-a) 3%, transparent);stroke:color-mix(in srgb, var(--_bp-a) 22%, transparent)" stroke-dasharray="4 5"/>
             <text x="${f.x + 18}" y="${f.y + 26}" font-size="12" font-weight="800" letter-spacing="1.6" style="fill:var(--_bp-a)">${esc(this._siteName(f.site, i).toUpperCase())}</text></g>`
          : "",
      )
      .join("");
    const edges = [...g.edges.values()].filter((e) => P[e.a] && P[e.b]).map((e) => this._edgeSvg(e, P, lay.vertical)).join("");
    const vpn = this._vpnSvg(lay);
    const nodes = [...g.nodes.values()].filter((n) => P[n.id]).map((n) => this._nodeSvg(n, P[n.id])).join("");
    return `${frames}<g id="edges">${vpn}${edges}</g><g id="nodes">${nodes}</g>`;
  }

  // Which site gateways the VPN connects: chain (default), mesh, star or explicit links.
  _vpnEnds(lay) {
    const v = this._config.vpn;
    if (!v || lay.frames.length < 2) return [];
    const opts = typeof v === "object" ? v : {};
    const pick = (f) => {
      const ns = f.ids.map((id) => this._graph.nodes.get(id)).filter(Boolean);
      const devs = ns.filter((n) => n.kind === "device");
      const gw = devs.find((n) => n.router) || ns.find((n) => n.kind === "ext" && n.gateway) || devs[0];
      return gw ? gw.id : null;
    };
    const sites = lay.frames.map((f, i) => ({ i, name: String((f.site && f.site.name) || ""), end: pick(f) })).filter((s) => s.end);
    if (sites.length < 2) return [];
    const byName = (name) => sites.find((s) => s.name.toLowerCase() === String(name || "").toLowerCase());
    const pairs = [];
    const seen = new Set();
    const add = (a, b, link) => {
      if (!a || !b || a === b) return;
      const key = [a.i, b.i].sort((x, y) => x - y).join("|");
      if (seen.has(key)) return;
      seen.add(key);
      pairs.push({ a, b, link: link || null });
    };
    if (Array.isArray(opts.links) && opts.links.length) {
      for (const l of opts.links) if (l && typeof l === "object") add(byName(l.from), byName(l.to), l);
      return pairs;
    }
    const mode = String(opts.mode || "chain").toLowerCase();
    if (mode === "mesh") {
      for (let i = 0; i < sites.length; i += 1) for (let j = i + 1; j < sites.length; j += 1) add(sites[i], sites[j]);
    } else if (mode === "star") {
      const hub = byName(opts.hub) || sites[0];
      for (const s of sites) add(hub, s);
    } else {
      for (let i = 0; i + 1 < sites.length; i += 1) add(sites[i], sites[i + 1]);
    }
    return pairs;
  }

  _vpnLatency(entityId) {
    const ent = typeof entityId === "string" && this._hass ? this._hass.states[entityId] : null;
    return ent && Number.isFinite(parseFloat(ent.state)) ? ` \u00b7 ${Math.round(parseFloat(ent.state))} ms` : "";
  }

  // Geometry of every VPN line. Lines that skip sites arc higher (or further out when
  // the sites are stacked), so their labels never sit on top of each other.
  _vpnGeo(lay) {
    const P = lay.pos;
    const v = this._config.vpn;
    const opts = v && typeof v === "object" ? v : {};
    const frameTop = lay.frames.length ? Math.min(...lay.frames.map((f) => f.y)) : 0;
    const side = lay.frames.length ? Math.max(...lay.frames.map((f) => f.x + f.w)) + 30 : 0;
    return this._vpnEnds(lay)
      .filter((p) => P[p.a.end] && P[p.b.end])
      .map(({ a, b, link }) => {
        let p1 = P[a.end];
        let p2 = P[b.end];
        // sites above each other (phones, left-to-right layout): curve out to the side
        const fa = lay.frames[a.i];
        const fb = lay.frames[b.i];
        const stacked = fa && fb ? fa.y + fa.h <= fb.y + 1 || fb.y + fb.h <= fa.y + 1 : Math.abs(p1.x - p2.x) < MAP_W;
        if (stacked ? p1.y > p2.y : p1.x > p2.x) [p1, p2] = [p2, p1];
        const span = Math.max(1, Math.abs(a.i - b.i));
        const lift = (span - 1) * 40;
        const ent = link && typeof link.latency_entity === "string" ? link.latency_entity : opts.latency_entity;
        const base = link && link.label ? String(link.label) : this._vpnLabel();
        const label = `${base}${this._vpnLatency(ent)}`;
        if (stacked) {
          // the curve reaches 3/4 of the way to its control points: put the outermost
          // point (and the label) just right of the site frames
          const x0 = (p1.x + p2.x) / 2 + MAP_W / 2;
          const peak = side + lift * 1.6;
          const sx = (peak - 0.25 * x0) / 0.75;
          return {
            d: `M${p1.x + MAP_W / 2} ${p1.y} C${sx} ${p1.y} ${sx} ${p2.y} ${p2.x + MAP_W / 2} ${p2.y}`,
            lx: peak,
            ly: (p1.y + p2.y) / 2,
            label,
            ext: { x: peak, y: (p1.y + p2.y) / 2 },
          };
        }
        const mx = (p1.x + p2.x) / 2;
        // the curve peaks halfway to its control point: aim the peak just above the
        // site frames, lines that skip a site peak one label height higher
        const avg = (p1.y + p2.y) / 2;
        const ly = Math.min(lay.vertical ? frameTop - 26 : Math.min(p1.y, p2.y) - 50, avg - 40) - lift;
        const top = 2 * ly - avg;
        return {
          d: `M${p1.x + MAP_W / 2} ${p1.y} Q${mx} ${top} ${p2.x - MAP_W / 2} ${p2.y}`,
          lx: mx,
          ly,
          label,
          ext: { x: mx, y: ly },
        };
      });
  }

  _vpnSvg(lay) {
    return this._vpnGeo(lay)
      .map(({ d, lx, ly, label }) => {
        const w = Math.max(80, label.length * 6.6 + 24);
        return `<g class="vpn" data-vpn="1"><path d="${d}" fill="none" stroke="${MAP_VPN}" stroke-width="2" stroke-dasharray="6 6" style="animation:bp-dash 1.6s linear infinite"/>
          <rect x="${lx - w / 2}" y="${ly - 11}" width="${w}" height="22" rx="11" fill="#1a1530" stroke="${MAP_VPN}"/>
          <text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" fill="#c5bdff">${esc(label)}</text></g>`;
      })
      .join("");
  }

  _edgeSvg(e, P, vertical) {
    const na = this._graph.nodes.get(e.a);
    const nb = this._graph.nodes.get(e.b);
    // draw from the node higher up the tree to the one below
    const aFirst = vertical ? P[e.a].y <= P[e.b].y : P[e.a].x <= P[e.b].x;
    const top = aFirst ? e.a : e.b;
    const bottom = aFirst ? e.b : e.a;
    const d = mapPath(P[top], P[bottom], vertical);
    const selected = this._sel && this._sel.type === "edge" && this._sel.id === e.id;
    const hit = `<path class="hit" d="${d}" stroke-width="16"/>`;
    if (e.kind === "routed") {
      const mx = (P[e.a].x + P[e.b].x) / 2;
      const my = (P[e.a].y + P[e.b].y) / 2;
      const label = e.label ? `<g><rect x="${mx - Math.max(42, e.label.length * 3.2 + 14)}" y="${my - 11}" width="${Math.max(84, e.label.length * 6.4 + 28)}" height="22" rx="11" fill="#101b23" stroke="#00bceb"/><text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="10.5" fill="#9be8ff">${esc(e.label)}</text></g>` : "";
      return `<g class="edge" data-edge="${e.key}">${hit}<path d="${d}" fill="none" stroke="#00bceb" stroke-width="2.4" stroke-dasharray="8 5"/>${label}</g>`;
    }
    if (e.kind === "clients") {
      return `<g class="edge" data-edge="${e.key}">${hit}<path d="${d}" fill="none" stroke="${MAP_UNKNOWN}" stroke-width="1.6" stroke-dasharray="2 5" opacity=".8"/></g>`;
    }
    if (e.kind === "uplink") {
      return `<g class="edge" data-edge="${e.key}">${hit}<path d="${d}" fill="none" stroke="${MAP_UNKNOWN}" stroke-width="2.4" opacity=".7"/></g>`;
    }
    const color = e.down ? MAP_DOWN : utilColor(e.util);
    const w = linkWidth(e.trunk ? e.linkSpd : e.spd);
    const glow = selected ? `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w + 6}" opacity=".18"/>` : "";
    let lines;
    if (e.down) {
      lines = `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-dasharray="7 6"/>`;
    } else if (e.trunk) {
      lines = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w * 2 + 3}"/><path d="${d}" fill="none" stroke="#141414" stroke-width="${w * 2 - 3}"/>`;
    } else {
      lines = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`;
    }
    // live traffic: dots move along the busier direction, faster with more traffic
    let dots = "";
    const bps = Math.max(e.in, e.out);
    if (!e.down && bps > 2000) {
      const dur = Math.max(0.8, 4.2 - 0.38 * Math.log10(bps)).toFixed(2);
      const ownerOnTop = e.owner === top;
      const downward = ownerOnTop ? e.out >= e.in : e.in > e.out;
      const kp = downward ? "0;1" : "1;0";
      dots = [0, 0.5]
        .map((off) => `<circle r="2.6" fill="#fff" opacity=".9"><animateMotion dur="${dur}s" begin="-${(off * dur).toFixed(2)}s" repeatCount="indefinite" keyPoints="${kp}" keyTimes="0;1" calcMode="linear" path="${d}"/></circle>`)
        .join("");
    }
    // label near the upper end: port and load (or how long it is down)
    const p1 = P[top];
    const p2 = P[bottom];
    const lx = vertical ? p1.x + (p2.x - p1.x) * 0.42 + (p2.x >= p1.x ? 10 : -10) : (p1.x + p2.x) / 2;
    const ly = vertical ? p1.y + (p2.y - p1.y) * 0.55 : (p1.y + p2.y) / 2 - 9;
    const anchor = vertical ? (p2.x >= p1.x ? "start" : "end") : "middle";
    const topEnd = e.ends[top] || e.ends[bottom] || { ports: [] };
    const portName = topEnd.lag || (topEnd.ports[0] ? shortPort(topEnd.ports[0]) : "");
    const text = e.down
      ? `${portName ? `${portName} · ` : ""}down${e.downFor ? ` ${fmtDur(e.downFor)}` : ""}`
      : `${portName}${e.util != null ? ` · ${e.util < 1 && e.util > 0 ? "<1" : Math.round(e.util)} %` : ""}`;
    const label = text
      ? `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" font-size="10.5" fill="${e.down ? MAP_DOWN : color}" paint-order="stroke" stroke="#111" stroke-width="3" stroke-opacity=".6">${esc(text)}</text>`
      : "";
    let badge = "";
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    if (e.down) {
      badge = `<g transform="translate(${mx.toFixed(1)} ${my.toFixed(1)})"><circle r="9" fill="#2a1212" stroke="${MAP_DOWN}" stroke-width="1.5"/>
        <path d="M-4 -1 l3 -3 M1 4 l3 -3 M-2 2 l4 -4" stroke="${MAP_DOWN}" stroke-width="1.6" fill="none" stroke-linecap="round"/></g>`;
    } else if (e.trunk) {
      const t = `${e.lag || "LAG"} · ${e.count}×${speedShort(e.linkSpd)}`;
      const bw = t.length * 6.2 + 18;
      badge = `<g transform="translate(${mx.toFixed(1)} ${my.toFixed(1)})"><rect x="${-bw / 2}" y="-10" width="${bw}" height="20" rx="10" fill="#1d1a10" style="stroke:color-mix(in srgb, var(--_bp-a) 70%, transparent)"/>
        <text y="4" text-anchor="middle" font-size="10.5" font-weight="600" style="fill:var(--_bp-a)">${esc(t)}</text></g>`;
    }
    return `<g class="edge" data-edge="${e.key}">${hit}${glow}${lines}${dots}${label}${badge}</g>`;
  }

  _nodeSvg(n, p) {
    const below = this._lay && !this._lay.vertical;
    const selected = this._sel && this._sel.type === "node" && this._sel.id === n.id;
    const name = clip(this._label(n), 20);
    const tr = `transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})"`;
    if (n.kind === "internet") {
      return `<g class="node" data-node="${n.key}" ${tr}>
        <circle r="${MAP_R}" fill="#10251c" stroke="#69f0ae" stroke-width="2"/>
        <g stroke="#69f0ae" stroke-width="1.5" fill="none"><circle r="10"/><ellipse rx="4.5" ry="10"/><path d="M-10 0 H10"/></g>
        <text x="${below ? 0 : MAP_R + 10}" y="${below ? MAP_R + 15 : -3}" ${below ? 'text-anchor="middle"' : ""} font-size="12" font-weight="600" fill="var(--primary-text-color, #eee)">Internet</text>
        <text x="${below ? 0 : MAP_R + 10}" y="${below ? MAP_R + 28 : 12}" ${below ? 'text-anchor="middle"' : ""} font-size="10" opacity=".65" fill="var(--primary-text-color, #eee)">${esc(clip(n.sub, 26))}</text></g>`;
    }
    if (n.kind === "modem") {
      return `<g class="node" data-node="${n.key}" ${tr}>
        <rect x="-42" y="-20" width="84" height="40" rx="8" fill="#10232d" stroke="#00bceb" stroke-width="1.8"${selected ? ' style="filter:drop-shadow(0 0 5px #00bceb)"' : ""}/>
        <path d="M-25 3h50M-18 -4v-5m12 5v-8M0 -4v-5m12 5v-8m12 8v-5" stroke="#69f0ae" stroke-width="1.5" stroke-linecap="round"/>
        <text x="0" y="37" text-anchor="middle" font-size="11" font-weight="700" fill="var(--primary-text-color, #eee)">${esc(clip(n.name, 20))}</text>
        <text x="0" y="50" text-anchor="middle" font-size="9.5" opacity=".7" fill="var(--primary-text-color, #eee)">${esc(clip(n.sub || "WAN", 30))}</text></g>`;
    }
    if (n.kind === "clients") {
      return `<g class="node" data-node="${n.key}" ${tr}>
        <circle r="${MAP_R}" fill="#151515" stroke="${selected ? "#fff" : MAP_UNKNOWN}" stroke-width="1.6" stroke-dasharray="3 4"/>
        <text y="5" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-text-color, #eee)">${esc(n.name)}</text>
        <text y="${MAP_R + 16}" text-anchor="middle" font-size="10" opacity=".6" fill="var(--primary-text-color, #eee)">${esc(clip(n.sub, 30))}</text></g>`;
    }
    const ext = n.kind === "ext";
    const down = n.kind === "device" && !n.up;
    const health = n.health && Number.isFinite(Number(n.health.score)) ? Number(n.health.score) : null;
    const ringColor = down ? MAP_DOWN : ext ? MAP_UNKNOWN : health == null ? "#69f0ae" : GRADE_COLORS[n.health.grade] || "#69f0ae";
    const circ = 2 * Math.PI * 8;
    const frac = ext || health == null ? 1 : Math.max(0.04, health / 100);
    const sub = down
      ? `last seen ${n.conn && n.conn.last_seen ? fmtAgo(Date.now() / 1000 - n.conn.last_seen) : "?"} ago`
      : ext
        ? n.sub || (n.host && !this._hidden ? n.host : "LLDP neighbour")
        : n.sub || n.brand;
    const stroke = selected ? "#fff" : down ? MAP_DOWN : ext ? "color-mix(in srgb, var(--primary-text-color, #eee) 30%, transparent)" : "color-mix(in srgb, var(--_bp-a) 85%, transparent)";
    const glow = !ext && !down ? "filter:drop-shadow(0 0 6px color-mix(in srgb, var(--_bp-a) 45%, transparent))" : "";
    const drops = !down && n.conn && num(n.conn.path_drops_24h) > 0 ? `<circle cx="${MAP_W / 2 - 9}" cy="${-MAP_H / 2 + 9}" r="3.5" fill="#40c4ff"><title>${esc(`${n.conn.path_drops_24h} path drops in 24 h`)}</title></circle>` : "";
    return `<g class="node" data-node="${n.key}" ${tr}>
      <rect x="${-MAP_W / 2}" y="${-MAP_H / 2}" width="${MAP_W}" height="${MAP_H}" rx="10" fill="${down ? "#241313" : "#151515"}" stroke-width="${selected ? 2.4 : ext ? 1.2 : 1.8}" ${down ? 'stroke-dasharray="6 4"' : ""} style="stroke:${stroke};${glow}"/>
      <circle cx="${-MAP_W / 2 + 18}" cy="0" r="8" fill="none" stroke="${ringColor}" stroke-opacity=".25" stroke-width="3"/>
      <circle cx="${-MAP_W / 2 + 18}" cy="0" r="8" fill="none" stroke="${ringColor}" stroke-width="3" stroke-dasharray="${(frac * circ).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 ${-MAP_W / 2 + 18} 0)" stroke-linecap="round"/>
      <text x="${-MAP_W / 2 + 34}" y="-3" font-size="12.5" font-weight="700" ${ext ? 'fill="var(--primary-text-color, #eee)"' : `style="fill:${down ? MAP_DOWN : "var(--_bp-a)"}"`}>${esc(name)}</text>
      <text x="${-MAP_W / 2 + 34}" y="13" font-size="10" opacity=".65" fill="var(--primary-text-color, #eee)">${esc(clip(sub, 22))}</text>${drops}</g>`;
  }

  // ------------------------------------------------------------ side panel

  _sidePanel() {
    const sel = this._sel;
    const g = this._graph;
    if (sel && sel.type === "manual-form") return this._manualLinkForm();
    if (sel && sel.type === "node" && g.nodes.has(sel.id)) return this._nodePanel(g.nodes.get(sel.id));
    if (sel && sel.type === "edge" && g.edges.has(sel.id)) return this._edgePanel(g.edges.get(sel.id));
    const down = [...g.nodes.values()].filter((n) => n.kind === "device" && !n.up);
    const hot = [...g.edges.values()].filter((e) => e.util != null && !e.down).sort((x, y) => y.util - x.util).slice(0, 3);
    const nameOf = (id) => esc(this._label(g.nodes.get(id)));
    return `<h5>Overview</h5>
      ${down.length ? `<div class="sec" style="margin-top:0">${down.map((n) => `<div class="clrow"><b style="color:${MAP_DOWN}">down</b><span>${esc(this._label(n))}</span><span>${esc(fmtDur(n.conn.down_now))}</span></div>`).join("")}</div>` : ""}
      <div class="sec" style="margin-top:${down.length ? 16 : 0}px"><h5>Busiest links</h5>${
        hot.length
          ? hot.map((e) => `<div class="clrow" data-pick-edge="${e.key}" style="cursor:pointer"><b style="color:${utilColor(e.util)}">${esc(Math.round(e.util))} %</b><span>${nameOf(e.a)} &harr; ${nameOf(e.b)}</span><span>${esc(fmtRate(Math.max(e.in, e.out)))}</span></div>`).join("")
          : `<p>No load data yet.</p>`
      }</div>
      <div class="sec"><h5>How it was found</h5><p>LLDP between switches and hosts, MAC tables for endpoints, router ports from bp-ports. Use Link devices for connections that LLDP/CDP cannot report; drag nodes to pin them, or tap a node or link for details.</p></div>`;
  }

  _manualLinkForm() {
    const devices = [...this._graph.nodes.values()].filter((n) => n.kind === "device");
    if (devices.length < 2) return `<div class="close" data-act="clear" style="float:right">close &times;</div><h5>Link devices</h5><p>At least two Backplane devices are needed.</p>`;
    const options = (selected) => devices.map((n) => `<option value="${esc(n.entity)}" ${n.entity === selected ? "selected" : ""}>${esc(n.name)}</option>`).join("");
    const portOptions = (entity) => this._manualPortOptions(entity);
    const a = devices[0];
    const b = devices[1];
    return `<div class="close" data-act="clear" style="float:right">close &times;</div><h5>Manual device link</h5>
      <p>Connect devices even when one does not report LLDP/CDP. Pick ports when known; the link is saved in Home Assistant.</p>
      <label class="mfield">Device A<select data-manual="entity-a">${options(a.entity)}</select></label>
      <label class="mfield">Port on A<select data-manual="port-a">${portOptions(a.entity)}</select></label>
      <label class="mfield">Device B<select data-manual="entity-b">${options(b.entity)}</select></label>
      <label class="mfield">Port on B<select data-manual="port-b">${portOptions(b.entity)}</select></label>
      <div class="nb-actions"><button class="tb" data-act="save-manual-link">Save link</button></div>`;
  }

  _manualPortOptions(entity) {
    const node = [...this._graph.nodes.values()].find((n) => n.kind === "device" && n.entity === entity);
    const ports = node ? node.ports.filter((p) => p.k === "eth" || p.k === "lag") : [];
    return `<option value="">Port optional</option>${ports.map((p) => `<option value="${esc(p.n)}">${esc(p.n)}${p.up ? " · up" : ""}</option>`).join("")}`;
  }

  _onChange(ev) {
    const field = ev.target && ev.target.dataset && ev.target.dataset.manual;
    if (field !== "entity-a" && field !== "entity-b") return;
    const side = field === "entity-a" ? "a" : "b";
    const port = this.shadowRoot.querySelector(`[data-manual="port-${side}"]`);
    if (port) port.innerHTML = this._manualPortOptions(ev.target.value);
  }

  _nodePanel(n) {
    const g = this._graph;
    const back = `<div class="close" data-act="clear" style="float:right">close &times;</div>`;
    if (n.kind === "clients") {
      const owner = g.nodes.get(n.owner);
      const rows = n.rows
        .map((p) => {
          const names = (p.mac || []).map(macName).filter(Boolean);
          const label = this._hidden ? "" : p.a || names.slice(0, 2).join(", ");
          return `<div class="clrow"><b>${esc(panelLabel(p))}</b><span>${esc(label || `${p.mac_n} ${p.mac_n === 1 ? "device" : "devices"}`)}</span><span>${esc(speedLabel(p.spd))}</span></div>`;
        })
        .join("");
      return `${back}<h5>Endpoints</h5><div class="big">${esc(n.count)} on ${esc(this._label(owner))}</div>${rows}`;
    }
    if (n.kind === "internet") {
      return `${back}<h5>Uplink</h5><div class="big">Internet</div><p>${esc(n.sub)}</p>`;
    }
    if (n.kind === "modem") {
      return `${back}<h5>WAN handoff</h5><div class="big">${esc(n.name)}</div>
        <div class="cards">${this._kc("Gateway", this._hidden ? "hidden" : n.host || "-")}${this._kc("Routed subnet", n.subnet || "-")}</div>
        <p style="margin-top:10px">Manually declared WAN handoff; interface state and traffic are shown on each firewall.</p>`;
    }
    if (n.kind === "ext") {
      return `${back}<h5>LLDP neighbour</h5><div class="big">${esc(this._label(n))}</div>
        <div class="cards">${this._kc("System", n.descr ? clip(n.descr, 40) : "-")}${this._kc("Address", this._hidden ? "hidden" : n.host || "-")}</div>
        <p style="margin-top:10px">Seen by Backplane over LLDP, not polled itself.</p>
        <div class="nb-actions" style="margin:0"><button class="tb" data-add-neighbor="${esc(n.host || "manual")}" data-neighbor-name="${esc(n.name || this._label(n))}">Probe / add to Backplane</button>${n.host ? `<button class="tb" data-ignore-neighbor="${esc(n.host)}" data-ignore-name="${esc(n.name || this._label(n))}">Ignore permanently</button>` : ""}</div>`;
    }
    const c = n.conn || {};
    const t = n.totals || {};
    const up = n.ports.filter((p) => p.k === "eth" && p.up).length;
    const all = n.ports.filter((p) => p.k === "eth").length;
    const findings = (n.health && n.health.findings) || [];
    return `${back}<h5>${n.up ? "Device" : "Device &middot; offline"}</h5><div class="big">${esc(this._label(n))}</div>
      <div class="cards">
        ${this._kc("Model", [n.brand, n.sub].filter(Boolean).join(" ") || "-")}
        ${this._kc("Health", n.health ? `${n.health.score} · ${n.health.grade}` : "-")}
        ${this._kc(n.up ? "Uptime" : "Down for", n.up ? fmtUptime(n.uptime) : fmtDur(c.down_now))}
        ${this._kc("Ports up", `${up}/${all}`)}
        ${this._kc("Traffic in", fmtRate(t.in))}
        ${this._kc("Traffic out", fmtRate(t.out))}
        ${this._kc("Outages 24 h", `${num(c.outages_24h)}`)}
        ${this._kc("Path drops 24 h", `${num(c.path_drops_24h)}`)}
      </div>
      ${findings.length ? `<div class="sec"><h5>Health</h5>${findings.slice(0, 4).map((f) => `<div class="fd"><i style="background:${LEVEL_COLORS[f.level] || "#888"}"></i><span>${esc(f.msg)}</span></div>`).join("")}</div>` : ""}
      <div class="sec"><p class="close" data-more="${esc(n.entity)}">Open entity &rarr;</p></div>`;
  }

  _edgePanel(e) {
    const g = this._graph;
    const a = g.nodes.get(e.a);
    const b = g.nodes.get(e.b);
    const back = `<div class="close" data-act="clear" style="float:right">close &times;</div>`;
    const title = `${esc(this._label(a))} &rlarr; ${esc(this._label(b))}`;
    if (e.kind === "routed") {
      return `${back}<h5>Network route</h5><div class="big">${title}</div>
        <div class="cards">${this._kc("Route", e.label || "Connected network")}${this._kc("Gateway", this._hidden ? "hidden" : e.gateway || "—")}</div>
        <p style="margin-top:10px">Inferred from device interface subnets and routing-table next hops.</p>`;
    }
    if (e.kind === "clients" || e.kind === "uplink") return `${back}<h5>Link</h5><div class="big">${title}</div><p>No port data for this link.</p>`;
    const side = (n) => {
      const end = e.ends[n.id];
      if (end) return `${end.lag ? `${end.lag} · ` : ""}${end.ports.map(shortPort).join(", ")}`;
      const other = Object.values(e.ends)[0];
      return other && other.remote.length ? other.remote.join(", ") : "-";
    };
    const h = this._hist[e.id] || [];
    let spark = `<p style="margin-top:8px">collecting samples&hellip;</p>`;
    if (h.length >= 2) {
      const W = 260;
      const H = 46;
      const max = Math.max(1000, ...h.map((r) => Math.max(r[1], r[2]))) * 1.1;
      const t0 = h[0][0];
      const t1 = h[h.length - 1][0] || t0 + 1;
      const sx = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
      const sy = (v) => H - 3 - (v / max) * (H - 8);
      const line = (k) => h.map((r, i) => `${i ? "L" : "M"}${sx(r[0]).toFixed(1)} ${sy(r[k]).toFixed(1)}`).join(" ");
      spark = `<svg class="spk" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${line(1)}" fill="none" stroke="${IN_COLOR}" stroke-width="1.6" vector-effect="non-scaling-stroke"/><path d="${line(2)}" fill="none" stroke="${OUT_COLOR}" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>`;
    }
    const ownerName = e.owner ? this._label(g.nodes.get(e.owner)) : "";
    const manual = e.manualLinks && e.manualLinks.length
      ? `<div class="sec"><h5>Manual associations</h5>${e.manualLinks.map((link) => `<div class="clrow"><span>${esc(link.port_a || "-")} ↔ ${esc(link.port_b || "-")}</span><button class="tb" data-remove-manual-link="${esc(link.id)}">Remove</button></div>`).join("")}</div>`
      : "";
    return `${back}<h5>Link${e.down ? " &middot; down" : ""}</h5><div class="big">${title}</div>${e.manual ? `<p>Manually associated${e.kind === "lldp" ? " alongside the discovered link" : ""}.</p>` : ""}
      <div class="cards">
        ${this._kc(`${clip(this._label(a), 14)} side`, side(a))}
        ${this._kc(`${clip(this._label(b), 14)} side`, side(b))}
        ${this._kc("Speed", e.trunk ? `${e.count} × ${speedLabel(e.linkSpd)}${e.lag ? " · LAG" : ""}` : speedLabel(e.spd))}
        ${this._kc("Load", e.util != null ? `${Math.round(e.util * 10) / 10} %` : "-")}
        ${this._kc(`In at ${clip(ownerName, 10)}`, fmtRate(e.in))}
        ${this._kc(`Out at ${clip(ownerName, 10)}`, fmtRate(e.out))}
        ${this._kc("Errors", `${e.errors}`)}
        ${this._kc("State", e.down ? `down${e.downFor ? ` ${fmtDur(e.downFor)}` : ""}` : "up")}
      </div>
      <div class="sec"><h5>Traffic &middot; this session</h5>${spark}</div>${manual}`;
  }

  _kc(k, v) {
    return `<div class="kc"><div class="k">${esc(k)}</div><div class="v" title="${esc(v)}">${esc(v)}</div></div>`;
  }

  // ------------------------------------------------------------ view

  _bbox() {
    const P = this._lay.pos;
    const ids = Object.keys(P);
    if (!ids.length) return { x: 0, y: 0, w: 100, h: 100 };
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const f of this._lay.frames) {
      x0 = Math.min(x0, f.x);
      y0 = Math.min(y0, f.y);
      x1 = Math.max(x1, f.x + f.w);
      y1 = Math.max(y1, f.y + f.h);
    }
    for (const id of ids) {
      x0 = Math.min(x0, P[id].x - MAP_W / 2);
      y0 = Math.min(y0, P[id].y - MAP_H / 2 - 60);
      x1 = Math.max(x1, P[id].x + MAP_W / 2 + 40);
      y1 = Math.max(y1, P[id].y + MAP_H / 2 + 24);
    }
    if (this._config && this._config.vpn) {
      for (const g of this._vpnGeo(this._lay)) {
        const w = Math.max(80, g.label.length * 6.6 + 24) / 2;
        x0 = Math.min(x0, g.lx - w);
        x1 = Math.max(x1, g.ext.x + w);
        y0 = Math.min(y0, g.ly - 16);
        y1 = Math.max(y1, g.ly + 16);
      }
    }
    return { x: x0 - 10, y: y0 - 10, w: x1 - x0 + 20, h: y1 - y0 + 20 };
  }

  _fit() {
    if (!this._svg) return;
    // layout size, not the on-screen rect: a CSS zoom or transform on a parent
    // would otherwise shrink the map into one corner
    const W = this._svg.clientWidth || this._svg.getBoundingClientRect().width || 800;
    const H = this._svg.clientHeight || this._svg.getBoundingClientRect().height || 500;
    const b = this._bbox();
    const k = Math.max(0.15, Math.min(1.3, Math.min(W / b.w, H / b.h)));
    this._view = { k, x: (W - b.w * k) / 2 - b.x * k, y: (H - b.h * k) / 2 - b.y * k };
    this._applyView();
  }

  _applyView() {
    if (this._vp && this._view) this._vp.setAttribute("transform", `translate(${this._view.x.toFixed(1)} ${this._view.y.toFixed(1)}) scale(${this._view.k.toFixed(4)})`);
  }

  _toMap(ev) {
    const r = this._svg.getBoundingClientRect();
    const v = this._view;
    // undo any CSS scale between the page and the stage
    const s = this._svg.clientWidth ? r.width / this._svg.clientWidth || 1 : 1;
    return { x: ((ev.clientX - r.left) / s - v.x) / v.k, y: ((ev.clientY - r.top) / s - v.y) / v.k };
  }

  // ------------------------------------------------------------ input

  _onWheel(ev) {
    if (!this._svg || !this._view || !ev.composedPath().includes(this._svg)) return;
    ev.preventDefault();
    const r = this._svg.getBoundingClientRect();
    const sc = this._svg.clientWidth ? r.width / this._svg.clientWidth || 1 : 1;
    const mx = (ev.clientX - r.left) / sc;
    const my = (ev.clientY - r.top) / sc;
    const k0 = this._view.k;
    const k = Math.max(0.2, Math.min(3, k0 * Math.exp(-ev.deltaY * 0.0015)));
    this._auto = false;
    this._view = { k, x: mx - ((mx - this._view.x) * k) / k0, y: my - ((my - this._view.y) * k) / k0 };
    this._applyView();
  }

  _pinchState() {
    const pts = [...this._pts.values()];
    const r = this._svg.getBoundingClientRect();
    return {
      dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
      mid: { x: (pts[0].x + pts[1].x) / 2 - r.left, y: (pts[0].y + pts[1].y) / 2 - r.top },
    };
  }

  _onDown(ev) {
    if (!this._svg || !ev.composedPath().includes(this._svg) || ev.button > 0) return;
    (this._pts ||= new Map()).set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this._pts.size === 2) {
      // two fingers: pinch to zoom
      this._drag = null;
      this._pinch = { ...this._pinchState(), view: { ...this._view } };
      this._auto = false;
      this._busy = true;
      return;
    }
    const path = ev.composedPath();
    const nodeEl = path.find((el) => el.dataset && el.dataset.node);
    const edgeEl = nodeEl ? null : path.find((el) => el.dataset && el.dataset.edge);
    this._drag = {
      edge: edgeEl ? edgeEl.dataset.edge : null,
      key: nodeEl ? nodeEl.dataset.node : null,
      id: ev.pointerId,
      node: nodeEl ? this._graph.byKey.get(nodeEl.dataset.node) : null,
      el: nodeEl || null,
      sx: ev.clientX,
      sy: ev.clientY,
      view: { ...this._view },
      start: nodeEl ? { ...this._lay.pos[this._graph.byKey.get(nodeEl.dataset.node)] } : null,
      moved: false,
    };
    this._busy = true;
    try {
      this._svg.setPointerCapture(ev.pointerId);
    } catch (err) {
      // capture is optional
    }
  }

  _onMove(ev) {
    if (this._pts && this._pts.has(ev.pointerId)) this._pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this._pinch && this._pts.size === 2) {
      const now = this._pinchState();
      const v0 = this._pinch.view;
      const k = Math.max(0.2, Math.min(3, (v0.k * now.dist) / this._pinch.dist));
      const m0 = this._pinch.mid;
      this._view = { k, x: now.mid.x - ((m0.x - v0.x) * k) / v0.k, y: now.mid.y - ((m0.y - v0.y) * k) / v0.k };
      this._applyView();
      return;
    }
    const d = this._drag;
    if (!d || d.id !== ev.pointerId) return;
    const dx = ev.clientX - d.sx;
    const dy = ev.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    if (d.node) {
      const k = this._view.k;
      const p = { x: d.start.x + dx / k, y: d.start.y + dy / k };
      this._lay.pos[d.node] = p;
      d.el.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
      d.el.classList.add("dragging");
      this._redrawEdges(d.node);
    } else {
      this._svg.classList.add("panning");
      this._auto = false;
      this._view = { k: d.view.k, x: d.view.x + dx, y: d.view.y + dy };
      this._applyView();
    }
  }

  _onUp(ev) {
    if (this._pts) this._pts.delete(ev.pointerId);
    if (this._pinch) {
      if (!this._pts || this._pts.size < 2) {
        this._pinch = null;
        this._busy = false;
        if (this._pending) {
          this._pending = false;
          this._render();
        }
      }
      return;
    }
    const d = this._drag;
    if (!d || d.id !== ev.pointerId) return;
    this._drag = null;
    this._busy = false;
    if (this._svg) this._svg.classList.remove("panning");
    if (d.moved && d.node) {
      const pins = this._pins();
      pins[d.node] = { x: Math.round(this._lay.pos[d.node].x), y: Math.round(this._lay.pos[d.node].y) };
      this._savePins(pins);
      this._render();
      return;
    }
    if (!d.moved) {
      // a tap: with pointer capture the click event no longer reaches the node, so select here
      const pick = (type, key) => {
        const id = this._graph.byKey.get(key);
        this._sel = this._sel && this._sel.id === id ? null : { type, id };
      };
      if (d.key) pick("node", d.key);
      else if (d.edge) pick("edge", d.edge);
      else this._sel = null;
      this._pending = false;
      this._render();
      return;
    }
    if (this._pending) {
      this._pending = false;
      this._render();
    }
  }

  _redrawEdges(nodeId) {
    const host = this.shadowRoot.getElementById("edges");
    if (!host) return;
    const P = this._lay.pos;
    for (const e of this._graph.edges.values()) {
      if (e.a !== nodeId && e.b !== nodeId) continue;
      const el = [...host.querySelectorAll(".edge")].find((x) => x.dataset.edge === e.key);
      if (!el) continue;
      const tmp = document.createElementNS("http://www.w3.org/2000/svg", "g");
      tmp.innerHTML = this._edgeSvg(e, P, this._lay.vertical);
      el.replaceWith(tmp.firstElementChild);
    }
    for (const el of host.querySelectorAll(".vpn")) el.remove();
    const tmp = document.createElementNS("http://www.w3.org/2000/svg", "g");
    tmp.innerHTML = this._vpnSvg(this._lay);
    host.prepend(...tmp.children);
  }

  _onClick(ev) {
    const path = ev.composedPath();
    const act = path.find((el) => el.dataset && (el.dataset.act || el.dataset.pickEdge || el.dataset.more || el.dataset.addNeighbor || el.dataset.ignoreNeighbor || el.dataset.removeManualLink));
    if (act && act.dataset.addNeighbor) {
      const host = promptedNeighborHost(act)?.trim();
      if (!host) return;
      this._hass.callService("backplane", "add_neighbor", { host, name: act.dataset.neighborName || "" }).catch((err) => {
        console.warn("Backplane could not start neighbor setup", err);
      });
      return;
    }
    if (act && act.dataset.ignoreNeighbor) {
      const host = act.dataset.ignoreNeighbor;
      const name = act.dataset.ignoreName || "";
      this._ignoredNeighbors.add(host);
      const identity = name.toLowerCase().split(".")[0];
      if (identity) this._ignoredNeighborNames.add(identity);
      this._render();
      this._hass.callService("backplane", "ignore_neighbor", { host, name }).catch((err) => {
        this._ignoredNeighbors.delete(host);
        if (identity) this._ignoredNeighborNames.delete(identity);
        this._render();
        console.warn("Backplane could not ignore neighbor", err);
      });
      return;
    }
    if (act && act.dataset.removeManualLink) {
      this._hass.callWS({
        type: "call_service", domain: "backplane", service: "remove_manual_link",
        service_data: { id: act.dataset.removeManualLink }, return_response: true,
      }).then((result) => {
        const response = result && (result.response || result);
        this._manualLinks = (response && response.links) || this._manualLinks.filter((link) => link.id !== act.dataset.removeManualLink);
        this._graph = buildMapGraph(this._hass, this._config, this._manualLinks);
        this._sel = null;
        this._render();
      }).catch((err) => console.warn("Backplane could not remove manual link", err));
      return;
    }
    if (act && act.dataset.more) {
      const event = new Event("hass-more-info", { bubbles: true, composed: true });
      event.detail = { entityId: act.dataset.more };
      this.dispatchEvent(event);
      return;
    }
    if (act && act.dataset.pickEdge) {
      this._sel = { type: "edge", id: this._graph.byKey.get(act.dataset.pickEdge) };
      this._render();
      return;
    }
    if (act) {
      const a = act.dataset.act;
      if (a === "fit") {
        this._auto = true;
        this._fit();
      }
      else if (a === "vertical" || a === "horizontal") {
        this._orient = a;
        this._view = null;
        this._render();
      } else if (a === "reset") {
        this._savePins({});
        this._view = null;
        this._render();
      } else if (a === "names") {
        this._anon = !this._hidden;
        this._alias = null;
        this._render();
      } else if (a === "clear") {
        this._sel = null;
        this._render();
      } else if (a === "scan-lldp") {
        this._hass.callService("backplane", "scan_lldp").catch((err) => {
          console.warn("Backplane LLDP scan failed", err);
        });
      } else if (a === "link-devices") {
        this._sel = { type: "manual-form" };
        this._render();
      } else if (a === "toggle-diagram") {
        this._toggleDiagram();
      } else if (a === "save-manual-link") {
        const value = (name) => this.shadowRoot.querySelector(`[data-manual="${name}"]`)?.value || "";
        const entityA = value("entity-a");
        const entityB = value("entity-b");
        if (!entityA || !entityB || entityA === entityB) {
          window.alert("Choose two different devices.");
          return;
        }
        const data = {
          id: (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : `manual-${Date.now()}`,
          entity_a: entityA,
          entity_b: entityB,
          port_a: value("port-a"),
          port_b: value("port-b"),
        };
        this._hass.callWS({ type: "call_service", domain: "backplane", service: "add_manual_link", service_data: data, return_response: true })
          .then((result) => {
            const response = result && (result.response || result);
            this._manualLinks = (response && response.links) || [...this._manualLinks, data];
            this._graph = buildMapGraph(this._hass, this._config, this._manualLinks);
            this._sel = null;
            this._render();
          })
          .catch((err) => { console.warn("Backplane could not save manual link", err); window.alert("Could not save the manual link. Check Home Assistant notifications/logs."); });
      } else if (a === "png" || a === "svg") this._export(a);
      return;
    }
  }

  // ------------------------------------------------------------ export

  _exportSvg() {
    const src = this._svg;
    const clone = src.cloneNode(true);
    const props = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-opacity", "fill-opacity", "opacity", "font-size", "font-weight", "font-family", "letter-spacing", "filter"];
    const a = src.querySelectorAll("*");
    const b = clone.querySelectorAll("*");
    a.forEach((el, i) => {
      const cs = getComputedStyle(el);
      const out = b[i];
      out.removeAttribute("style");
      for (const p of props) {
        const v = cs.getPropertyValue(p);
        if (v && v !== "none" || p === "fill" || p === "stroke") out.setAttribute(p, v);
      }
      out.removeAttribute("class");
    });
    clone.querySelectorAll("animateMotion").forEach((el) => el.parentNode.remove());
    clone.querySelectorAll(".hit, [stroke-width='16']").forEach((el) => {
      if (el.getAttribute("stroke") === "rgba(0, 0, 0, 0)") el.remove();
    });
    const vp = clone.querySelector("#vp");
    vp.removeAttribute("transform");
    const box = this._bbox();
    const card = this.shadowRoot.querySelector("ha-card");
    let bg = card ? getComputedStyle(card).backgroundColor : "";
    if (!bg || /rgba\([^)]*,\s*0(\.\d+)?\)$/.test(bg) || bg === "transparent") bg = "#111111";
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", box.x);
    rect.setAttribute("y", box.y);
    rect.setAttribute("width", box.w);
    rect.setAttribute("height", box.h);
    rect.setAttribute("fill", bg);
    clone.insertBefore(rect, clone.firstChild);
    clone.setAttribute("viewBox", `${box.x} ${box.y} ${box.w} ${box.h}`);
    clone.setAttribute("width", Math.round(box.w));
    clone.setAttribute("height", Math.round(box.h));
    clone.setAttribute("font-family", getComputedStyle(this._svg).fontFamily || "sans-serif");
    return { text: new XMLSerializer().serializeToString(clone), box };
  }

  _export(kind) {
    if (!this._svg) return;
    const { text, box } = this._exportSvg();
    const name = `network-map${this._hidden ? "-anonymous" : ""}`;
    const save = (blob, ext) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${name}.${ext}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    const blob = new Blob([text], { type: "image/svg+xml" });
    if (kind === "svg") {
      save(blob, "svg");
      return;
    }
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(box.w * scale);
      canvas.height = Math.round(box.h * scale);
      const ctx = canvas.getContext("2d");
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, box.w, box.h);
      URL.revokeObjectURL(url);
      canvas.toBlob((png) => png && save(png, "png"), "image/png");
    };
    img.src = url;
  }
}

if (!customElements.get("backplane-map")) {
  customElements.define("backplane-map", BackplaneMap);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "backplane-map",
    name: "Backplane network map",
    description: "Live network diagram of all Backplane devices: LLDP links, load per link, trunks, endpoints and sites.",
    preview: false,
    documentationURL: "https://github.com/mb26-dev/ha-backplane",
  });
}
