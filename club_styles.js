import { esc } from "./data.js";

// =========================================================================
// 1. TIER VISUAL THEMES (Slate -> Holographic GOAT + Future EVO Lab)
// =========================================================================
export function getCardTheme(ovr, isEvo = false) {
  if (isEvo) {
    return {
      key: "evo", label: "EVO LAB",
      bg1: "#041C16", bg2: "#0B3D30", bg3: "#03120E",
      border1: "#34D399", border2: "#059669",
      accent: "#6EE7B7", text: "#ECFDF5", glow: "#10B981",
      pillBg: "#041612", holo: false, crown: false
    };
  }
  if (ovr >= 98) {
    return {
      key: "goat", label: "GOAT PEAK",
      bg1: "#141006", bg2: "#291E08", bg3: "#09080D",
      border1: "#FEF08A", border2: "#D97706",
      accent: "#FDE047", text: "#FFFBEB", glow: "#F59E0B",
      pillBg: "#0A0805", holo: true, crown: true
    };
  }
  if (ovr >= 96) {
    return {
      key: "legend", label: "LEGEND",
      bg1: "#24060C", bg2: "#450B16", bg3: "#120307",
      border1: "#FDA4AF", border2: "#E11D48",
      accent: "#FBBF24", text: "#FFF1F2", glow: "#F43F5E",
      pillBg: "#140407", holo: false, crown: true
    };
  }
  if (ovr >= 91) {
    return {
      key: "icon", label: "ICON",
      bg1: "#12100B", bg2: "#29220F", bg3: "#0A0908",
      border1: "#FDE68A", border2: "#CA8A04",
      accent: "#FACC15", text: "#FEFCE8", glow: "#EAB308",
      pillBg: "#0B0A07", holo: false, crown: true
    };
  }
  if (ovr >= 88) {
    return {
      key: "elite", label: "ELITE",
      bg1: "#071A14", bg2: "#10352A", bg3: "#04100C",
      border1: "#6EE7B7", border2: "#059669",
      accent: "#34D399", text: "#ECFDF5", glow: "#10B981",
      pillBg: "#04120E", holo: false, crown: false
    };
  }
  if (ovr >= 82) {
    return {
      key: "epic", label: "EPIC",
      bg1: "#160B29", bg2: "#2C1552", bg3: "#0B0516",
      border1: "#D8B4FE", border2: "#9333EA",
      accent: "#C084FC", text: "#FAF5FF", glow: "#A855F7",
      pillBg: "#0E061A", holo: false, crown: false
    };
  }
  if (ovr >= 75) {
    return {
      key: "rare", label: "RARE",
      bg1: "#0B192E", bg2: "#153259", bg3: "#060F1C",
      border1: "#7DD3FC", border2: "#0284C7",
      accent: "#38BDF8", text: "#F0F9FF", glow: "#0EA5E9",
      pillBg: "#06101F", holo: false, crown: false
    };
  }
  return {
    key: "common", label: "COMMON",
    bg1: "#171A21", bg2: "#262B36", bg3: "#0F1117",
    border1: "#CBD5E1", border2: "#64748B",
    accent: "#94A3B8", text: "#F1F5F9", glow: "#64748B",
    pillBg: "#0C0E13", holo: false, crown: false
  };
}

// =========================================================================
// 2. DETERMINISTIC 3-TIER CRICKET PLAYSTYLES (Silver / Gold / Purple+)
// =========================================================================
export const PLAYSTYLE_META = {
  pp:   { id: "pp",   name: "Powerplay Crusher", short: "PP CRUSHER",   emoji: "⚡", desc: "Boosts boundary power in early overs" },
  fin:  { id: "fin",  name: "Ice Finisher",      short: "ICE FINISHER", emoji: "🧊", desc: "Clutch six-hitting in death overs & chases" },
  wall: { id: "wall", name: "The Wall",          short: "THE WALL",     emoji: "🧱", desc: "Cuts wicket risk after quick collapses" },
  york: { id: "york", name: "Yorker King",       short: "YORKER KING",  emoji: "🎯", desc: "Crushes death-over scoring & boosts bowled/LBW" },
  spin: { id: "spin", name: "Mystery Web",       short: "MYSTERY WEB",  emoji: "🌪️", desc: "Chokes middle overs with dot balls & edges" },
  big:  { id: "big",  name: "Big-Match Gene",    short: "BIG-MATCH",    emoji: "🔥", desc: "Extra aura in high-pressure 10/20-over matches" }
};

