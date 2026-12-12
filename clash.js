import { PLAYERS, esc, randId, tg, recordWin } from "./data.js";
import { HILO_PLAYERS, CATS } from "./hilo.js";

const BALL_WAIT_MS = 15000;
const TOTAL_BALLS = 10;

export const CLASH_TABLES_SQL = [
  `CREATE TABLE IF NOT EXISTS clash_games (
    chat_id TEXT PRIMARY KEY, match_id TEXT, status TEXT,
    t1_name TEXT, t2_name TEXT, t1_json TEXT DEFAULT '{}', t2_json TEXT DEFAULT '{}',
    t1_runs INTEGER DEFAULT 0, t2_runs INTEGER DEFAULT 0, mvp_json TEXT DEFAULT '{}',
    ball INTEGER DEFAULT 0, plan_json TEXT DEFAULT '[]', cur_q_json TEXT DEFAULT '{}',
    votes_json TEXT DEFAULT '{}', host_id TEXT, started_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS clash_history (
    chat_id TEXT PRIMARY KEY, recent_json TEXT DEFAULT '[]'
  )`
];

const RIVALRIES = [
  // IPL Franchises
  ["🟡 CSK", "🔵 MI"], ["🔴 RCB", "🟣 KKR"], ["🟠 SRH", "🩷 RR"], ["⚡ GT", "🔵 DC"], ["🔴 PBKS", "🩵 LSG"],
  // Legends XI
  ["👑 Team Kohli", "🔥 Team Rohit"], ["🦁 Team Dhoni", "🏏 Team Sachin"], ["👽 Team ABD", "💥 Team Gayle"], ["🎯 Team Bumrah", "⚡ Team Steyn"],
  // International
  ["🇮🇳 India", "🇦🇺 Australia"], ["🏴󠁧󠁢󠁥󠁮󠁧󠁿 England", "🇳🇿 New Zealand"], ["🇿🇦 South Africa", "🌴 West Indies"], ["🇮🇳 India", "🏴󠁧󠁢󠁥󠁮󠁧󠁿 England"]
];

