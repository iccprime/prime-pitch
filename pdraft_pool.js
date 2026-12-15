// Prime Draft Elite Pool — 92 IPL 2026 Superstars + 30 Iconic Retired Legends (ZERO OVR)
// [id, name, team, role, style, tier, avg, sr, econ, bsr, tag, isLegend]

export const PDRAFT_CURRENT_RAW = [
  // ============== WICKETKEEPERS (14) ==============
  ["c01","Heinrich Klaasen","SRH","WK","",1,48.0,165,0,0,"Spin Crusher",0],
  ["c02","KL Rahul","DC","WK","",1,45.6,174,0,0,"Chase Master",0],
  ["c03","Ishan Kishan","SRH","WK","",1,40.1,182,0,0,"PP Blitz",0],
  ["c04","Jos Buttler","GT","WK","",1,39.5,154,0,0,"PP Blitz",0],
  ["c05","Nicholas Pooran","LSG","WK","",1,39.0,172,0,0,"Spin Crusher",0],
  ["c06","Sanju Samson","CSK","WK","",1,43.4,166,0,0,"PP Blitz",0],
  ["c07","Rishabh Pant","LSG","WK","",1,36.8,154,0,0,"360 Striker",0],
  ["c08","Ryan Rickelton","MI","WK","",2,40.7,186,0,0,"PP Blitz",0],
  ["c09","Dhruv Jurel","RR","WK","",2,36.8,155,0,0,"Finisher",0],
  ["c10","Prabhsimran Singh","PBKS","WK","",2,42.5,169,0,0,"PP Blitz",0],
  ["c11","Quinton de Kock","KKR","WK","",2,41.0,152,0,0,"PP Blitz",0],
  ["c12","Phil Salt","RCB","WK","",2,35.4,172,0,0,"PP Blitz",0],
  ["c13","Tristan Stubbs","DC","WK","",2,37.2,166,0,0,"Finisher",0],
  ["c14","Josh Inglis","PBKS","WK","",2,38.0,158,0,0,"360 Striker",0],

  // ============== BATTERS (26) ==============
  ["c15","Vaibhav Sooryavanshi","RR","BAT","",1,48.5,212,0,0,"PP Blitz",0],
  ["c16","Virat Kohli","RCB","BAT","",1,56.2,165,0,0,"Chase Master",0],
  ["c17","Shubman Gill","GT","BAT","",1,45.8,163,0,0,"Chase Master",0],
  ["c18","Sai Sudharsan","GT","BAT","",1,45.1,158,0,0,"Anchor",0],
  ["c19","Suryakumar Yadav","MI","BAT","",1,46.5,172,0,0,"360 Striker",0],
  ["c20","Rohit Sharma","MI","BAT","",1,38.5,156,0,0,"PP Blitz",0],
  ["c21","Abhishek Sharma","SRH","BAT","",1,40.2,202,0,0,"PP Blitz",0],
  ["c22","Travis Head","SRH","BAT","",1,36.8,176,0,0,"PP Blitz",0],
  ["c23","Yashasvi Jaiswal","RR","BAT","",1,38.4,158,0,0,"PP Blitz",0],
  ["c24","Shreyas Iyer","PBKS","BAT","",1,55.3,169,0,0,"Spin Crusher",0],
  ["c25","Rajat Patidar","RCB","BAT","",1,41.8,192,0,0,"Spin Crusher",0],
  ["c26","Rinku Singh","KKR","BAT","",2,49.0,164,0,0,"Finisher",0],
  ["c27","Tilak Varma","MI","BAT","",2,39.5,152,0,0,"Chase Master",0],
  ["c28","Ruturaj Gaikwad","CSK","BAT","",2,39.0,144,0,0,"Anchor",0],
  ["c29","David Miller","LSG","BAT","",2,41.5,158,0,0,"Finisher",0],
  ["c30","Tim David","RCB","BAT","",2,36.0,186,0,0,"Finisher",0],
  ["c31","Shivam Dube","CSK","BAT","",2,37.0,166,0,0,"Spin Crusher",0],
  ["c32","Devdutt Padikkal","RCB","BAT","",2,34.5,168,0,0,"Anchor",0],
  ["c33","Priyansh Arya","PBKS","BAT","",2,31.0,204,0,0,"PP Blitz",0],
  ["c34","Finn Allen","KKR","BAT","",2,34.0,202,0,0,"PP Blitz",0],
  ["c35","Riyan Parag","RR","BAT","",2,34.2,158,0,0,"360 Striker",0],
  ["c36","Angkrish Raghuvanshi","KKR","BAT","",2,42.2,147,0,0,"Chase Master",0],
  ["c37","Shashank Singh","PBKS","BAT","",2,39.5,162,0,0,"Finisher",0],
  ["c38","Shimron Hetmyer","RR","BAT","",2,34.5,164,0,0,"Finisher",0],
  ["c39","Donovan Ferreira","RR","BAT","",2,35.2,179,0,0,"Finisher",0],
  ["c40","Naman Dhir","MI","BAT","",2,31.5,158,0,0,"Finisher",0],

  // ============== ALL-ROUNDERS (24) ==============
  ["c41","Hardik Pandya","MI","AR","PACE",1,36.0,158,8.1,17.8,"Finisher",0],
  ["c42","Sunil Narine","KKR","AR","SPIN",1,27.5,174,6.6,17.4,"Mystery Spin",0],
  ["c43","Mitchell Marsh","LSG","AR","PACE",1,43.3,163,8.4,20.5,"PP Blitz",0],
  ["c44","Ravindra Jadeja","RR","AR","SPIN",1,42.0,146,7.8,19.8,"Middle Squeeze",0],
  ["c45","Axar Patel","DC","AR","SPIN",1,33.0,148,7.6,19.0,"Middle Squeeze",0],
  ["c46","Andre Russell","KKR","AR","PACE",1,32.5,178,8.7,15.8,"Finisher",0],
  ["c47","Cameron Green","KKR","AR","PACE",1,35.5,152,8.2,19.2,"Chase Master",0],
  ["c48","Krunal Pandya","RCB","AR","SPIN",2,29.0,144,7.7,18.2,"Middle Squeeze",0],
  ["c49","Cooper Connolly","PBKS","AR","SPIN",2,44.6,163,7.9,20.2,"360 Striker",0],
  ["c50","Nitish Kumar Reddy","SRH","AR","PACE",2,34.5,156,8.3,19.4,"Finisher",0],
  ["c51","Marco Jansen","PBKS","AR","PACE",2,25.5,146,7.9,16.4,"Swing Ace",0],
  ["c52","Jason Holder","GT","AR","PACE",2,24.0,144,7.6,15.8,"Death Ace",0],
  ["c53","Jamie Overton","CSK","AR","PACE",2,29.0,164,8.2,16.2,"Express Pace",0],
  ["c54","Washington Sundar","GT","AR","SPIN",2,37.0,150,7.5,20.0,"Middle Squeeze",0],
  ["c55","Glenn Maxwell","PBKS","AR","SPIN",2,31.5,166,7.9,20.2,"360 Striker",0],
  ["c56","Marcus Stoinis","PBKS","AR","PACE",2,33.5,154,8.5,19.2,"Finisher",0],
  ["c57","Liam Livingstone","RCB","AR","SPIN",2,31.0,164,8.1,19.8,"Spin Crusher",0],
  ["c58","Sam Curran","CSK","AR","PACE",2,28.0,146,8.2,17.6,"Death Ace",0],
  ["c59","Will Jacks","MI","AR","SPIN",2,32.5,162,7.9,21.0,"PP Blitz",0],
  ["c60","Mitchell Santner","MI","AR","SPIN",2,25.0,138,7.1,18.0,"Middle Squeeze",0],
  ["c61","Wanindu Hasaranga","RR","AR","SPIN",2,23.0,146,7.2,14.8,"Mystery Spin",0],
  ["c62","Corbin Bosch","MI","AR","PACE",2,36.0,152,7.8,16.0,"Death Ace",0],
  ["c63","Glenn Phillips","GT","AR","SPIN",2,34.8,158,7.8,20.8,"Finisher",0],
  ["c64","Rachin Ravindra","CSK","AR","SPIN",2,35.2,148,7.8,21.2,"Chase Master",0],

  // ============== BOWLERS (28) ==============
  ["c65","Jasprit Bumrah","MI","BWL","PACE",1,10.5,102,6.8,13.6,"Yorker King",0],
  ["c66","Kagiso Rabada","GT","BWL","PACE",1,13.5,115,7.6,13.8,"Express Pace",0],
  ["c67","Bhuvneshwar Kumar","RCB","BWL","PACE",1,12.5,108,7.4,14.2,"Swing Ace",0],
  ["c68","Jofra Archer","RR","BWL","PACE",1,14.8,132,7.5,14.4,"Express Pace",0],
  ["c69","Rashid Khan","GT","BWL","SPIN",1,19.5,152,6.9,14.2,"Mystery Spin",0],
  ["c70","Josh Hazlewood","RCB","BWL","PACE",1,10.0,98,7.2,14.8,"Swing Ace",0],
  ["c71","Mitchell Starc","DC","BWL","PACE",1,14.0,118,7.9,14.8,"Swing Ace",0],
  ["c72","Pat Cummins","SRH","BWL","PACE",1,18.2,138,7.7,16.0,"Death Ace",0],
  ["c73","Trent Boult","MI","BWL","PACE",1,11.5,108,7.6,15.4,"Swing Ace",0],
  ["c74","Arshdeep Singh","PBKS","BWL","PACE",1,10.0,100,7.8,14.5,"Yorker King",0],
  ["c75","Kuldeep Yadav","DC","BWL","SPIN",1,11.5,102,7.2,14.6,"Mystery Spin",0],
  ["c76","Varun Chakravarthy","KKR","BWL","SPIN",1,9.5,95,7.1,14.4,"Mystery Spin",0],
  ["c77","Mohammed Siraj","GT","BWL","PACE",2,10.5,102,7.9,15.4,"Swing Ace",0],
  ["c78","Yuzvendra Chahal","PBKS","BWL","SPIN",2,9.5,92,7.7,15.2,"Mystery Spin",0],
  ["c79","Anshul Kamboj","CSK","BWL","PACE",2,14.5,124,7.8,14.8,"Swing Ace",0],
  ["c80","Eshan Malinga","SRH","BWL","PACE",2,10.0,98,7.9,15.0,"Yorker King",0],
  ["c81","Rasikh Salam","RCB","BWL","PACE",2,10.5,104,8.0,14.8,"Death Ace",0],
  ["c82","Noor Ahmad","CSK","BWL","SPIN",2,11.0,104,7.4,15.0,"Mystery Spin",0],
  ["c83","Matheesha Pathirana","CSK","BWL","PACE",2,9.5,95,7.8,14.2,"Yorker King",0],
  ["c84","Mohammed Shami","LSG","BWL","PACE",2,11.0,104,7.9,15.6,"Swing Ace",0],
  ["c85","Prasidh Krishna","GT","BWL","PACE",2,10.0,96,7.9,15.4,"Express Pace",0],
  ["c86","Mohsin Khan","LSG","BWL","PACE",2,10.5,102,7.7,15.0,"Swing Ace",0],
  ["c87","Ravi Bishnoi","LSG","BWL","SPIN",2,10.5,102,7.5,16.2,"Mystery Spin",0],
  ["c88","Harshit Rana","KKR","BWL","PACE",2,13.0,122,8.1,15.6,"Death Ace",0],
  ["c89","Mayank Yadav","LSG","BWL","PACE",2,9.5,98,7.6,15.0,"Express Pace",0],
  ["c90","Lungi Ngidi","DC","BWL","PACE",2,10.0,98,7.9,15.8,"Death Ace",0],
  ["c91","Nandre Burger","RR","BWL","PACE",2,10.5,102,8.0,15.6,"Express Pace",0],
  ["c92","Prince Yadav","LSG","BWL","PACE",2,10.0,100,8.0,15.4,"Yorker King",0]
];