export const PS_TIERS = {
  1: { name: "Silver",  suffix: "",  emoji: "⚪", color: "#E2E8F0", bg: "#1E293B", border: "#94A3B8" },
  2: { name: "Gold",    suffix: "",  emoji: "🟡", color: "#FDE047", bg: "#2E2206", border: "#EAB308" },
  3: { name: "Purple+", suffix: "+", emoji: "🟣", color: "#E9D5FF", bg: "#2A0F4A", border: "#C084FC" }
};

const SPIN_HINTS = /warne|murali|rashid|narine|kumble|ashwin|kuldeep|chahal|zampa|jadeja|shakib|vettori|swann|bishnoi|hasaranga|tahir|saqlain|mushtaq|harbhajan|bedi|laker|underwood|qadir|ajmal|herath|lyon|maharaj|santner|axar|varun|chakravarthy|theekshana|noor|shamsi|adil|moeen|afridi|brad hogg|macgill/i;
const FIN_HINTS  = /dhoni|de villiers|bevan|russell|pollard|pandya|david miller|buttler|maxwell|klaasen|stokes|rinku|symonds|klusener|hussey|pooran|hetmyer|stoinis|livingstone|david|tewatia|jadeja|bravo|flintoff|kapil|razzaq|raina|yuvraj/i;
const WALL_HINTS = /dravid|tendulkar|kallis|steve smith|williamson|joe root|sangakkara|alastair cook|pujara|chanderpaul|amla|gavaskar|border|waugh|ponting|lara|richards|sobers|bradman|hobbs|hutton|barrington|boycott|miandad|inzamam|younis|jayawardene|clarke|trott|babar|kohli/i;
const YORK_HINTS = /bumrah|malinga|steyn|wasim|akram|waqar|mcgrath|starc|archer|bravo|shami|pathirana|arshdeep|boult|rabada|cummins|ambrose|marshall|garner|holding|brett lee|akhtar|donald|pollock|hadlee|lillee|thomson|walsh|bond|anderson|broad|hazlewood|wood|nortje|shaheen|naseem|haris rauf|siraj|bhuvneshwar/i;
const PP_HINTS   = /gayle|rohit|sehwag|gilchrist|jayasuriya|warner|head|jaiswal|abhishek|salt|bairstow|roy|finch|de kock|mccullum|hayden|tendulkar|kohli|buttler|sky|suryakumar|gill|kl rahul|dhawan|watson|guptill|fakhar|rizwan|greenidge|trumper/i;

function nameHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getCardPlayStyles(card) {
  if (!card || (card.ovr || 0) < 82) return [];
  const ovr = card.ovr || 82;
  const role = card.role || "BAT";
  const bat = card.bat || 50;
  const bwl = card.bwl || 50;
  const clt = card.clutch || 50;
  const nm = String(card.name || "");
  const ed = String(card.edition || "");
  const h = nameHash(nm.toLowerCase());

  const picks = [];
  const add = (id) => { if (!picks.includes(id)) picks.push(id); };

  // Primary PlayStyle by role + signature archetype
  if (role === "BWL") {
    if (SPIN_HINTS.test(nm)) add("spin");
    else if (YORK_HINTS.test(nm)) add("york");
    else add(h % 3 === 0 ? "spin" : "york");
  } else if (role === "AR") {
    if (SPIN_HINTS.test(nm)) add("spin");
    else if (FIN_HINTS.test(nm)) add("fin");
    else if (YORK_HINTS.test(nm)) add("york");
    else if (bwl > bat + 4) add(h % 2 === 0 ? "york" : "spin");
    else add(clt >= 86 ? "fin" : "pp");
  } else {
    // BAT or WK
    if (FIN_HINTS.test(nm)) add("fin");
    else if (PP_HINTS.test(nm)) add("pp");
    else if (WALL_HINTS.test(nm)) add("wall");
    else if (clt >= bat + 2) add("fin");
    else add(h % 2 === 0 ? "pp" : "wall");
  }

  // Secondary PlayStyle for 90+ cards
  if (ovr >= 90) {
    if (ovr >= 96 || clt >= 93 || /peak|final|hero|wc|captain|goat|icon/i.test(ed)) {
      add("big");
    }
    if (picks.length < 2) {
      if (role === "BWL") add(picks[0] === "york" ? "big" : "york");
      else if (role === "AR") add(picks[0] === "fin" ? (SPIN_HINTS.test(nm) ? "spin" : "york") : "fin");
      else add(picks[0] === "wall" ? "big" : (picks[0] === "fin" ? "pp" : "wall"));
    }
  }

  const primaryTier = ovr >= 96 ? 3 : ovr >= 90 ? 2 : 1;
  const secondaryTier = ovr >= 96 ? 2 : 1;

  return picks.slice(0, ovr >= 90 ? 2 : 1).map((id, i) => {
    const tier = i === 0 ? primaryTier : secondaryTier;
    const meta = PLAYSTYLE_META[id];
    const tm = PS_TIERS[tier];
    return {
      id,
      tier,
      name: meta.name,
      short: meta.short,
      emoji: meta.emoji,
      desc: meta.desc,
      tierName: tm.name,
      tierEmoji: tm.emoji,
      suffix: tm.suffix,
      color: tm.color,
      bg: tm.bg,
      border: tm.border
    };
  });
}