// SET 1: 100 Curated Cricket Trivia Questions (30 Easy, 40 Medium, 30 Clutch)
export const CLASH_TRIVIA = [
  // EASY (Powerplay: 30)
  { id: 1, d: "EASY", q: "Who won the inaugural IPL season in 2008?", o: ["Rajasthan Royals", "Chennai Super Kings", "Mumbai Indians", "Deccan Chargers"], a: 0 },
  { id: 2, d: "EASY", q: "Which team won back-to-back IPL titles in 2025 and 2026?", o: ["KKR", "RCB", "MI", "CSK"], a: 1 },
  { id: 3, d: "EASY", q: "Who hit the winning six in the 2011 ODI World Cup Final?", o: ["Gautam Gambhir", "Yuvraj Singh", "MS Dhoni", "Virat Kohli"], a: 2 },
  { id: 4, d: "EASY", q: "Which country won the ICC Champions Trophy 2025?", o: ["New Zealand", "Australia", "India", "South Africa"], a: 2 },
  { id: 5, d: "EASY", q: "Which country won the 2026 Men's T20 World Cup?", o: ["India", "New Zealand", "England", "South Africa"], a: 0 },
  { id: 6, d: "EASY", q: "Who holds the record for the highest individual score in IPL history (175*)?", o: ["AB de Villiers", "Brendon McCullum", "Chris Gayle", "KL Rahul"], a: 2 },
  { id: 7, d: "EASY", q: "Which cricketer is nicknamed 'Mr. 360'?", o: ["Glenn Maxwell", "Suryakumar Yadav", "AB de Villiers", "Jos Buttler"], a: 2 },
  { id: 8, d: "EASY", q: "Who was the first batter to score 200 in Men's ODI cricket?", o: ["Virender Sehwag", "Rohit Sharma", "Sachin Tendulkar", "Chris Gayle"], a: 2 },
  { id: 9, d: "EASY", q: "Which team did RCB beat in the IPL 2025 Final?", o: ["Punjab Kings", "Gujarat Titans", "Mumbai Indians", "Sunrisers Hyderabad"], a: 0 },
  { id: 10, d: "EASY", q: "Who hit 6 sixes in an over against Stuart Broad in the 2007 T20 World Cup?", o: ["MS Dhoni", "Yuvraj Singh", "Virender Sehwag", "Gautam Gambhir"], a: 1 },
  { id: 11, d: "EASY", q: "Which stadium is the home ground of Chennai Super Kings?", o: ["Wankhede", "Eden Gardens", "Chepauk", "Chinnaswamy"], a: 2 },
  { id: 12, d: "EASY", q: "Who holds the record for the most international centuries (100)?", o: ["Virat Kohli", "Ricky Ponting", "Sachin Tendulkar", "Jacques Kallis"], a: 2 },
  { id: 13, d: "EASY", q: "Which team won the 2023 ODI World Cup in Ahmedabad?", o: ["India", "Australia", "England", "New Zealand"], a: 1 },
  { id: 14, d: "EASY", q: "Who is the only batter with three double centuries in ODIs?", o: ["Virat Kohli", "Rohit Sharma", "Chris Gayle", "Martin Guptill"], a: 1 },
  { id: 15, d: "EASY", q: "Which franchise won IPL 2024 under Shreyas Iyer?", o: ["SRH", "KKR", "CSK", "RR"], a: 1 },
  { id: 16, d: "EASY", q: "Who is nicknamed 'The Wall' in Indian cricket?", o: ["Sourav Ganguly", "VVS Laxman", "Rahul Dravid", "Anil Kumble"], a: 2 },
  { id: 17, d: "EASY", q: "Which bowler has the most wickets in Test cricket (800)?", o: ["Shane Warne", "James Anderson", "Muttiah Muralitharan", "Anil Kumble"], a: 2 },
  { id: 18, d: "EASY", q: "Who scored 973 runs in a single IPL season (2016)?", o: ["David Warner", "Virat Kohli", "Jos Buttler", "Shubman Gill"], a: 1 },
  { id: 19, d: "EASY", q: "Which country won the first-ever Men's T20 World Cup in 2007?", o: ["Pakistan", "India", "Australia", "West Indies"], a: 1 },
  { id: 20, d: "EASY", q: "Who is known as 'Boom Boom' in international cricket?", o: ["Jasprit Bumrah", "Shahid Afridi", "Chris Gayle", "Andre Russell"], a: 1 },
  { id: 21, d: "EASY", q: "Which team won IPL 2022 in their debut season?", o: ["Lucknow Super Giants", "Gujarat Titans", "Rajasthan Royals", "Sunrisers Hyderabad"], a: 1 },
  { id: 22, d: "EASY", q: "Which venue hosted the 2026 Men's T20 World Cup Final?", o: ["Wankhede", "Eden Gardens", "Narendra Modi Stadium", "MCG"], a: 2 },
  { id: 23, d: "EASY", q: "Who was the captain of Australia in the 2003 and 2007 ODI World Cups?", o: ["Steve Waugh", "Ricky Ponting", "Michael Clarke", "Adam Gilchrist"], a: 1 },
  { id: 24, d: "EASY", q: "Which Indian bowler took 10 wickets in a single Test innings against Pakistan?", o: ["Harbhajan Singh", "Anil Kumble", "R Ashwin", "Kapil Dev"], a: 1 },
  { id: 25, d: "EASY", q: "Who scored 158* in the very first match of IPL history?", o: ["Chris Gayle", "Sourav Ganguly", "Brendon McCullum", "Ricky Ponting"], a: 2 },
  { id: 26, d: "EASY", q: "Which team did India beat in the 2024 T20 World Cup Final?", o: ["Australia", "England", "South Africa", "New Zealand"], a: 2 },
  { id: 27, d: "EASY", q: "What is the highest individual score in Test cricket (400*)?", o: ["Matthew Hayden", "Brian Lara", "Don Bradman", "Virender Sehwag"], a: 1 },
  { id: 28, d: "EASY", q: "Which country is known as the 'Black Caps'?", o: ["South Africa", "New Zealand", "England", "West Indies"], a: 1 },
  { id: 29, d: "EASY", q: "Who is the only captain to win all 3 major ICC white-ball trophies?", o: ["Ricky Ponting", "MS Dhoni", "Rohit Sharma", "Eoin Morgan"], a: 1 },
  { id: 30, d: "EASY", q: "Which team did RCB defeat in the IPL 2026 Final?", o: ["Gujarat Titans", "Mumbai Indians", "CSK", "SRH"], a: 0 },

  // MEDIUM (Middle Overs: 40)
  { id: 31, d: "MEDIUM", q: "Who won the Orange Cap in IPL 2008?", o: ["Gautam Gambhir", "Shaun Marsh", "Sanath Jayasuriya", "Shane Watson"], a: 1 },
  { id: 32, d: "MEDIUM", q: "Which bowler won the first-ever Purple Cap in IPL 2008?", o: ["Sohail Tanvir", "Shane Warne", "Sreesanth", "RP Singh"], a: 0 },
  { id: 33, d: "MEDIUM", q: "Who hit 4 consecutive sixes in the last over of the 2016 T20 WC Final?", o: ["Marlon Samuels", "Carlos Brathwaite", "Andre Russell", "Darren Sammy"], a: 1 },
  { id: 34, d: "MEDIUM", q: "Which team won IPL 2009 in South Africa?", o: ["RCB", "Deccan Chargers", "CSK", "Delhi Daredevils"], a: 1 },
  { id: 35, d: "MEDIUM", q: "Who was Player of the Tournament in the 2011 ODI World Cup?", o: ["Sachin Tendulkar", "MS Dhoni", "Yuvraj Singh", "Zaheer Khan"], a: 2 },
  { id: 36, d: "MEDIUM", q: "Which player has won the IPL Orange Cap 3 times?", o: ["Virat Kohli", "Chris Gayle", "David Warner", "KL Rahul"], a: 2 },
  { id: 37, d: "MEDIUM", q: "Who bowled the final over in the 2007 T20 World Cup Final?", o: ["RP Singh", "Joginder Sharma", "Sreesanth", "Irfan Pathan"], a: 1 },
  { id: 38, d: "MEDIUM", q: "Which stadium is known as the 'Home of Cricket'?", o: ["MCG", "Lord's", "Eden Gardens", "The Oval"], a: 1 },
  { id: 39, d: "MEDIUM", q: "Who scored the fastest century in ODI cricket (31 balls)?", o: ["Corey Anderson", "Shahid Afridi", "AB de Villiers", "Glenn Maxwell"], a: 2 },
  { id: 40, d: "MEDIUM", q: "Which franchise has never won an IPL title among these?", o: ["Deccan Chargers", "Sunrisers Hyderabad", "Delhi Capitals", "Gujarat Titans"], a: 2 },
  { id: 41, d: "MEDIUM", q: "Who took 6/12 — the best bowling figures in IPL history?", o: ["Sohail Tanvir", "Alzarri Joseph", "Adam Zampa", "Anil Kumble"], a: 1 },
  { id: 42, d: "MEDIUM", q: "Who hit the famous last-ball boundary to win IPL 2023 for CSK?", o: ["MS Dhoni", "Ravindra Jadeja", "Shivam Dube", "Ambati Rayudu"], a: 1 },
  { id: 43, d: "MEDIUM", q: "Which team won the inaugural World Test Championship (2021)?", o: ["India", "Australia", "New Zealand", "England"], a: 2 },
  { id: 44, d: "MEDIUM", q: "Who is the fastest bowler to 100 ODI wickets among these?", o: ["Rashid Khan", "Mitchell Starc", "Saqlain Mushtaq", "Mohammed Shami"], a: 0 },
  { id: 45, d: "MEDIUM", q: "Which Indian scored a triple century in Test cricket twice?", o: ["Sachin Tendulkar", "Virender Sehwag", "Karun Nair", "Rahul Dravid"], a: 1 },
  { id: 46, d: "MEDIUM", q: "Who was captain of Sunrisers Hyderabad when they won IPL 2016?", o: ["Kane Williamson", "David Warner", "Shikhar Dhawan", "Pat Cummins"], a: 1 },
  { id: 47, d: "MEDIUM", q: "Which team did India beat in the 2025 Champions Trophy Final?", o: ["Australia", "South Africa", "New Zealand", "England"], a: 2 },
  { id: 48, d: "MEDIUM", q: "Who scored 201* against Afghanistan in the 2023 ODI World Cup?", o: ["David Warner", "Travis Head", "Glenn Maxwell", "Mitchell Marsh"], a: 2 },
  { id: 49, d: "MEDIUM", q: "Which bowler has taken 3 hat-tricks in the IPL?", o: ["Yuvraj Singh", "Amit Mishra", "Sunil Narine", "Lasith Malinga"], a: 1 },
  { id: 50, d: "MEDIUM", q: "Who was the first Indian to score an IPL century?", o: ["Yusuf Pathan", "Manish Pandey", "Virender Sehwag", "Suresh Raina"], a: 1 },
  { id: 51, d: "MEDIUM", q: "Which team holds the lowest total in IPL history (49)?", o: ["RCB", "KKR", "DC", "RR"], a: 0 },
  { id: 52, d: "MEDIUM", q: "Who won the Golden Bat (most runs) in the 2023 ODI World Cup?", o: ["Rohit Sharma", "Virat Kohli", "Quinton de Kock", "Rachin Ravindra"], a: 1 },
  { id: 53, d: "MEDIUM", q: "Which bowler took 4 wickets in 4 balls in the 2007 ODI World Cup?", o: ["Brett Lee", "Lasith Malinga", "Glenn McGrath", "Shaun Tait"], a: 1 },
  { id: 54, d: "MEDIUM", q: "Who was the Player of the Match in the 2019 ODI World Cup Final?", o: ["Jos Buttler", "Ben Stokes", "Jofra Archer", "Kane Williamson"], a: 1 },
  { id: 55, d: "MEDIUM", q: "Which team did Mumbai Indians beat by 1 run in the IPL 2019 Final?", o: ["Rising Pune Supergiant", "CSK", "DC", "SRH"], a: 1 },
  { id: 56, d: "MEDIUM", q: "Who has the most catches as an outfielder in Test cricket?", o: ["Mahela Jayawardene", "Rahul Dravid", "Joe Root", "Jacques Kallis"], a: 2 },
  { id: 57, d: "MEDIUM", q: "Which country did India beat by 96 runs in the 2026 T20 WC Final?", o: ["Australia", "England", "New Zealand", "South Africa"], a: 2 },
  { id: 58, d: "MEDIUM", q: "Who was the first bowler to take 500 wickets in Test cricket?", o: ["Shane Warne", "Courtney Walsh", "Kapil Dev", "Muttiah Muralitharan"], a: 1 },
  { id: 59, d: "MEDIUM", q: "Which player scored 37 runs in a single IPL over off Harshal Patel?", o: ["Chris Gayle", "Ravindra Jadeja", "Pat Cummins", "Suresh Raina"], a: 1 },
  { id: 60, d: "MEDIUM", q: "Who captained England to their first Men's ODI World Cup in 2019?", o: ["Jos Buttler", "Joe Root", "Eoin Morgan", "Alastair Cook"], a: 2 },
  { id: 61, d: "MEDIUM", q: "Which player has won the most IPL titles as a player (6)?", o: ["MS Dhoni", "Rohit Sharma", "Ambati Rayudu", "Both Rohit & Rayudu"], a: 3 },
  { id: 62, d: "MEDIUM", q: "Who took the iconic catch of David Miller in the 2024 T20 WC Final?", o: ["Axar Patel", "Ravindra Jadeja", "Suryakumar Yadav", "Hardik Pandya"], a: 2 },
  { id: 63, d: "MEDIUM", q: "Which bowler won back-to-back Purple Caps in 2016 and 2017?", o: ["Dwayne Bravo", "Bhuvneshwar Kumar", "Jasprit Bumrah", "Lasith Malinga"], a: 1 },
  { id: 64, d: "MEDIUM", q: "Who scored 890 runs in IPL 2023 to win the Orange Cap?", o: ["Faf du Plessis", "Shubman Gill", "Virat Kohli", "Devon Conway"], a: 1 },
  { id: 65, d: "MEDIUM", q: "Which country won the 1992 ODI World Cup?", o: ["England", "Pakistan", "Australia", "New Zealand"], a: 1 },
  { id: 66, d: "MEDIUM", q: "Who is the only player to score 10,000+ runs and take 250+ wickets in both Tests & ODIs?", o: ["Sanath Jayasuriya", "Jacques Kallis", "Shahid Afridi", "Shakib Al Hasan"], a: 1 },
  { id: 67, d: "MEDIUM", q: "Which team won the 2023 World Test Championship Final?", o: ["India", "Australia", "England", "South Africa"], a: 1 },
  { id: 68, d: "MEDIUM", q: "Who hit 5 sixes in the final over of an IPL match against Yash Dayal?", o: ["Rahul Tewatia", "Rinku Singh", "Andre Russell", "MS Dhoni"], a: 1 },
  { id: 69, d: "MEDIUM", q: "Which batter scored the fastest 50 in IPL history (13 balls)?", o: ["KL Rahul", "Pat Cummins", "Yashasvi Jaiswal", "Nicholas Pooran"], a: 2 },
  { id: 70, d: "MEDIUM", q: "Who was the first bowler to take a hat-trick in IPL history?", o: ["Lakshmipathy Balaji", "Amit Mishra", "Makhaya Ntini", "Yuvraj Singh"], a: 0 },

  // CLUTCH (Death Overs: 30)
  { id: 71, d: "CLUTCH", q: "Who was the ONLY Indian to take a hat-trick in the 2009 IPL season?", o: ["Yuvraj Singh", "Rohit Sharma", "Both Yuvraj & Rohit", "Amit Mishra"], a: 2 },
  { id: 72, d: "CLUTCH", q: "Who bowled the very first ball in IPL history?", o: ["Zaheer Khan", "Praveen Kumar", "Ishant Sharma", "Ashok Dinda"], a: 1 },
  { id: 73, d: "CLUTCH", q: "Which bowler dismissed Sachin Tendulkar in his final Test innings?", o: ["Darren Sammy", "Narsingh Deonarine", "Shane Shillingford", "Kemar Roach"], a: 1 },
  { id: 74, d: "CLUTCH", q: "Who was Player of the Match in the IPL 2012 Final?", o: ["Gautam Gambhir", "Manvinder Bisla", "Jacques Kallis", "Sunil Narine"], a: 1 },
  { id: 75, d: "CLUTCH", q: "Which cricketer played for BOTH India and England in Test cricket?", o: ["Nawab of Pataudi Sr.", "Ranjitsinhji", "Duleepsinhji", "Samit Patel"], a: 0 },
  { id: 76, d: "CLUTCH", q: "Who was the first batter to be given out 'Handled the Ball' in IPL? (Trick: None — who was first 'Obstructing the Field'?)", o: ["Yusuf Pathan", "Amit Mishra", "Ravindra Jadeja", "MS Dhoni"], a: 0 },
  { id: 77, d: "CLUTCH", q: "Which bowler took 10 wickets in a Test innings against India in Mumbai (2021)?", o: ["Nathan Lyon", "Ajaz Patel", "Jack Leach", "Keshav Maharaj"], a: 1 },
  { id: 78, d: "CLUTCH", q: "Who scored the first-ever century in Men's T20I cricket?", o: ["Brendon McCullum", "Chris Gayle", "Suresh Raina", "Aaron Finch"], a: 1 },
  { id: 79, d: "CLUTCH", q: "Which team did Rising Pune Supergiant lose to by 1 run in the IPL 2017 Final?", o: ["CSK", "MI", "KKR", "SRH"], a: 1 },
  { id: 80, d: "CLUTCH", q: "Who is the only bowler to defend 6 runs or fewer in the last over of an IPL Final?", o: ["Lasith Malinga", "Mitchell Johnson", "Jasprit Bumrah", "RP Singh"], a: 1 },
  { id: 81, d: "CLUTCH", q: "Which batter holds the record for the slowest Test fifty by balls (227 balls)?", o: ["Trevor Bailey", "Geoff Boycott", "Hanif Mohammad", "Cheteshwar Pujara"], a: 0 },
  { id: 82, d: "CLUTCH", q: "Who was the first player to hit a six in IPL history?", o: ["Sourav Ganguly", "Brendon McCullum", "Chris Gayle", "Ricky Ponting"], a: 1 },
  { id: 83, d: "CLUTCH", q: "Which bowler has taken the most wickets in ODI World Cup history (71)?", o: ["Muttiah Muralitharan", "Mitchell Starc", "Glenn McGrath", "Wasim Akram"], a: 2 },
  { id: 84, d: "CLUTCH", q: "Who scored a century on Test debut AND in his final Test?", o: ["Greg Chappell", "Alastair Cook", "Mohammad Azharuddin", "All three"], a: 3 },
  { id: 85, d: "CLUTCH", q: "Which franchise did Glenn Maxwell play for in his first IPL season (2012)?", o: ["Mumbai Indians", "Delhi Daredevils", "Kings XI Punjab", "RCB"], a: 1 },
  { id: 86, d: "CLUTCH", q: "Who took 8/19 — the best bowling figures in ODI history?", o: ["Glenn McGrath", "Chaminda Vaas", "Shahid Afridi", "Muttiah Muralitharan"], a: 1 },
  { id: 87, d: "CLUTCH", q: "Which team won the 2002 ICC Champions Trophy?", o: ["India", "Sri Lanka", "Shared (IND & SL)", "Australia"], a: 2 },
  { id: 88, d: "CLUTCH", q: "Who was the first Indian to score a T20I century?", o: ["Rohit Sharma", "Suresh Raina", "KL Rahul", "Virat Kohli"], a: 1 },
  { id: 89, d: "CLUTCH", q: "Which player has scored the most ducks in IPL history?", o: ["Harbhajan Singh", "Glenn Maxwell", "Dinesh Karthik", "Piyush Chawla"], a: 1 },
  { id: 90, d: "CLUTCH", q: "Who captained Deccan Chargers to the IPL 2009 title?", o: ["VVS Laxman", "Adam Gilchrist", "Rohit Sharma", "Andrew Symonds"], a: 1 },
  { id: 91, d: "CLUTCH", q: "Which bowler dismissed Virat Kohli for his first-ever IPL wicket?", o: ["Ashok Dinda", "Ishant Sharma", "Ajit Agarkar", "Murali Kartik"], a: 0 },
  { id: 92, d: "CLUTCH", q: "Who is the only player to win Player of the Match in an IPL Final on the losing side?", o: ["Yusuf Pathan", "Wriddhiman Saha", "Anil Kumble", "Shane Watson"], a: 2 },
  { id: 93, d: "CLUTCH", q: "Which country won the 1998 ICC KnockOut (first Champions Trophy)?", o: ["Australia", "South Africa", "West Indies", "India"], a: 1 },
  { id: 94, d: "CLUTCH", q: "Who hit 114* in the IPL 2014 Final for KXIP?", o: ["Glenn Maxwell", "Wriddhiman Saha", "Virender Sehwag", "David Miller"], a: 1 },
  { id: 95, d: "CLUTCH", q: "Which bowler has bowled the most dot balls in IPL history?", o: ["Sunil Narine", "Bhuvneshwar Kumar", "R Ashwin", "Lasith Malinga"], a: 1 },
  { id: 96, d: "CLUTCH", q: "Who was the first overseas player to score 5,000 IPL runs?", o: ["Chris Gayle", "AB de Villiers", "David Warner", "Shane Watson"], a: 2 },
  { id: 97, d: "CLUTCH", q: "Which stadium hosted the first-ever Day-Night Test match in 2015?", o: ["MCG", "Adelaide Oval", "Eden Gardens", "Lord's"], a: 1 },
  { id: 98, d: "CLUTCH", q: "Who scored 141* for RCB vs MI in IPL 2011?", o: ["Chris Gayle", "AB de Villiers", "Virat Kohli", "Tillakaratne Dilshan"], a: 0 },
  { id: 99, d: "CLUTCH", q: "Which team was bowled out for 36 by Australia in Adelaide (2020)?", o: ["England", "India", "New Zealand", "South Africa"], a: 1 },
  { id: 100, d: "CLUTCH", q: "Who was the youngest player to score an IPL century?", o: ["Rishabh Pant", "Manish Pandey", "Devdutt Padikkal", "Vaibhav Suryavanshi"], a: 3 }
];

