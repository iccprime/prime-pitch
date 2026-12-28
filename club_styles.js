import { esc } from "./data.js";

// =========================================================================
// 1. TIER VISUAL THEMES (Slate -> Holographic GOAT + Future EVO Lab)
// =========================================================================
export function getCardTheme(ovr, isEvo = false, isTitanium = false) {
  if (isTitanium) {
    return {
      key: "titanium", label: "TITANIUM 0",
      bg1: "#08121E", bg2: "#162A42", bg3: "#050A12",
      border1: "#7DD3FC", border2: "#0284C7",
      accent: "#38BDF8", text: "#F0F9FF", glow: "#0EA5E9",
      pillBg: "#06101F", holo: true, crown: true
    };
  }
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
const WALL_HINTS = /dravid|tendulkar|kallis|steve smith|williamson|joe root|sangakkara|alastair cook|pujara|chanderpaul|amla|gavaskar|border|waugh|ponting|lara|richards|sobers|bradman|hobbs|hutton|barrington|boycott|miandad|inzamam|younis|jayawardene|clarke|trott|babar|kohli|chappell/i;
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
// 5. SINGLE CARD OVERHAUL 2.1 SVG (560 x 760 Full-Bleed Collector Card)
// =========================================================================
export function renderCard2Svg(card, photoUri = null, opts = {}) {
  const isEvo = Boolean(opts.isEvo);
  const upg = Number(opts.upgrade || card.upgrade || 0);
    const t = getCardTheme(card.ovr, isEvo, card.rarity === "T" || card.auctionOnly);
  const styles = getCardPlayStyles(card);
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // Sleek chamfered collector card frame (no clunky bottom point, zero clipping)
  const outerFrame = "M 64 32 L 496 32 L 528 64 L 528 696 L 496 728 L 64 728 L 32 696 L 32 64 Z";
  const innerFrame = "M 70 40 L 490 40 L 520 70 L 520 690 L 490 720 L 70 720 L 40 690 L 40 70 Z";

  const nameUpper = String(card.name || "PLAYER").toUpperCase();
  const nameSize = nameUpper.length > 18 ? 24 : nameUpper.length > 14 ? 29 : 35;

  // Upgrade stars
  let pips = "";
  if (upg > 0) {
    const cnt = Math.min(5, upg);
    for (let i = 0; i < cnt; i++) {
      const cx = 74 + i * 16;
      pips += `<polygon points="${cx},206 ${cx + 5},212 ${cx},218 ${cx - 5},212" fill="#FDE047"/>`;
    }
  }

  // Geometric foil pattern (gives depth behind both portraits and monograms)
  const foilMesh = `
    <g opacity="0.14" stroke="${t.border1}" stroke-width="1">
      <line x1="40" y1="140" x2="520" y2="40"/>
      <line x1="40" y1="260" x2="520" y2="160"/>
      <line x1="40" y1="380" x2="520" y2="280"/>
      <polygon points="280,95 430,245 280,395 130,245" fill="none" stroke-width="1.5"/>
    </g>`;

  const holoLayer = t.holo ? `
    <g opacity="0.26">
      <polygon points="40,180 280,40 360,40 40,260" fill="url(#holoGrad)"/>
      <polygon points="180,720 520,380 520,460 260,720" fill="url(#holoGrad)"/>
    </g>` : "";

  // Full-bleed edge-to-edge portrait OR layered geometric crest for no-photo cards
  const portraitBlock = photoUri
    ? `<image href="${photoUri}" x="40" y="40" width="480" height="475" preserveAspectRatio="xMidYMin slice"/>`
    : `<g>
        <circle cx="280" cy="255" r="138" fill="${t.glow}" opacity="0.14"/>
        <polygon points="280,126 392,255 280,384 168,255" fill="${t.bg1}" fill-opacity="0.72" stroke="${t.border1}" stroke-opacity="0.55" stroke-width="2"/>
        <polygon points="280,144 374,255 280,366 186,255" fill="none" stroke="${t.accent}" stroke-opacity="0.3" stroke-width="1.2"/>
        <text x="280" y="286" text-anchor="middle" font-family="${FONT}" font-size="94" font-weight="900" letter-spacing="4" fill="${t.accent}" opacity="0.92">${esc(initialsOf(card.name))}</text>
      </g>`;

  // Clean borderless stat column
  const statCol = (label, val, cx) => {
    const pct = Math.max(10, Math.min(100, Number(val || 0)));
    const barW = Math.round((pct / 100) * 108);
    const barCol = val >= 90 ? "#FDE047" : val >= 80 ? "#34D399" : val >= 70 ? "#38BDF8" : "#94A3B8";
    return `
      <text x="${cx}" y="544" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="800" letter-spacing="2.2" fill="#94A3B8">${label}</text>
      <text x="${cx}" y="586" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="#FFFFFF">${val}</text>
      <rect x="${cx - 54}" y="598" width="108" height="4" rx="2" fill="#1E293B"/>
      <rect x="${cx - 54}" y="598" width="${barW}" height="4" rx="2" fill="${barCol}"/>
    `;
  };

  // PlayStyles bar (only shown when player has PlayStyles; clean edition bar otherwise)
  let bottomStrip = "";
  if (styles.length === 1) {
    const p = styles[0];
    bottomStrip = `
      <rect x="96" y="624" width="368" height="42" rx="10" fill="${p.bg}" stroke="${p.border}" stroke-width="1.5"/>
      ${psVectorIcon(p.id, 114, 634, 22, p.color)}
      <text x="148" y="650" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="1.2" fill="${p.color}">${esc(p.short)}${p.suffix}</text>
      <text x="446" y="649" text-anchor="end" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1" fill="${p.border}">${esc(p.tierName.toUpperCase())}</text>
    `;
  } else if (styles.length >= 2) {
    const pill = (p, x) => `
      <rect x="${x}" y="624" width="206" height="42" rx="10" fill="${p.bg}" stroke="${p.border}" stroke-width="1.5"/>
      ${psVectorIcon(p.id, x + 12, 634, 20, p.color)}
      <text x="${x + 40}" y="650" font-family="${FONT}" font-size="12.5" font-weight="900" letter-spacing="0.6" fill="${p.color}">${esc(p.short)}${p.suffix}</text>
    `;
    bottomStrip = pill(styles[0], 68) + pill(styles[1], 286);
  } else {
    const edLabel = String(card.edition || t.label).trim().toUpperCase().slice(0, 22);
    bottomStrip = `
      <line x1="120" y1="644" x2="210" y2="644" stroke="${t.border2}" stroke-opacity="0.5" stroke-width="1.2"/>
      <text x="280" y="649" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="800" letter-spacing="2.5" fill="${t.accent}">${esc(edLabel)}</text>
      <line x1="350" y1="644" x2="440" y2="644" stroke="${t.border2}" stroke-opacity="0.5" stroke-width="1.2"/>
    `;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="760" viewBox="0 0 560 760">
  <defs>
    <radialGradient id="stageBg" cx="50%" cy="35%" r="75%">
      <stop offset="0%" stop-color="${t.bg2}"/>
      <stop offset="65%" stop-color="#070A12"/>
      <stop offset="100%" stop-color="#030509"/>
    </radialGradient>
    <linearGradient id="cardBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${t.bg1}"/>
      <stop offset="50%" stop-color="${t.bg2}"/>
      <stop offset="100%" stop-color="${t.bg3}"/>
    </linearGradient>
    <linearGradient id="borderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${t.border1}"/>
      <stop offset="50%" stop-color="${t.border2}"/>
      <stop offset="100%" stop-color="${t.border1}"/>
    </linearGradient>
    <linearGradient id="leftScrim" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#05080F" stop-opacity="0.90"/>
      <stop offset="42%" stop-color="#05080F" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#05080F" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="bottomScrim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#060911" stop-opacity="0"/>
      <stop offset="40%" stop-color="#060911" stop-opacity="0.72"/>
      <stop offset="68%" stop-color="#060911" stop-opacity="0.96"/>
      <stop offset="100%" stop-color="#060911" stop-opacity="1"/>
    </linearGradient>
    <linearGradient id="holoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FEF08A"/>
      <stop offset="35%" stop-color="#38BDF8"/>
      <stop offset="70%" stop-color="#F472B6"/>
      <stop offset="100%" stop-color="#FDE047"/>
    </linearGradient>
    <clipPath id="cardClip"><path d="${innerFrame}"/></clipPath>
  </defs>

  <!-- Stage -->
  <rect width="560" height="760" fill="url(#stageBg)"/>

  <!-- Metallic Outer Frame -->
  <path d="${outerFrame}" fill="url(#cardBg)" stroke="url(#borderGrad)" stroke-width="5"/>

  <!-- Clipped Full-Bleed Interior -->
  <g clip-path="url(#cardClip)">
    ${foilMesh}
    ${portraitBlock}
    ${holoLayer}
    <!-- Smooth Scrims for 100% Text Contrast (No Wireframe Boxes) -->
    <rect x="40" y="40" width="210" height="320" fill="url(#leftScrim)"/>
    <rect x="40" y="310" width="480" height="410" fill="url(#bottomScrim)"/>
  </g>

  <!-- Subtle Inner Hairline -->
  <path d="${innerFrame}" fill="none" stroke="${t.border1}" stroke-opacity="0.32" stroke-width="1.2"/>

  <!-- Top-Left Clean Typography (OVR / ROLE / NAT) -->
  <text x="68" y="122" font-family="${FONT}" font-size="68" font-weight="900" fill="${t.accent}">${card.ovr}</text>
  <rect x="68" y="134" width="64" height="3" rx="1.5" fill="url(#borderGrad)"/>
  <text x="68" y="164" font-family="${FONT}" font-size="20" font-weight="900" letter-spacing="2" fill="#FFFFFF">${esc(card.role)}</text>
  <text x="68" y="188" font-family="${FONT}" font-size="14" font-weight="800" letter-spacing="2" fill="#CBD5E1">${esc(String(card.nat || "INT").toUpperCase())}</text>
  ${pips}

  <!-- Top-Right Sleek Tier Tag -->
  <rect x="382" y="60" width="114" height="26" rx="6" fill="#060911" fill-opacity="0.82" stroke="${t.border1}" stroke-opacity="0.7" stroke-width="1.2"/>
  <text x="439" y="77" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" letter-spacing="2" fill="${t.border1}">${esc(t.label)}</text>
  ${t.crown ? crownSvg(421, 94, 36, t.accent) : ""}

  <!-- Nameplate -->
  <text x="280" y="492" text-anchor="middle" font-family="${FONT}" font-size="${nameSize}" font-weight="900" letter-spacing="2" fill="#FFFFFF">${esc(nameUpper)}</text>
  <rect x="110" y="508" width="340" height="2" fill="url(#borderGrad)" opacity="0.85"/>

  <!-- Clean 3-Column Stats (Dividers instead of clunky boxes) -->
  ${statCol("BAT", card.bat, 126)}
  <line x1="203" y1="532" x2="203" y2="602" stroke="#334155" stroke-width="1.2"/>
  ${statCol("BWL", card.bwl, 280)}
  <line x1="357" y1="532" x2="357" y2="602" stroke="#334155" stroke-width="1.2"/>
  ${statCol("CLT", card.clutch, 434)}

  <!-- PlayStyles or Edition Bar -->
  ${bottomStrip}

  <!-- Clean Footer (Zero Clipping) -->
  <text x="280" y="700" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" letter-spacing="4" fill="#64748B">PRIME PITCH</text>
</svg>`;
}

// =========================================================================
// 6. PITCH-VIEW /xi FORMATION BOARD 2.0 SVG (1120 x 1300 Stadium Turf)
// =========================================================================
  export function renderXiPitch2Svg(clubName, xiRows, photosMap = {}, opts = {}) {
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const sorted = [...(xiRows || [])].sort((a, b) => (a.xi_slot || 99) - (b.xi_slot || 99)).slice(0, 11);
  const stats = calcSquadChem(sorted, opts.captainUid || 0);

  const cardW = 244, cardH = 326;
  const coords = [];
  for (let i = 0; i < 3; i++) coords.push({ x: 158 + i * (cardW + 36), y: 156 });
  for (let i = 0; i < 4; i++) coords.push({ x: 34 + i * (cardW + 25), y: 510 });
  for (let i = 0; i < 4; i++) coords.push({ x: 34 + i * (cardW + 25), y: 864 });

  let defsExtra = "";
  let cardsSvg = "";
  let totalPlayStyles = 0;

  // Sleek chamfered octagon matching the single card
  const sp = `M 20 2 L ${cardW - 20} 2 L ${cardW - 2} 20 L ${cardW - 2} ${cardH - 20} L ${cardW - 20} ${cardH - 2} L 20 ${cardH - 2} L 2 ${cardH - 20} L 2 20 Z`;

  for (let i = 0; i < 11; i++) {
    const pos = coords[i];
    const row = sorted[i];
    if (!row || !row.card) {
      cardsSvg += `
        <g transform="translate(${pos.x},${pos.y})">
          <path d="${sp}" fill="#080D16" fill-opacity="0.82" stroke="#1E293B" stroke-dasharray="6,6" stroke-width="2"/>
          <text x="${cardW / 2}" y="${cardH / 2}" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="800" fill="#475569">EMPTY SLOT #${i + 1}</text>
        </g>`;
      continue;
    }

    const c = row.card;
    const isEvo = Boolean(row.is_evo);
    const isCap = Number(row.uid) === Number(stats.captainUid);
    const upg = Number(row.upgrade || 0);
        const t = getCardTheme(c.ovr, isEvo, c.rarity === "T" || c.auctionOnly);
    const pss = getCardPlayStyles(c);
    totalPlayStyles += pss.length;

    const gid = `xg${i}`;
    const cid = `xc${i}`;

    defsExtra += `
      <linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${t.bg1}"/>
        <stop offset="55%" stop-color="${t.bg2}"/>
        <stop offset="100%" stop-color="${t.bg3}"/>
      </linearGradient>
      <clipPath id="${cid}"><path d="${sp}"/></clipPath>`;

    const uri = photosMap[c.id] || photosMap[row.card_id] || null;
    // Full edge-to-edge photo (zero left/right seams)
    const imgEl = uri
      ? `<image href="${uri}" x="0" y="0" width="${cardW}" height="248" preserveAspectRatio="xMidYMin slice"/>`
      : `<polygon points="${cardW / 2},62 ${cardW / 2 + 54},122 ${cardW / 2},182 ${cardW / 2 - 54},122" fill="${t.bg2}" stroke="${t.border1}" stroke-opacity="0.7" stroke-width="2"/>
         <text x="${cardW / 2}" y="137" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`;

    let psDots = "";
    pss.forEach((p, idx) => {
      const py = 54 + idx * 30;
      psDots += `
        <circle cx="${cardW - 24}" cy="${py}" r="12" fill="${p.bg}" stroke="${p.border}" stroke-width="1.5"/>
        ${psVectorIcon(p.id, cardW - 30, py - 6, 12, p.color)}
      `;
    });

    const upgTag = upg > 0
      ? `<rect x="14" y="102" width="44" height="18" rx="9" fill="#422006" stroke="#FDE047" stroke-width="1"/>
         <text x="36" y="115" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" fill="#FDE047">+${upg}</text>`
      : "";

    const capBadge = isCap
      ? `<circle cx="${cardW / 2}" cy="24" r="15" fill="#FACC15" stroke="#1C1917" stroke-width="2.5"/>
         <text x="${cardW / 2}" y="30" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#1C1917">C</text>`
      : "";

    const dispName = shortLastName(c.name).toUpperCase();

                    const isTit = t.key === "titanium";
    const titBg = isTit ? (opts.titBg || null) : null;
    if (titBg) {
      defsExtra +=
        `<clipPath id="ts${i}"><path d="M 122 0 L 168 12 L 224 12 L 244 34 L 244 278 L 210 312 L 122 328 L 34 312 L 0 278 L 0 34 L 20 12 L 76 12 Z"/></clipPath>` +
        `<clipPath id="tc${i}"><rect x="28" y="36" width="${cardW - 56}" height="192" rx="14"/></clipPath>`;
    }
    const titImgEl = (titBg && uri)
      ? `<g clip-path="url(#tc${i})">` +
          `<image href="${uri}" x="28" y="36" width="${cardW - 56}" height="192" preserveAspectRatio="xMidYMin slice"/>` +
          `<rect x="28" y="138" width="${cardW - 56}" height="92" fill="url(#xiFade)"/>` +
        `</g>`
      : imgEl;

    cardsSvg += `
      <g transform="translate(${pos.x},${pos.y})">
        ${titBg
          ? `<g clip-path="url(#ts${i})">
               <image href="${titBg}" x="-16" y="-8" width="${cardW + 32}" height="${cardH + 16}" preserveAspectRatio="none"/>
               ${titImgEl}
             </g>`
          : `<path d="${sp}" fill="url(#${gid})" stroke="${isCap ? "#FDE047" : t.border1}" stroke-width="${isCap ? 3.2 : 2.2}"/>
             <g clip-path="url(#${cid})">
               ${imgEl}
               ${t.holo ? `<polygon points="0,70 115,0 150,0 0,105" fill="url(#xiHolo)" opacity="0.22"/>` : ""}
               <rect x="0" y="148" width="${cardW}" height="${cardH - 146}" fill="url(#xiFade)"/>
             </g>`
        }

        <!-- High-Contrast OVR Pill -->
        <rect x="12" y="12" width="56" height="84" rx="10" fill="${t.pillBg}" fill-opacity="0.90" stroke="${t.border1}" stroke-opacity="0.7" stroke-width="1.2"/>
        <text x="40" y="46" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="${t.accent}">${c.ovr}</text>
        <line x1="22" y1="54" x2="58" y2="54" stroke="${t.border2}" stroke-opacity="0.6" stroke-width="1"/>
        <text x="40" y="71" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" fill="${t.text}">${esc(c.role)}</text>
        <text x="40" y="87" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#94A3B8">${esc(String(c.nat || "INT").toUpperCase())}</text>
        ${upgTag}

        <!-- Slot Pill -->
        <rect x="${cardW - 46}" y="12" width="34" height="22" rx="8" fill="#06080E" fill-opacity="0.90" stroke="${t.border2}" stroke-width="1"/>
        <text x="${cardW - 29}" y="27" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" fill="#E2E8F0">#${row.xi_slot || (i + 1)}</text>
        ${psDots}
        ${capBadge}
                

        <!-- Nameplate -->
        <line x1="20" y1="228" x2="${cardW - 20}" y2="228" stroke="${t.border1}" stroke-opacity="0.45" stroke-width="1.2"/>
        <text x="${cardW / 2}" y="254" text-anchor="middle" font-family="${FONT}" font-size="${dispName.length > 13 ? 15.5 : 18.5}" font-weight="900" letter-spacing="0.6" fill="#FFFFFF">${esc(dispName)}</text>

        <!-- 3-Column Stat Bar (Fixed Spacing) -->
        <rect x="16" y="266" width="${cardW - 32}" height="42" rx="10" fill="#05080F" fill-opacity="0.90" stroke="${t.border2}" stroke-opacity="0.45"/>
        <text x="52" y="281" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#94A3B8">BAT</text>
        <text x="52" y="300" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="#FFFFFF">${c.bat}</text>
        <line x1="88" y1="274" x2="88" y2="300" stroke="#1E293B" stroke-width="1.2"/>
        <text x="122" y="281" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#94A3B8">BWL</text>
        <text x="122" y="300" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="#FFFFFF">${c.bwl}</text>
        <line x1="156" y1="274" x2="156" y2="300" stroke="#1E293B" stroke-width="1.2"/>
        <text x="192" y="281" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#94A3B8">CLT</text>
        <text x="192" y="300" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="${t.accent}">${c.clutch}</text>
      </g>`;
  }

  const chemCol = stats.chem >= 90 ? "#34D399" : stats.chem >= 75 ? "#FACC15" : "#38BDF8";
  const capDisp = shortLastName(stats.captainName).toUpperCase().slice(0, 16);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="1300" viewBox="0 0 1120 1300">
  <defs>
    <radialGradient id="turfBg" cx="50%" cy="42%" r="74%">
      <stop offset="0%" stop-color="#0E2019"/>
      <stop offset="55%" stop-color="#071112"/>
      <stop offset="100%" stop-color="#04070C"/>
    </radialGradient>
    <linearGradient id="xiFade" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#05080F" stop-opacity="0"/>
      <stop offset="42%" stop-color="#05080F" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#05080F" stop-opacity="0.99"/>
    </linearGradient>
    <linearGradient id="xiHolo" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FEF08A"/>
      <stop offset="50%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#F472B6"/>
    </linearGradient>
    ${defsExtra}
  </defs>

  <!-- Sleek Obsidian-Emerald Pitch Stage -->
  <rect width="1120" height="1300" fill="url(#turfBg)"/>
  <ellipse cx="560" cy="685" rx="515" ry="525" fill="none" stroke="#34D399" stroke-opacity="0.14" stroke-width="2.5"/>
  <ellipse cx="560" cy="685" rx="285" ry="290" fill="none" stroke="#6EE7B7" stroke-opacity="0.10" stroke-dasharray="10,10" stroke-width="2"/>

  <!-- Top Header Bar -->
  <rect x="34" y="22" width="1052" height="110" rx="20" fill="#060B12" fill-opacity="0.92" stroke="#FACC15" stroke-opacity="0.40" stroke-width="1.6"/>
  <text x="64" y="56" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="3" fill="#FACC15">PRIME PITCH 2.0 · PLAYING XI</text>
  <text x="64" y="102" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${esc(String(clubName || "MY CLUB").toUpperCase().slice(0, 20))}</text>

  <!-- Header Metric Pills -->
  <rect x="576" y="38" width="128" height="78" rx="14" fill="#0B1220" stroke="#FACC15" stroke-width="1.4"/>
  <text x="640" y="61" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="#94A3B8">TEAM OVR</text>
  <text x="640" y="101" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#FDE047">${stats.teamOvr}</text>

  <rect x="720" y="38" width="142" height="78" rx="14" fill="#0B1220" stroke="${chemCol}" stroke-width="1.4"/>
  <text x="791" y="61" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="#94A3B8">CHEMISTRY</text>
  <text x="791" y="96" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="${chemCol}">${stats.chem}<tspan font-size="14" fill="#94A3B8">/100</tspan></text>
  <text x="791" y="111" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" letter-spacing="1" fill="${chemCol}">${stats.chemLabel}</text>

  <rect x="878" y="38" width="186" height="78" rx="14" fill="#14120D" stroke="#FDE047" stroke-opacity="0.65" stroke-width="1.4"/>
  <text x="971" y="61" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="#FDE047">CAPTAIN (+2 CLT)</text>
  <text x="971" y="96" text-anchor="middle" font-family="${FONT}" font-size="${capDisp.length > 13 ? 15 : 17.5}" font-weight="900" fill="#FFFFFF">${esc(capDisp)}</text>

  <!-- 11 Chamfered Cards -->
  ${cardsSvg}

  <!-- Bottom Tactical Summary Strip -->
  <rect x="34" y="1220" width="1052" height="56" rx="14" fill="#060B12" fill-opacity="0.90" stroke="#334155" stroke-width="1.2"/>
  <text x="64" y="1254" font-family="${FONT}" font-size="15" font-weight="800" fill="#CBD5E1">
    <tspan fill="#FACC15">SQUAD AVG:</tspan> BAT ${stats.batAvg}  ·  BWL ${stats.bwlAvg}  ·  CLT ${stats.cltAvg}
  </text>
  <text x="1056" y="1254" text-anchor="end" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">
    WK: <tspan fill="${stats.hasWk ? "#34D399" : "#F87171"}">${stats.hasWk ? "OK" : "NONE"}</tspan>  ·  BOWLERS: <tspan fill="#FFFFFF">${stats.bwlCount}</tspan>  ·  NATION LINKS: <tspan fill="#38BDF8">+${Math.min(10, stats.nationLinks * 2)}</tspan>  ·  PLAYSTYLES: <tspan fill="#C084FC">${totalPlayStyles}</tspan>
  </text>
</svg>`;
}