export function formatPlayStylesHtml(card) {
  const list = getCardPlayStyles(card);
  if (!list.length) return "";
  return list
    .map((p) => `${p.tierEmoji} ${p.emoji} <b>${esc(p.name)}${p.suffix}</b>`)
    .join("  ·  ");
}

// =========================================================================
// 3. SQUAD CHEMISTRY & CAPTAINCY CALCULATOR
// =========================================================================
export function calcSquadChem(xiRows, captainUid = 0) {
  const rows = (xiRows || []).filter((r) => r && r.card);
  if (!rows.length) {
    return {
      teamOvr: 0, batAvg: 0, bwlAvg: 0, cltAvg: 0,
      chem: 0, chemLabel: "RAW", hasWk: false,
      batCount: 0, bwlCount: 0, nationLinks: 0,
      captainUid: 0, captainName: "None"
    };
  }

  const n = rows.length;
  const teamOvr = Math.round(rows.reduce((s, r) => s + (r.card.ovr || 0), 0) / n);
  const batAvg  = Math.round(rows.reduce((s, r) => s + (r.card.bat || 0), 0) / n);
  const bwlAvg  = Math.round(rows.reduce((s, r) => s + (r.card.bwl || 0), 0) / n);
  const cltAvg  = Math.round(rows.reduce((s, r) => s + (r.card.clutch || 0), 0) / n);

  const hasWk = rows.some((r) => r.card.role === "WK");
  const batCount = rows.filter((r) => ["BAT", "WK", "AR"].includes(r.card.role)).length;
  const bwlCount = rows.filter((r) => ["BWL", "AR"].includes(r.card.role)).length;

  const natMap = {};
  for (const r of rows) {
    const nat = String(r.card.nat || "INT").toUpperCase();
    natMap[nat] = (natMap[nat] || 0) + 1;
  }
  let nationLinks = 0;
  for (const cnt of Object.values(natMap)) {
    if (cnt >= 2) nationLinks += Math.min(4, cnt - 1);
  }

  let capRow = captainUid ? rows.find((r) => Number(r.uid) === Number(captainUid)) : null;
  const explicitCap = Boolean(capRow);
  if (!capRow) {
    capRow = [...rows].sort((a, b) => (b.card.clutch - a.card.clutch) || (b.card.ovr - a.card.ovr))[0];
  }

  let chem = Math.round((n / 11) * 40);
  if (hasWk) chem += 15;
  chem += Math.min(15, Math.round((Math.min(batCount, 5) / 5) * 15));
  chem += Math.min(15, Math.round((Math.min(bwlCount, 5) / 5) * 15));
  chem += Math.min(10, nationLinks * 2);
  if (explicitCap) chem += 5;
  else if (capRow) chem += 3;
  chem = Math.min(100, chem);

  const chemLabel = chem >= 92 ? "MAX LINK" : chem >= 78 ? "STRONG" : chem >= 60 ? "BALANCED" : "RAW";

  return {
    teamOvr, batAvg, bwlAvg, cltAvg,
    chem, chemLabel, hasWk, batCount, bwlCount, nationLinks,
    captainUid: capRow ? Number(capRow.uid) : 0,
    captainName: capRow ? capRow.card.name : "None"
  };
}

// =========================================================================
// 4. VECTOR ICONS FOR SVG (Zero Emoji Tofu Boxes in Resvg)
// =========================================================================
function psVectorIcon(id, x, y, size, color) {
  const s = size / 24;
  let d = "";
  if (id === "pp")   d = "M13 2L4 14h7l-1 8 9-12h-7l1-8z"; // Lightning bolt
  else if (id === "fin")  d = "M12 2l7 10-7 10-7-10 7-10z"; // Ice diamond
  else if (id === "wall") d = "M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4z"; // Shield
  else if (id === "york") d = "M12 3a9 9 0 100 18 9 9 0 000-18zm0 4a5 5 0 110 10 5 5 0 010-10zm0 3a2 2 0 100 4 2 2 0 000-4z"; // Target
  else if (id === "spin") d = "M12 2a10 10 0 018.7 5l-2.6 1.5A7 7 0 005 12h3l-4.5 5L-1 12h3A10 10 0 0112 2zm0 20a10 10 0 01-8.7-5l2.6-1.5A7 7 0 0019 12h-3l4.5-5L25 12h-3a10 10 0 01-10 10z"; // Spin swirl
  else                    d = "M12 2c2 4 6 6 6 11a6 6 0 11-12 0c0-3 1.5-5.5 3-7 0 2 1 3 2 3 0-3 1-5 1-7z"; // Flame
  return `<g transform="translate(${x},${y}) scale(${s.toFixed(3)})"><path d="${d}" fill="${color}"/></g>`;
}