// ============== 30 ICONIC RETIRED LEGENDS ONLY ==============
export const PDRAFT_LEGENDS_RAW = [
  ["l01","MS Dhoni","LEGEND","WK","",1,46.0,162,0,0,"Finisher",1],
  ["l02","Adam Gilchrist","LEGEND","WK","",1,41.0,166,0,0,"PP Blitz",1],
  ["l03","Kumar Sangakkara","LEGEND","WK","",1,45.5,144,0,0,"Chase Master",1],
  ["l04","Brendon McCullum","LEGEND","WK","",1,37.0,168,0,0,"PP Blitz",1],

  ["l05","Sachin Tendulkar","LEGEND","BAT","",1,50.5,152,0,0,"Chase Master",1],
  ["l06","AB de Villiers","LEGEND","BAT","",1,48.5,178,0,0,"360 Striker",1],
  ["l07","Chris Gayle","LEGEND","BAT","",1,44.0,176,0,0,"PP Blitz",1],
  ["l08","David Warner","LEGEND","BAT","",1,44.5,158,0,0,"PP Blitz",1],
  ["l09","Virender Sehwag","LEGEND","BAT","",1,38.0,174,0,0,"PP Blitz",1],
  ["l10","Suresh Raina","LEGEND","BAT","",1,40.5,158,0,0,"Spin Crusher",1],
  ["l11","Ricky Ponting","LEGEND","BAT","",1,46.0,148,0,0,"Chase Master",1],
  ["l12","Brian Lara","LEGEND","BAT","",1,46.5,152,0,0,"Spin Crusher",1],
  ["l13","Viv Richards","LEGEND","BAT","",1,49.0,168,0,0,"360 Striker",1],
  ["l14","Rahul Dravid","LEGEND","BAT","",1,46.8,136,0,0,"Anchor",1],
  ["l15","Matthew Hayden","LEGEND","BAT","",1,43.0,156,0,0,"PP Blitz",1],
  ["l16","Shikhar Dhawan","LEGEND","BAT","",1,41.5,146,0,0,"PP Blitz",1],

  ["l17","Jacques Kallis","LEGEND","AR","PACE",1,45.5,142,7.5,17.8,"Anchor",1],
  ["l18","Yuvraj Singh","LEGEND","AR","SPIN",1,38.0,166,7.5,18.8,"Spin Crusher",1],
  ["l19","Kapil Dev","LEGEND","AR","PACE",1,34.5,156,7.3,16.4,"Swing Ace",1],
  ["l20","Shane Watson","LEGEND","AR","PACE",1,37.0,156,7.7,17.0,"PP Blitz",1],
  ["l21","Kieron Pollard","LEGEND","AR","PACE",1,35.5,170,8.2,18.2,"Finisher",1],
  ["l22","Dwayne Bravo","LEGEND","AR","PACE",1,26.5,148,7.8,14.8,"Death Ace",1],
  ["l23","Ben Stokes","LEGEND","AR","PACE",1,36.5,152,8.0,17.6,"Finisher",1],

  ["l24","Lasith Malinga","LEGEND","BWL","PACE",1,10.5,102,6.8,13.0,"Yorker King",1],
  ["l25","Shane Warne","LEGEND","BWL","SPIN",1,17.0,122,6.7,13.4,"Mystery Spin",1],
  ["l26","Muttiah Muralitharan","LEGEND","BWL","SPIN",1,10.0,98,6.5,13.2,"Mystery Spin",1],
  ["l27","Dale Steyn","LEGEND","BWL","PACE",1,11.5,106,6.8,13.6,"Express Pace",1],
  ["l28","Glenn McGrath","LEGEND","BWL","PACE",1,9.5,95,6.6,13.8,"Swing Ace",1],
  ["l29","Wasim Akram","LEGEND","BWL","PACE",1,18.5,136,6.8,13.4,"Swing Ace",1],
  ["l30","Brett Lee","LEGEND","BWL","PACE",1,15.0,124,7.3,14.4,"Express Pace",1]
];