function ballMeta(ball) {
  if (ball <= 3) return { phase: "POWERPLAY", diff: "EASY", runs: 4, icon: "🟢" };
  if (ball <= 7) return { phase: "MIDDLE OVERS", diff: "MEDIUM", runs: 6, icon: "🟡" };
  return { phase: "DEATH OVERS", diff: "CLUTCH", runs: 8, icon: "🔴" };
}

function buildBallPlan() {
  // 4 Trivia + 3 Stat Duels + 3 Mini Journeys, shuffled across 10 balls
  const arr = ["TRIVIA", "TRIVIA", "TRIVIA", "TRIVIA", "HILO", "HILO", "HILO", "JOURNEY", "JOURNEY", "JOURNEY"];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildHiloBall(diff) {
  const band = diff === "CLUTCH" ? [0.005, 0.10] : diff === "MEDIUM" ? [0.10, 0.22] : [0.22, 0.40];
  const cats = [...CATS].sort(() => Math.random() - 0.5);
  for (const cat of cats) {
    const valid = HILO_PLAYERS.map((p, i) => ({ i, v: p.s[cat.id] })).filter((x) => x.v > 0);
    const pairs = [];
    for (let a = 0; a < valid.length; a++) {
      for (let b = a + 1; b < valid.length; b++) {
        const v1 = valid[a].v, v2 = valid[b].v;
        if (v1 === v2) continue;
        const pct = Math.abs(v1 - v2) / Math.max(v1, v2);
        if (pct >= band[0] && pct <= band[1]) pairs.push([valid[a].i, valid[b].i]);
      }
    }
    if (pairs.length) {
      const [i1, i2] = pairs[Math.floor(Math.random() * pairs.length)];
      const p1 = HILO_PLAYERS[i1], p2 = HILO_PLAYERS[i2];
      const v1 = p1.s[cat.id], v2 = p2.s[cat.id];
      return {
        type: "STAT DUEL",
        q: `Who has more <b>${cat.label}</b>?`,
        o: [p1.n, p2.n],
        a: v1 > v2 ? 0 : 1,
        note: `${p1.n}: ${v1.toLocaleString()}  vs  ${p2.n}: ${v2.toLocaleString()}`
      };
    }
  }
  return { type: "STAT DUEL", q: "Who has more <b>IPL CAREER SIXES</b>?", o: ["Rohit Sharma", "Virat Kohli"], a: 0, note: "Rohit: 323 vs Kohli: 316" };
}

function buildJourneyBall(diff) {
  cons