function crownSvg(x, y, w, color) {
  const s = w / 28;
  return `<g transform="translate(${x},${y}) scale(${s.toFixed(3)})">
    <path d="M2 18L5 6l7 6 2-8 2 8 7-6 3 12H2z" fill="${color}"/>
    <rect x="3" y="20" width="22" height="3" rx="1.5" fill="${color}"/>
  </g>`;
}

function initialsOf(name) {
  return String(name || "PP").trim().split(/\s+/).map((p) => p[0] || "").join("").slice(0, 2).toUpperCase();
}

function shortLastName(name) {
  const parts = String(name || "").trim().split(/\s+/);
  if (parts.length <= 1) return parts[0] || "";
  const last = parts[parts.length - 1];
  return last.length <= 11 ? `${parts[0][0]}. ${last}` : last.slice(0, 12);
}

// =========================================================================
// 5. SINGLE CARD OVERHAUL 2.0 SVG (560 x 760 Ultimate Team Shield)
// =========================================================================
export function renderCard2Svg(card, photoUri = null, opts = {}) {
  const isEvo = Boolean(opts.isEvo);
  const upg = Number(opts.upgrade || card.upgrade || 0);
  const t = getCardTheme(card.ovr, isEvo);
  const styles = getCardPlayStyles(card);
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // Shield path inside 560x760
  const shieldPath = "M 102 44 L 458 44 L 516 102 L 516 558 C 516 632 415 692 280 726 C 145 692 44 632 44 558 L 44 102 Z";
  const innerPath  = "M 109 54 L 451 54 L 505 108 L 505 552 C 505 620 408 678 280 712 C 152 678 55 620 55 552 L 55 108 Z";

  const nameUpper = String(card.name || "PLAYER").toUpperCase();
  const nameSize = nameUpper.length > 17 ? 24 : nameUpper.length > 13 ? 29 : 34;

  // Upgrade pips (up to 5 golden stars/diamonds)
  let pips = "";
  if (upg > 0) {
    const cnt = Math.min(5, upg);
    const startX = 114 - ((cnt - 1) * 16) / 2;
    for (let i = 0; i < cnt; i++) {
      const cx = startX + i * 16;
      pips += `<polygon points="${cx},202 ${cx + 5},208 ${cx},214 ${cx - 5},208" fill="#FDE047" stroke="#78350F" stroke-width="1"/>`;
    }
  }

  // Holographic prism streaks for 98-99 GOATs
  const holoLayer = t.holo ? `
    <g opacity="0.22">
      <polygon points="44,180 260,44 330,44 44,250" fill="url(#holoGrad)"/>
      <polygon points="180,720 516,360 516,440 260,720" fill="url(#holoGrad)"/>
      <line x1="80" y1="60" x2="480" y2="520" stroke="#FEF08A" stroke-width="1.5" opacity="0.45"/>
    </g>` : "";

  // Portrait or crisp Monogram fallback
  const portraitBlock = photoUri
    ? `<image href="${photoUri}" x="96" y="66" width="404" height="410" preserveAspectRatio="xMidYMin slice"/>`
    : `<g>
        <circle cx="295" cy="245" r="102" fill="${t.bg2}" stroke="${t.border1}" stroke-width="3" opacity="0.85"/>
        <text x="295" y="275" text-anchor="middle" font-family="${FONT}" font-size="84" font-weight="900" fill="${t.accent}" opacity="0.9">${esc(initialsOf(card.name))}</text>
      </g>`;

  // Stat bars
  const statTile = (label, val, x) => {
    const pct = Math.max(12, Math.min(100, Number(val || 0)));
    const barW = Math.round((pct / 100) * 102);
    const barCol = val >= 90 ? "#FDE047" : val >= 80 ? "#34D399" : val >= 70 ? "#38BDF8" : "#94A3B8";
    return `
      <rect x="${x}" y="514" width="126" height="84" rx="12" fill="#06080E" fill-opacity="0.84" stroke="${t.border2}" stroke-opacity="0.55" stroke-width="1.2"/>
      <text x="${x + 63}" y="536" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="800" letter-spacing="2" fill="#94A3B8">${label}</text>
      <text x="${x + 63}" y="574" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="${t.text}">${val}</text>
      <rect x="${x + 12}" y="584" width="102" height="5" rx="2.5" fill="#1E293B"/>
      <rect x="${x + 12}" y="584" width="${barW}" height="5" rx="2.5" fill="${barCol}"/>
    `;
  };

  // PlayStyles strip at bottom of shield
  let psStrip = "";
  if (styles.length === 1) {
    const p = styles[0];
    psStrip = `
      <rect x="135" y="612" width="290" height="44" rx="22" fill="${p.bg}" stroke="${p.border}" stroke-width="1.8"/>
      ${psVectorIcon(p.id, 152, 623, 22, p.color)}
      <text x="184" y="639" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="1" fill="${p.color}">${esc(p.short)}${p.suffix}</text>
      <text x="408" y="638" text-anchor="end" font-family="${FONT}" font-size="11" font-weight="800" fill="${p.border}">${esc(p.tierName.toUpperCase())}</text>
    `;
  } else if (styles.length >= 2) {
    const pill = (p, x) => `
      <rect x="${x}" y="612" width="194" height="44" rx="22" fill="${p.bg}" stroke="${p.border}" stroke-width="1.8"/>
      ${psVectorIcon(p.id, x + 12, 623, 21, p.color)}
      <text x="${x + 40}" y="639" font-family="${FONT}" font-size="12.5" font-weight="900" letter-spacing="0.6" fill="${p.color}">${esc(p.short)}${p.suffix}</text>
    `;
    psStrip = pill(styles[0], 80) + pill(styles[1], 286);
  } else {
    psStrip = `
      <rect x="175" y="618" width="210" height="32" rx="16" fill="#06080E" fill-opacity="0.72" stroke="${t.border2}" stroke-opacity="0.5"/>
      <text x="280" y="639" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="800" letter-spacing="2" fill="${t.accent}">${esc(t.label)} CARD</text>
    `;
  }

  const edText = String(card.edition || "").trim().toUpperCase().slice(0, 14);
  const edBadge = edText ? `
    <rect x="352" y="102" width="136" height="24" rx="12" fill="#06080E" fill-opacity="0.86" stroke="${t.accent}" stroke-opacity="0.7" stroke-width="1"/>
    <text x="420" y="118" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" letter-spacing="1.2" fill="${t.accent}">${esc(edText)}</text>
  ` : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="760" viewBox="0 0 560 760">
  <defs>
    <radialGradient id="stageBg" cx="50%" cy="38%" r="70%">
      <stop offset="0%" stop-color="${t.bg2}"/>
      <stop offset="60%" stop-color="#070A12"/>
      <stop offset="100%" stop-color="#030509"/>
    </radialGradient>
    <linearGradient id="shieldBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${t.bg1}"/>
      <stop offset="48%" stop-color="${t.bg2}"/>
      <stop offset="100%" stop-color="${t.bg3}"/>
    </linearGradient>
    <linearGradient id="borderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${t.border1}"/>
      <stop offset="50%" stop-color="${t.border2}"/>
      <stop offset="100%" stop-color="${t.border1}"/>
    </linearGradient>
    <linearGradient id="fadeBottom" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.bg3}" stop-opacity="0"/>
      <stop offset="55%" stop-color="${t.bg3}" stop-opacity="0.86"/>
      <stop offset="100%" stop-color="${t.bg3}" stop-opacity="0.98"/>
    </linearGradient>
    <linearGradient id="holoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FEF08A"/>
      <stop offset="35%" stop-color="#38BDF8"/>
      <stop offset="70%" stop-color="#F472B6"/>
      <stop offset="100%" stop-color="#FDE047"/>
    </linearGradient>
    <clipPath id="shieldClip"><path d="${innerPath}"/></clipPath>
  </defs>

  <!-- Atmospheric Stage -->
  <rect width="560" height="760" fill="url(#stageBg)"/>
  <circle cx="280" cy="310" r="250" fill="${t.glow}" opacity="0.14"/>

  <!-- Outer Shield Glow & Metallic Rim -->
  <path d="${shieldPath}" fill="url(#shieldBg)" stroke="url(#borderGrad)" stroke-width="6"/>
  <path d="${innerPath}" fill="none" stroke="${t.border1}" stroke-opacity="0.35" stroke-width="1.5"/>

  <!-- Clipped Interior -->
  <g clip-path="url(#shieldClip)">
    ${portraitBlock}
    ${holoLayer}
    <rect x="40" y="310" width="480" height="420" fill="url(#fadeBottom)"/>
  </g>

  <!-- Top Center Crown for Icon / Legend / GOAT -->
  ${t.crown ? crownSvg(262, 62, 36, t.accent) : ""}

  <!-- Dark Frosted OVR Pill (100% Contrast Over Bright Photos) -->
  <rect x="66" y="72" width="96" height="${upg > 0 ? 152 : 132}" rx="18" fill="${t.pillBg}" fill-opacity="0.90" stroke="${t.border1}" stroke-opacity="0.75" stroke-width="1.6"/>
  <text x="114" y="132" text-anchor="middle" font-family="${FONT}" font-size="56" font-weight="900" fill="${t.accent}">${card.ovr}</text>
  <line x1="84" y1="144" x2="144" y2="144" stroke="${t.border2}" stroke-opacity="0.6" stroke-width="1.5"/>
    <text x="114" y="169" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="1.5" fill="${t.text}">${esc(card.role)}</text>
  <text x="114" y="191" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="1.5" fill="#CBD5E1">${esc(String(card.nat || "INT").toUpperCase())}</text>
  ${pips}

  <!-- Top-Right Tier & Edition Badges -->
  <rect x="364" y="72" width="124" height="24" rx="12" fill="${t.pillBg}" fill-opacity="0.90" stroke="${t.border1}" stroke-opacity="0.8" stroke-width="1.2"/>
  <text x="426" y="88" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" letter-spacing="1.8" fill="${t.border1}">${esc(t.label)}</text>
  ${edBadge}

  <!-- Nameplate Banner -->
  <line x1="88" y1="452" x2="472" y2="452" stroke="url(#borderGrad)" stroke-width="2" opacity="0.85"/>
  <text x="280" y="492" text-anchor="middle" font-family="${FONT}" font-size="${nameSize}" font-weight="900" letter-spacing="1.5" fill="#FFFFFF">${esc(nameUpper)}</text>
  <line x1="160" y1="504" x2="400" y2="504" stroke="${t.border2}" stroke-opacity="0.55" stroke-width="1.2"/>

  <!-- 3 Stat Tiles -->
  ${statTile("BAT", card.bat, 74)}
  ${statTile("BWL", card.bwl, 217)}
  ${statTile("CLT", card.clutch, 360)}

  <!-- PlayStyles Bar -->
  ${psStrip}

  <!-- Footer Watermark -->
  <text x="280" y="692" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" letter-spacing="3" fill="${t.accent}" opacity="0.72">PRIME PITCH · 2.0</text>