export function unpackDraftPlayer(r) {
  return {
    id: r[0], name: r[1], nat: r[2], role: r[3], style: r[4],
    tier: r[5], avg: r[6], sr: r[7], econ: r[8], bsr: r[9],
    tag: r[10], isLegend: r[11] === 1
  };
}

export const PDRAFT_ALL = [...PDRAFT_CURRENT_RAW, ...PDRAFT_LEGENDS_RAW].map(unpackDraftPlayer);
const _BY_ID = new Map(PDRAFT_ALL.map((p) => [p.id, p]));

export function getDraftPlayer(id) {
  return _BY_ID.get(id) || null;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Builds a balanced IPL Auction Queue in Sets: Marquee & Legends -> Batters/WKs -> All-Rounders -> Bowlers
export function generateAuctionQueue(totalNeeded) {
  const used = new Set();
  const take = (arr, n) => {
    const out = [];
    for (const p of shuffle(arr)) {
      if (out.length >= n) break;
      if (!used.has(p.id)) { used.add(p.id); out.push(p); }
    }
    return out;
  };

  const count = Math.max(16, totalNeeded + 12);
  const legN = Math.min(8, Math.max(3, Math.round(count * 0.22)));
  const marqN = Math.max(4, Math.round(count * 0.25));

  const set1 = shuffle([
    ...take(PDRAFT_ALL.filter((p) => p.isLegend), legN),
    ...take(PDRAFT_ALL.filter((p) => !p.isLegend && p.tier === 1), marqN)
  ]).map((p) => ({ id: p.id, set: "MARQUEE & LEGENDS" }));

  const rem = Math.max(12, count - set1.length);
  const batN = Math.ceil(rem * 0.36);
  const arN  = Math.ceil(rem * 0.28);
  const bwlN = rem - batN - arN + 6;

  const set2 = take(PDRAFT_ALL.filter((p) => p.role === "WK" || p.role === "BAT"), batN)
    .map((p) => ({ id: p.id, set: "BATTERS & WKs" }));
  const set3 = take(PDRAFT_ALL.filter((p) => p.role === "AR"), arN)
    .map((p) => ({ id: p.id, set: "ALL-ROUNDERS" }));
  const set4 = take(PDRAFT_ALL.filter((p) => p.role === "BWL"), bwlN)
    .map((p) => ({ id: p.id, set: "STRIKE BOWLERS" }));

  return [...set1, ...set2, ...set3, ...set4];
  }
   