</svg>`;
}

// =========================================================================
// 6. PITCH-VIEW /xi FORMATION BOARD 2.0 SVG (1120 x 1300 Stadium Turf)
// =========================================================================
export function renderXiPitch2Svg(clubName, xiRows, photosMap = {}, opts = {}) {
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const sorted = [...(xiRows || [])].sort((a, b) => (a.xi_slot || 99) - (b.xi_slot || 99)).slice(0, 11);
  const stats = calcSquadChem(sorted, opts.captainUid || 0);

  // 3-4-4 Batting Order Formation (Slots 1-3, 4-7, 8-11)
  const cardW = 244, cardH = 326;
  const coords = [];
  for (let i = 0; i < 3; i++) coords.push({ x: 158 + i * (cardW + 36), y: 156 });
  for (let i = 0; i < 4; i++) coords.push({ x: 34 + i * (cardW + 25), y: 510 });
  for (let i = 0; i < 4; i++) coords.push({ x: 34 + i * (cardW + 25), y: 864 });

  let defsExtra = "";
  let cardsSvg = "";
  let totalPlayStyles = 0;

  for (let i = 0; i < 11; i++) {
    const pos = coords[i];
    const row = sorted[i];
    if (!row || !row.card) {
      cardsSvg += `
        <g transform="translate(${pos.x},${pos.y})">
          <rect width="${cardW}" height="${cardH}" rx="20" fill="#06140E" fill-opacity="0.75" stroke="#1E4D37" stroke-dasharray="6,6" stroke-width="2"/>
          <text x="${cardW / 2}" y="${cardH / 2}" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="800" fill="#475569">EMPTY SLOT #${i + 1}</text>
        </g>`;
      continue;
    }

    const c = row.card;
    const isEvo = Boolean(row.is_evo);
    const isCap = Number(row.uid) === Number(stats.captainUid);
    const upg = Number(row.upgrade || 0);
    const t = getCardTheme(c.ovr, isEvo);
    const pss = getCardPlayStyles(c);
    totalPlayStyles += pss.length;

    const gid = `xg${i}`;
    const cid = `xc${i}`;
    const sp = `M 28 2 L ${cardW - 28} 2 L ${cardW - 2} 28 L ${cardW - 2} ${cardH - 50} C ${cardW - 2} ${cardH - 18} ${cardW - 56} ${cardH - 8} ${cardW / 2} ${cardH - 2} C 56 ${cardH - 8} 2 ${cardH - 18} 2 ${cardH - 50} L 2 28 Z`;

    defsExtra += `
      <linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${t.bg1}"/>
        <stop offset="55%" stop-color="${t.bg2}"/>
        <stop offset="100%" stop-color="${t.bg3}"/>
      </linearGradient>
      <clipPath id="${cid}"><path d="${sp}"/></clipPath>`;

    const uri = photosMap[c.id] || photosMap[row.card_id] || null;
    const imgEl = uri
      ? `<image href="${uri}" x="24" y="14" width="${cardW - 36}" height="218" preserveAspectRatio="xMidYMin slice"/>`
      : `<circle cx="${cardW / 2 + 8}" cy="116" r="56" fill="${t.bg2}" stroke="${t.border1}" stroke-width="2" opacity="0.8"/>
         <text x="${cardW / 2 + 8}" y="132" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`;

    let psDots = "";
    pss.forEach((p, idx) => {
      const py = 54 + idx * 32;
      psDots += `
        <circle cx="${cardW - 26}" cy="${py}" r="13" fill="${p.bg}" stroke="${p.border}" stroke-width="1.6"/>
        ${psVectorIcon(p.id, cardW - 33, py - 7, 14, p.color)}
      `;
    });

    const upgTag = upg > 0
      ? `<rect x="14" y="106" width="44" height="18" rx="9" fill="#422006" stroke="#FDE047" stroke-width="1"/>
         <text x="36" y="119" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" fill="#FDE047">+${upg}</text>`
      : "";

    const capBadge = isCap
      ? `<circle cx="${cardW / 2}" cy="24" r="16" fill="#FACC15" stroke="#422006" stroke-width="2.5"/>
         <text x="${cardW / 2}" y="30" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="900" fill="#1C1917">C</text>`
      : "";

    const dispName = shortLastName(c.name).toUpperCase();

    cardsSvg += `
      <g transform="translate(${pos.x},${pos.y})">
        <path d="${sp}" fill="url(#${gid})" stroke="${isCap ? "#FDE047" : t.border1}" stroke-width="${isCap ? 3.5 : 2.6}"/>
        <g clip-path="url(#${cid})">
          ${imgEl}
          ${t.holo ? `<polygon points="0,70 115,0 150,0 0,105" fill="url(#xiHolo)" opacity="0.24"/>` : ""}
          <rect x="0" y="152" width="${cardW}" height="${cardH - 150}" fill="url(#xiFade)"/>
        </g>

        <rect x="12" y="12" width="58" height="86" rx="12" fill="${t.pillBg}" fill-opacity="0.92" stroke="${t.border1}" stroke-opacity="0.75" stroke-width="1.3"/>
        <text x="41" y="48" text-anchor="middle" font-family="${FONT}" font-size="31" font-weight="900" fill="${t.accent}">${c.ovr}</text>
        <line x1="22" y1="56" x2="60" y2="56" stroke="${t.border2}" stroke-opacity="0.6" stroke-width="1"/>
        <text x="41" y="74" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="${t.text}">${esc(c.role)}</text>
        <text x="41" y="90" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">${esc(String(c.nat || "INT").toUpperCase())}</text>
        ${upgTag}

        <rect x="${cardW - 48}" y="12" width="36" height="24" rx="10" fill="#06080E" fill-opacity="0.90" stroke="${t.border2}" stroke-width="1.1"/>
        <text x="${cardW - 30}" y="28" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#E2E8F0">#${row.xi_slot || (i + 1)}</text>
        ${psDots}
        ${capBadge}

        <line x1="22" y1="230" x2="${cardW - 22}" y2="230" stroke="${t.border1}" stroke-opacity="0.5" stroke-width="1.2"/>
        <text x="${cardW / 2}" y="256" text-anchor="middle" font-family="${FONT}" font-size="${dispName.length > 12 ? 16 : 19}" font-weight="900" letter-spacing="0.6" fill="#FFFFFF">${esc(dispName)}</text>

        <rect x="20" y="266" width="${cardW - 40}" height="32" rx="10" fill="#05080F" fill-opacity="0.86" stroke="${t.border2}" stroke-opacity="0.45"/>
        <text x="${cardW / 2}" y="287" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="800" fill="#CBD5E1">
          <tspan fill="#94A3B8">BAT </tspan><tspan fill="#FFFFFF">${c.bat}</tspan>
          <tspan fill="#475569"> · </tspan>
          <tspan fill="#94A3B8">BWL </tspan><tspan fill="#FFFFFF">${c.bwl}</tspan>
          <tspan fill="#475569"> · </tspan>
          <tspan fill="#94A3B8">CLT </tspan><tspan fill="${t.accent}">${c.clutch}</tspan>
        </text>
      </g>`;
  }

  const chemCol = stats.chem >= 90 ? "#34D399" : stats.chem >= 75 ? "#FACC15" : "#38BDF8";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="1300" viewBox="0 0 1120 1300">
  <defs>
    <radialGradient id="turfBg" cx="50%" cy="48%" r="72%">
      <stop offset="0%" stop-color="#113A27"/>
      <stop offset="58%" stop-color="#092116"/>
      <stop offset="100%" stop-color="#04100B"/>
    </radialGradient>
    <linearGradient id="xiFade" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#05080F" stop-opacity="0"/>
      <stop offset="48%" stop-color="#05080F" stop-opacity="0.82"/>
      <stop offset="100%" stop-color="#05080F" stop-opacity="0.97"/>
    </linearGradient>
    <linearGradient id="xiHolo" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FEF08A"/>
      <stop offset="50%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#F472B6"/>
    </linearGradient>
    ${defsExtra}
  </defs>

  <rect width="1120" height="1300" fill="url(#turfBg)"/>
  <g opacity="0.06" fill="#34D399">
    <rect x="0" y="140" width="1120" height="90"/>
    <rect x="0" y="320" width="1120" height="90"/>
    <rect x="0" y="500" width="1120" height="90"/>
    <rect x="0" y="680" width="1120" height="90"/>
    <rect x="0" y="860" width="1120" height="90"/>
    <rect x="0" y="1040" width="1120" height="90"/>
  </g>
  <ellipse cx="560" cy="685" rx="515" ry="525" fill="none" stroke="#34D399" stroke-opacity="0.22" stroke-width="3"/>
  <ellipse cx="560" cy="685" rx="285" ry="290" fill="none" stroke="#6EE7B7" stroke-opacity="0.16" stroke-dasharray="10,10" stroke-width="2"/>
  <rect x="518" y="560" width="84" height="250" rx="8" fill="#D6B98C" fill-opacity="0.10" stroke="#FDE68A" stroke-opacity="0.16" stroke-width="1.5"/>

  <rect x="34" y="22" width="1052" height="110" rx="22" fill="#060B12" fill-opacity="0.90" stroke="#FACC15" stroke-opacity="0.45" stroke-width="1.8"/>
  <text x="64" y="56" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="3" fill="#FACC15">PRIME PITCH 2.0 · PLAYING XI</text>
  <text x="64" y="102" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${esc(String(clubName || "MY CLUB").toUpperCase().slice(0, 20))}</text>

  <rect x="592" y="38" width="132" height="78" rx="16" fill="#0F172A" stroke="#FACC15" stroke-width="1.5"/>
  <text x="658" y="61" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="#94A3B8">TEAM OVR</text>
  <text x="658" y="101" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#FDE047">${stats.teamOvr}</text>

  <rect x="740" y="38" width="144" height="78" rx="16" fill="#0F172A" stroke="${chemCol}" stroke-width="1.5"/>
  <text x="812" y="61" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="#94A3B8">CHEMISTRY</text>
  <text x="812" y="96" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="${chemCol}">${stats.chem}<tspan font-size="14" fill="#94A3B8">/100</tspan></text>
  <text x="812" y="111" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" letter-spacing="1" fill="${chemCol}">${stats.chemLabel}</text>

  <rect x="900" y="38" width="164" height="78" rx="16" fill="#1C1917" stroke="#FDE047" stroke-opacity="0.7" stroke-width="1.5"/>
  <text x="982" y="61" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="#FDE047">CAPTAIN (+2 CLT)</text>
  <text x="982" y="96" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FFFFFF">${esc(shortLastName(stats.captainName).toUpperCase().slice(0, 12))}</text>

  ${cardsSvg}

  <rect x="34" y="1220" width="1052" height="56" rx="16" fill="#060B12" fill-opacity="0.88" stroke="#334155" stroke-width="1.2"/>
  <text x="64" y="1254" font-family="${FONT}" font-size="15" font-weight="800" fill="#CBD5E1">
    <tspan fill="#FACC15">SQUAD AVG:</tspan> BAT ${stats.batAvg} · BWL ${stats.bwlAvg} · CLT ${stats.cltAvg}
  </text>
  <text x="1056" y="1254" text-anchor="end" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">
    WK: <tspan fill="${stats.hasWk ? "#34D399" : "#F87171"}">${stats.hasWk ? "OK" : "NONE"}</tspan>  ·  BOWLERS: <tspan fill="#FFFFFF">${stats.bwlCount}</tspan>  ·  NATION LINKS: <tspan fill="#38BDF8">+${Math.min(10, stats.nationLinks * 2)}</tspan>  ·  PLAYSTYLES: <tspan fill="#C084FC">${totalPlayStyles}</tspan>
  </text>
</svg>`;
}
