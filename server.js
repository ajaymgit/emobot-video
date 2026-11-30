const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const HQ_KEY = "emo1234";
const TMP_FW = "/tmp/firmware.bin";
const REPO_FW = path.join(__dirname, "fw", "EmoBot_v2.ino.bin");
const viewers = new Set();
const hqViewers = new Set();
let emoSocket = null;
let lastState = { emote: "unknown", wifi: false, logs: [] };
const cmdQueue = [];
const twoWayLogs = [];
let frameCounter = 0;
let lastSeenEmoLog = "";
const auditState = {
  sent: 0,
  acked: 0,
  rttMs: null,
  avgRttMs: null,
  lastPingAt: 0,
  lastAckAt: 0,
  hw: null
};

function addTwoWayLog(dir, msg) {
  const ts = new Date().toISOString().slice(11, 19);
  twoWayLogs.push(`[${ts} UTC] [${dir}] ${msg}`);
  if (twoWayLogs.length > 60) twoWayLogs.shift();
}

function getAuditSnapshot() {
  const now = Date.now();
  const ageMs = auditState.lastAckAt ? (now - auditState.lastAckAt) : null;
  const wsUp = !!(emoSocket && emoSocket.readyState === 1);
  const status = !wsUp ? "OFFLINE" : (ageMs !== null && ageMs < 15000 ? "TWO-WAY OK" : "STALE");
  const ackPct = auditState.sent > 0 ? Math.min(100, Math.round((auditState.acked / auditState.sent) * 100)) : 0;
  return {
    status,
    wsOnline: wsUp,
    sent: auditState.sent,
    acked: auditState.acked,
    ackPct,
    rttMs: auditState.rttMs,
    avgRttMs: auditState.avgRttMs,
    lastSeenSec: ageMs !== null ? Math.round(ageMs / 1000) : null,
    hw: auditState.hw
  };
}

const HTML_DASH = `<!DOCTYPE html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EMO Bot v2 — Render Command Center</title>
<style>
:root{--bg:#070a11;--card:#0f1523;--card2:#141c2f;--bdr:#212e4a;--txt:#e6edf7;--mut:#8b9dc3;--acc:#38bdf8;--ok:#22c55e;--warn:#f59e0b}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(1200px 600px at 20% -10%,#13203d 0%,var(--bg) 55%);color:var(--txt);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:16px}
.wrap{max-width:1120px;margin:auto}
header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px;background:var(--card);border:1px solid var(--bdr);border-radius:16px;margin-bottom:14px}
.brand{display:flex;align-items:center;gap:10px}
.dot{width:10px;height:10px;border-radius:50%;background:var(--warn);box-shadow:0 0 10px var(--warn)}
.dot.on{background:var(--ok);box-shadow:0 0 10px var(--ok)}
h1{font-size:18px;margin:0}
.sub{font-size:12px;color:var(--mut)}
nav{display:flex;gap:8px;flex-wrap:wrap}
nav a,button{font-family:inherit;font-size:12.5px;font-weight:600;border-radius:10px;padding:8px 12px;cursor:pointer;text-decoration:none;border:1px solid var(--bdr);background:var(--card2);color:var(--txt);transition:.15s}
button:hover,nav a:hover{border-color:var(--acc);transform:translateY(-1px)}
button.pri{background:linear-gradient(135deg,#0284c7,#4f46e5);border:none;color:#fff}
button.ok{background:#15803d;border:none;color:#fff}
button.warn{background:#b45309;border:none;color:#fff}
.auditCard{background:var(--card);border:1px solid var(--bdr);border-radius:16px;padding:12px 16px;margin-bottom:14px}
.auditTop{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px}
.auditBadge{font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:99px;background:#3f1d1d;color:#fca5a5;border:1px solid #7f1d1d}
.auditBadge.ok{background:#143321;color:#86efac;border-color:#166534}
.auditBadge.stale{background:#3b2606;color:#fcd34d;border-color:#92400e}
.auditMetrics{display:flex;flex-wrap:wrap;gap:14px;font-size:12.5px;color:#cbd5e1;align-items:center}
.auditMetrics b{color:var(--acc)}
.pills{display:flex;flex-wrap:wrap;gap:6px}
.pill{font-size:11.5px;padding:4px 9px;border-radius:8px;background:var(--card2);border:1px solid var(--bdr);color:#cbd5e1}
.pill.good{border-color:#166534;color:#86efac}
.pill.bad{border-color:#7f1d1d;color:#fca5a5}
.stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:8px;margin-bottom:14px}
.stat{background:var(--card);border:1px solid var(--bdr);border-radius:12px;padding:10px 12px}
.stat .k{font-size:11px;color:var(--mut);text-transform:uppercase;letter-spacing:.5px}
.stat .v{font-size:15px;font-weight:700;margin-top:2px;color:var(--acc)}
.grid{display:grid;grid-template-columns:1.25fr 1fr;gap:14px}
@media(max-width:860px){.grid{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--bdr);border-radius:16px;padding:14px 16px;margin-bottom:14px}
.card h3{margin:0 0 10px;font-size:14px;color:#cbd5e1;display:flex;justify-content:space-between;align-items:center}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}
input{background:#090d17;border:1px solid var(--bdr);color:var(--txt);padding:9px 11px;border-radius:10px;font-size:13px;outline:none}
input:focus{border-color:var(--acc)}
.grow{flex:1;min-width:160px}
.camBox{background:#060910;border:1px solid var(--bdr);border-radius:12px;overflow:hidden;min-height:220px;display:flex;align-items:center;justify-content:center}
.camBox img{width:100%;max-height:300px;object-fit:contain;display:block}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.tabs button.act{background:var(--acc);color:#06101d;border-color:var(--acc)}
.btns{display:flex;gap:6px;flex-wrap:wrap}
.btns button{font-size:12px;padding:7px 10px}
.cmdList{max-height:360px;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px}
.cmdItem{background:var(--card2);border:1px solid var(--bdr);border-radius:10px;padding:9px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.cmdItem b{font-size:12px;color:var(--acc);display:block}
.cmdItem span{font-size:11px;color:var(--mut)}
.cmdItem button{padding:5px 9px;font-size:11px}
pre{background:#05080f;border:1px solid var(--bdr);border-radius:12px;padding:12px;font-size:11.5px;line-height:1.45;overflow:auto;max-height:240px;margin:0;color:#93c5fd}
label.sl{display:flex;justify-content:space-between;font-size:12px;color:var(--mut);margin:6px 0 4px}
input[type=range]{width:100%;padding:0}
.pwrap{margin-top:8px}.pmeta{display:flex;justify-content:space-between;font-size:11.5px;color:var(--mut);margin-bottom:4px}.pbar{height:7px;background:#090d17;border:1px solid var(--bdr);border-radius:99px;overflow:hidden}.pfill{height:100%;width:0%;background:linear-gradient(90deg,#0284c7,#38bdf8,#22c55e);transition:width .22s ease}.pwrap.hide{display:none}
.toast{position:fixed;bottom:16px;right:16px;background:#0284c7;color:#fff;padding:10px 14px;border-radius:10px;font-size:12.5px;font-weight:600;opacity:0;transition:.2s;pointer-events:none}
.toast.show{opacity:1}
</style></head><body>
<div class="wrap">
  <header>
    <div class="brand"><div id="dot" class="dot"></div><div><h1>EMO Bot v2 — Live Command Center</h1><div class="sub" id="sub">Connecting to Render...</div></div></div>
    <nav>
      <a href="/video" target="_blank">Full Video</a>
      <a href="/hq" target="_blank">Private HQ</a>
      <a href="/logs" target="_blank">Serial Logs</a>
      <a href="/two_way_logs" target="_blank">Two-Way Logs</a>
      <a href="/audit" target="_blank">Audit JSON</a>
      <button class="pri" onclick="send('CMD:AUDIT')">Audit</button>
    </nav>
  </header>

  <div id="gProc" class="auditCard" style="padding:10px 16px">
    <div class="pmeta"><span id="gProcTxt">Ready — idle</span><span id="gProcPct">0%</span></div>
    <div class="pbar"><div id="gProcFill" class="pfill"></div></div>
  </div>

  <div class="auditCard">
    <div class="auditTop">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <strong style="font-size:13.5px">Two-Way Continuous Audit (5s Heartbeat)</strong>
        <span id="aBadge" class="auditBadge">OFFLINE</span>
      </div>
      <div class="auditMetrics">
        <span>RTT: <b id="aRtt">-</b></span>
        <span>Ack: <b id="aAck">-</b></span>
        <span>Last Seen: <b id="aSeen">-</b></span>
        <button onclick="pingNow()">Ping Now</button>
      </div>
    </div>
    <div class="pills" id="aPills"></div>
  </div>

  <div class="stats" id="stats"></div>

  <div class="grid">
    <div>
      <div class="card">
        <h3><span>Speech, AI &amp; Direct Input</span><span class="sub">Real-Time WebSocket</span></h3>
        <div class="row"><input id="say" class="grow" placeholder="Type anything for Emo to speak..."><button class="pri" onclick="send('CMD:SAY:'+v('say'))">Say</button></div>
        <div class="row"><input id="ask" class="grow" placeholder="Ask Gemini / Groq AI or type CMD:..."><button class="pri" onclick="let x=v('ask');send(x.startsWith('CMD:')?x:'CMD:ASK:'+x)">Ask AI</button></div>
        <div class="row" style="margin-bottom:0">
          <input id="remMin" style="width:76px" type="number" value="10" min="1">
          <input id="remTxt" class="grow" placeholder="Reminder text (e.g. Drink water)">
          <button onclick="send('CMD:REMIND:'+v('remMin')+'|'+v('remTxt'))">Remind</button>
          <input id="alm" style="width:92px" value="07:30">
          <button onclick="send('CMD:ALARM:'+v('alm'))">Set Alarm</button>
        </div>
        <div id="aiProc" class="pwrap hide"><div class="pmeta"><span id="aiProcTxt">Working...</span><span id="aiProcPct">0%</span></div><div class="pbar"><div id="aiProcFill" class="pfill"></div></div></div>
      </div>

      <div class="card">
        <h3><span>Love Note &amp; Long-Distance (India &harr; Georgia)</span><span id="noteSt" class="sub">No unread note</span></h3>
        <div class="row"><input id="noteTxt" class="grow" placeholder="Send a Love Note (shows envelope on OLED, speaks when tapped)..."><button class="pri" onclick="send('CMD:NOTE:'+v('noteTxt'))">Send Note</button></div>
        <div class="btns">
          <button onclick="send('CMD:MISS_PING')">Thinking of You</button>
          <button onclick="send('CMD:NOTE_READ')">Read Note</button>
          <button onclick="send('CMD:NOTE_CLEAR')">Clear Note</button>
          <button onclick="send('CMD:DUAL_CLOCK')">Dual Clock (GEO/IND)</button>
          <button onclick="send('CMD:GEO_WEATHER')">Georgia Weather</button>
          <button onclick="send('CMD:AFFIRM')">Affirmation</button>
        </div>
        <div id="noteProc" class="pwrap hide"><div class="pmeta"><span id="noteProcTxt">Sending...</span><span id="noteProcPct">0%</span></div><div class="pbar"><div id="noteProcFill" class="pfill"></div></div></div>
      </div>

      <div class="card">
        <h3><span>Quick Controls</span></h3>
        <div class="tabs" id="qTabs"></div>
        <div class="btns" id="qBtns"></div>
      </div>

      <div class="card">
        <h3><span>Hardware Sliders</span></h3>
        <label class="sl"><span>Neck Servo Angle</span><span id="sv">90&deg;</span></label>
        <div class="row" style="align-items:center">
          <input type="range" class="grow" min="30" max="150" value="90" oninput="el('sv').textContent=this.value+'°'" onchange="send('CMD:SERVO:'+this.value)">
          <button onclick="send('CMD:SERVO_ON')">On</button><button onclick="send('CMD:SERVO_OFF')">Off</button>
        </div>
        <label class="sl"><span>Speaker Volume</span><span id="vv">40%</span></label>
        <input type="range" min="10" max="100" value="40" oninput="el('vv').textContent=this.value+'%'" onchange="send('CMD:VOL:'+this.value)">
      </div>

      <div class="card">
        <h3><span>Remote Wi-Fi OTA Update (No USB)</span><span id="otaSt" class="sub">Upload .bin &rarr; Auto-Flash</span></h3>
        <div class="row" style="align-items:center">
          <input id="otaFile" type="file" accept=".bin" class="grow">
          <button class="pri" onclick="uploadOta()">Upload &amp; Flash</button>
        </div>
        <div id="otaProc" class="pwrap hide"><div class="pmeta"><span id="otaProcTxt">Uploading...</span><span id="otaProcPct">0%</span></div><div class="pbar"><div id="otaProcFill" class="pfill"></div></div></div>
      </div>
    </div>

    <div>
      <div class="card">
        <h3><span>Live OV2640 MJPEG Video</span>
          <span class="btns">
            <button class="ok" onclick="startCam('normal')">Start Video</button>
            <button class="warn" onclick="startCam('hq')">Start HQ</button>
            <button onclick="stopCam()">Stop</button>
          </span>
        </h3>
        <div class="camBox"><img id="camImg" alt="Click Start Video or Start HQ"></div>
        <div id="camProc" class="pwrap hide"><div class="pmeta"><span id="camProcTxt">Connecting stream...</span><span id="camProcPct">0%</span></div><div class="pbar"><div id="camProcFill" class="pfill"></div></div></div>
        <div class="sub" style="margin-top:8px">Stealth mode: OLED, RGB &amp; speaker turn off while streaming.</div>
      </div>

      <div class="card">
        <h3><span>Two-Way Audit Logs (Render &harr; Emo)</span><a href="/two_way_logs" target="_blank" style="font-size:12px;color:var(--acc);text-decoration:none">Raw</a></h3>
        <pre id="twLogs">Waiting for two-way traffic...</pre>
      </div>

      <div class="card">
        <h3><span>Live Serial Logs</span><button onclick="poll()">Refresh</button></h3>
        <pre id="logs">Waiting for Emo...</pre>
      </div>

      <div class="card">
        <h3><span>Raw State JSON</span></h3>
        <pre id="st">Loading...</pre>
      </div>
    </div>
  </div>

  <div class="card">
    <h3><span>176 Emotes Browser</span><input id="eSearch" style="width:240px" placeholder="Search 176 emotes..." oninput="renderEmotes()"></h3>
    <div class="tabs" id="eTabs"></div>
    <div class="btns" id="eGrid" style="max-height:220px;overflow-y:auto"></div>
  </div>

  <div class="card">
    <h3><span>All Commands Directory (80+ Commands)</span><input id="cSearch" style="width:240px" placeholder="Filter commands..." oninput="renderCmds()"></h3>
    <div class="tabs" id="cTabs"></div>
    <div class="cmdList" id="cmdList"></div>
  </div>
</div>
<div id="toast" class="toast"></div>

<script>
const HQ_KEY = "${HQ_KEY}";
const el = id => document.getElementById(id);
const v = id => el(id).value.trim();
const esc = s => String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
function toast(m){const t=el('toast');t.textContent=m;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),1800);}

const QUICK = {
  "Core": [["Wake","CMD:WAKE"],["Sleep","CMD:SLEEP"],["Pet","CMD:PET"],["Keep Awake","CMD:KEEP_AWAKE"],["Dance","CMD:DANCE"],["Random Emote","CMD:RANDOM_EMOTE"],["Cool","CMD:COOL"],["Party","CMD:PARTY"],["Love","CMD:LOVE_NOTE"],["Shy","CMD:SHY"],["Dramatic","CMD:DRAMATIC"],["Good Bot","CMD:GOOD_BOT"]],
  "Assistant": [["Daily Brief","CMD:DAILY_BRIEF"],["Time","CMD:TIME"],["Date","CMD:DATE"],["Weather","CMD:WEATHER"],["Quote","CMD:QUOTE"],["Joke","CMD:JOKE"],["Fact","CMD:FACT"],["Fortune","CMD:FORTUNE"],["Roast","CMD:ROAST"],["Compliment","CMD:COMPLIMENT"],["Decide","CMD:DECIDE"],["8-Ball","CMD:8BALL"]],
  "Health": [["+1 Water","CMD:WATER_LOG"],["+1 Meds","CMD:PILL_LOG"],["Stats","CMD:STATS"],["Streak","CMD:STREAK"],["Bond","CMD:BOND"],["25m Focus","CMD:POMODORO_START"],["45m Study","CMD:STUDY_45"],["Stop Focus","CMD:POMODORO_STOP"],["Eye Break","CMD:EYE_BREAK"],["Stretch","CMD:STRETCH"],["Posture","CMD:POSTURE"],["Breathe","CMD:BREATHE"]],
  "Games": [["Flappy","CMD:GAME_FLAPPY"],["Dino","CMD:GAME_DINO"],["Reaction","CMD:GAME_REACT"],["Slots","CMD:SLOTS"],["TicTacToe","CMD:GAME_TTT"],["Quick Draw","CMD:BANG"],["RPS","CMD:GAME_RPS"],["Coin","CMD:COIN"],["Dice","CMD:DICE"],["1-100","CMD:PICK_NUM"],["Story","CMD:STORY"],["Heartbeat","CMD:HEARTBEAT"]],
  "Hardware": [["Nightlight","CMD:LIGHT"],["Guard Mode","CMD:GUARD"],["Quiet / DND","CMD:QUIET"],["Unmute","CMD:UNMUTE"],["Voice: Robo","CMD:VOICE:robo"],["Voice: Hyper","CMD:VOICE:hyper"],["Voice: Cute","CMD:VOICE:cute"],["Voice: Deep","CMD:VOICE:deep"],["Voice: Human","CMD:VOICE:normal"],["Beat Dance","CMD:BEAT_DANCE"],["Rain Sound","CMD:RAIN_SOUND"],["Noise Off","CMD:NOISE_OFF"],["Carry Mode","CMD:CARRY"],["Screensaver","CMD:SCREENSAVER"],["Gestures","CMD:GESTURE_ON"],["Mood Mirror","CMD:MOOD_MIRROR"],["Fit Check","CMD:CHECK_FIT"],["Find Phone","CMD:FIND_PHONE"],["OLED Reset","CMD:OLED_RESET"],["OTA Update","CMD:OTA_CHECK"]]
};

const ALL_CMDS = [
  ["Core","CMD:WAKE","Wake up Emo & OLED"],["Core","CMD:SLEEP","Put Emo to sleep"],["Core","CMD:KEEP_AWAKE","Toggle 60s auto-sleep"],
  ["Core","CMD:PET","Pet Emo (+affection)"],["Core","CMD:DANCE","Dance with servo & RGB"],["Core","CMD:RANDOM_EMOTE","Play random emote (152)"],
  ["Core","CMD:EMOTE:cat","Show specific emote"],["Core","CMD:SAY:Hello!","Speak custom text"],["Core","CMD:ASK:How are you?","Ask Gemini / Groq AI"],
  ["Core","CMD:GOOD_MORNING","Morning greeting"],["Core","CMD:GOOD_NIGHT","Bedtime greeting"],["Core","CMD:LOVE_NOTE","Send love emote"],
  ["Core","CMD:NOTE:Missing you!","Send persistent OLED love note"],["Core","CMD:NOTE_READ","Speak saved love note"],["Core","CMD:NOTE_CLEAR","Clear saved love note"],
  ["Core","CMD:MISS_PING","Heartbeat + Thinking of you!"],["Core","CMD:AFFIRM","Warm daily affirmation"],
  ["Core","CMD:COOL","Cool shades mode"],["Core","CMD:STARRY","Starry eyes"],["Core","CMD:PARTY","Party celebration"],
  ["Core","CMD:LAUGH","Laugh animation"],["Core","CMD:SHY","Blush & shy reaction"],["Core","CMD:MUSIC","Music headphones"],
  ["Core","CMD:GHOST","Spooky ghost"],["Core","CMD:COFFEE","Coffee break"],["Core","CMD:CAT","Cat meow"],["Core","CMD:GLITCH","Glitch effect"],
  ["Core","CMD:MISS_YOU","Miss you hug"],["Core","CMD:MOTIVATE","Pep talk"],["Core","CMD:GOOD_BOT","Praise Emo"],["Core","CMD:DRAMATIC","Dramatic gasp"],
  ["Assistant","CMD:DAILY_BRIEF","Time + live weather"],["Assistant","CMD:TIME","Speak current time"],["Assistant","CMD:DATE","Speak today date"],
  ["Assistant","CMD:DUAL_CLOCK","Georgia & India dual clock"],["Assistant","CMD:WEATHER","Live Bengaluru weather"],["Assistant","CMD:GEO_WEATHER","Live Tbilisi, Georgia weather"],["Assistant","CMD:QUOTE","Online quote of the day"],["Assistant","CMD:JOKE","Online dad joke"],
  ["Assistant","CMD:FACT","Random fun fact"],["Assistant","CMD:FORTUNE","Fortune cookie"],["Assistant","CMD:ROAST","Playful desk roast"],
  ["Assistant","CMD:COMPLIMENT","Warm compliment"],["Assistant","CMD:8BALL","Magic 8-Ball"],["Assistant","CMD:DECIDE","Help decide"],
  ["Assistant","CMD:CALC:1250/4","Quick calculator"],["Assistant","CMD:REMIND:10|Break","Set X-min reminder"],["Assistant","CMD:ALARM:07:30","Set daily alarm"],
  ["Assistant","CMD:ALARM_OFF","Disable daily alarm"],["Assistant","CMD:MEETING:5|Call","Auto-DND for meeting"],["Assistant","CMD:CLOCK","Full-screen clock"],
  ["Assistant","CMD:TIMER:60","Countdown timer (sec)"],["Assistant","CMD:STOP_TIMER","Stop timer"],["Assistant","CMD:STOPWATCH","Start stopwatch"],
  ["Assistant","CMD:STOP_STOPWATCH","Stop stopwatch"],["Assistant","CMD:WHO_AM_I","Owner info"],["Assistant","CMD:AGE","Boot count & age"],
  ["Health","CMD:POMODORO_START","25m focus session"],["Health","CMD:STUDY_45","45m deep study"],["Health","CMD:POMODORO_STOP","Stop focus"],
  ["Health","CMD:WATER_LOG","Log +1 cup water"],["Health","CMD:PILL_LOG","Log +1 medicine"],["Health","CMD:STATS","Daily water & focus"],
  ["Health","CMD:STREAK","Habit streak days"],["Health","CMD:BOND","Bond level & affection"],["Health","CMD:EYE_BREAK","20-20-20 eye check"],
  ["Health","CMD:STRETCH","Guided neck stretch"],["Health","CMD:POSTURE","Posture check"],["Health","CMD:BREATHE","Breathing guide"],
  ["Health","CMD:POSTURE_WATCH","AI slouch watcher"],["Health","CMD:RESET_STATS","Reset daily counters"],
  ["Games","CMD:GAME_FLAPPY","Play Flappy Bird"],["Games","CMD:GAME_DINO","Play Dino Runner"],["Games","CMD:GAME_REACT","Reaction speed game"],
  ["Games","CMD:SLOTS","Lucky Slots"],["Games","CMD:GAME_TTT","Start Tic-Tac-Toe"],["Games","CMD:TTT:5","Play TTT cell 1..9"],
  ["Games","CMD:BANG","Quick-draw duel"],["Games","CMD:GAME_RPS","Rock Paper Scissors"],["Games","CMD:COIN","Flip a coin"],
  ["Games","CMD:DICE","Roll a d6 dice"],["Games","CMD:PICK_NUM","Pick 1-100"],["Games","CMD:FEED","Feed Emo"],
  ["Games","CMD:ANIMAL:dog","Animal sound (dog/cat/wolf/frog/duck)"],["Games","CMD:STORY","Cozy bedtime story"],["Games","CMD:HEARTBEAT","Heartbeat pulse"],
  ["Hardware","CMD:LIGHT","Toggle RGB desk lamp"],["Hardware","CMD:MORSE:SOS","Blink & beep Morse"],["Hardware","CMD:GUARD","Motion guard alert"],
  ["Hardware","CMD:QUIET","Silent DND mode"],["Hardware","CMD:UNMUTE","Unmute speaker"],["Hardware","CMD:BEAT_DANCE","Music reactive dance"],
  ["Hardware","CMD:CLAP_MODE","Toggle clap finder"],["Hardware","CMD:RAIN_SOUND","Soft rain noise"],["Hardware","CMD:NOISE_OFF","Stop rain noise"],
  ["Hardware","CMD:CARRY","Disable shake dizziness"],["Hardware","CMD:SCREENSAVER","Ambient screensaver"],["Hardware","CMD:GESTURE_ON","AI hand gestures"],
  ["Hardware","CMD:MOOD_MIRROR","AI facial mood check"],["Hardware","CMD:CHECK_FIT","AI outfit check"],["Hardware","CMD:PHOTO","Camera flash pose"],
  ["Hardware","CMD:SERVO_ON","Enable neck servo"],["Hardware","CMD:SERVO_OFF","Disable neck servo"],["Hardware","CMD:SERVO:90","Move servo (30-150)"],
  ["Hardware","CMD:VOL:40","Set volume (10-100)"],["Hardware","CMD:FIND_PHONE","Trigger iPhone webhook"],["Hardware","CMD:OLED_RESET","Re-init OLED"],
  ["Hardware","CMD:AUDIT","Full hardware audit"],["Hardware","CMD:PING","Ping Emo"],["Hardware","CMD:WIFI_RECONNECT","Retry Wi-Fi"],
  ["Hardware","CMD:CLOUD_CAM_ON","Start stealth live video"],["Hardware","CMD:CLOUD_CAM_OFF","Stop video (restore OLED)"],["Hardware","CMD:CLOUD_HQ_ON","Start stealth 1280x1024 HQ"],
  ["Hardware","CMD:CLOUD_HQ_OFF","Stop HQ (restore OLED)"],["Hardware","CMD:OTA_CHECK","Check OTA update"]
];

const EMOTES_CATS = {
  "Core": ["idle","happy","joy","excited","sad","cry","angry","furious","surprised","shocked","sleepy","snoring","listening","speaking","thinking","curious","awkward","bored","proud","relieved","scared","stunned","peaceful","serene","dreaming","morning_sun"],
  "Love": ["love","adore","crush","kiss","hug","miss_you","shy","blush","uwu","sweet","heart_eyes","xoxo","warm","butterflies","bestie","cheer","grateful","heartbreak","smooch","wink_heart","soulmate","forever","cuddle","miss_u_more","blowing_kiss","sweetheart"],
  "Playful": ["laugh","giggle","wink","wink_left","smirk","silly","derp","dizzy","confused","sweat","nervous","sneeze","yawn","dramatic","shock_wave","eye_roll","cheeky","cringe","daydream","facepalm","mindblown","mischief","pout","sassy","side_eye","smug","teasing","whoa","oops","sparkles_max"],
  "Vibe": ["cool","sunglasses","vibing","party","disco","starry","sparkle","music","rockstar","chill","zen","confident","boss","swag","aesthetic","arcade","cyber","legend","lofi","neon","good_vibes"],
  "Char": ["cat","kitty_wink","puppy","bunny","bear","ghost","alien","robot","cyclops","ninja","pirate","angel","devil","wizard","astronaut","bot_king","detective","dragon","hero","vampire"],
  "Cozy": ["coffee","tea","pizza","hungry","yummy","full","sunny","rainy","stormy","snowy","hot","cold","cozy","rainbow","boba","burger","ramen","sunset","night_owl","midnight","fireplace","stargazing","moonlight","matcha","croissant","blossom"],
  "Work": ["focused","coding","reading","idea","trophy","gamer","glitch","matrix","loading","error","brainstorm","debugging","deploying","eureka","exam_mode","overtime"],
  "Utility": ["clock","breathe","timer","stopwatch","weather_card","battery_full","hydrate_now","posture_ok","eye_rest","meditate","dual_clock"]
};
let qCat = "Core", cCat = "All", eCat = "Love";

function renderEmotes(){
  const cats = ["All", ...Object.keys(EMOTES_CATS)];
  el('eTabs').innerHTML = cats.map(c=>'<button class="'+(c===eCat?'act':'')+'" data-c="'+esc(c)+'" onclick="eCat=this.dataset.c;renderEmotes()">'+esc(c)+'</button>').join('');
  const q = (el('eSearch').value||'').toLowerCase();
  const pool = eCat==='All' ? Object.values(EMOTES_CATS).flat() : (EMOTES_CATS[eCat]||[]);
  const list = pool.filter(n=>!q||n.includes(q));
  el('eGrid').innerHTML = list.map(n=>'<button data-c="CMD:EMOTE:'+esc(n)+'" onclick="send(this.dataset.c)">'+esc(n)+'</button>').join('');
}

function renderQuick(){
  el('qTabs').innerHTML = Object.keys(QUICK).map(c=>'<button class="'+(c===qCat?'act':'')+'" data-c="'+esc(c)+'" onclick="qCat=this.dataset.c;renderQuick()">'+esc(c)+'</button>').join('');
  el('qBtns').innerHTML = QUICK[qCat].map(b=>'<button data-c="'+esc(b[1])+'" onclick="send(this.dataset.c)">'+esc(b[0])+'</button>').join('');
}

function renderCmds(){
  const cats = ["All","Core","Assistant","Health","Games","Hardware"];
  el('cTabs').innerHTML = cats.map(c=>'<button class="'+(c===cCat?'act':'')+'" data-c="'+esc(c)+'" onclick="cCat=this.dataset.c;renderCmds()">'+esc(c)+'</button>').join('');
  const q = (el('cSearch').value||'').toLowerCase();
  const list = ALL_CMDS.filter(x=>(cCat==='All'||x[0]===cCat)&&(!q||x[1].toLowerCase().includes(q)||x[2].toLowerCase().includes(q)));
  el('cmdList').innerHTML = list.map(x=>'<div class="cmdItem"><div><b>'+esc(x[1])+'</b><span>'+esc(x[2])+'</span></div><button data-c="'+esc(x[1])+'" onclick="send(this.dataset.c)">Run</button></div>').join('');
}

function setProg(prefix, pct, txt, autoHideMs){
  const w = el(prefix); if(w) w.classList.remove('hide');
  const f = el(prefix+'Fill'), p = el(prefix+'Pct'), t = el(prefix+'Txt');
  const c = Math.max(0, Math.min(100, Math.round(pct)));
  if(f) f.style.width = c + '%';
  if(p) p.textContent = c + '%';
  if(t && txt!=null) t.textContent = txt;
  if(autoHideMs && w){
    clearTimeout(w._tmr);
    w._tmr = setTimeout(()=>{ if(prefix!=='gProc') w.classList.add('hide'); }, autoHideMs);
  }
}

async function send(c){
  if(!c) return;
  const isAi = c.startsWith('CMD:SAY:') || c.startsWith('CMD:ASK:') || c.startsWith('CMD:REMIND:') || c.startsWith('CMD:ALARM:');
  const isNote = c.startsWith('CMD:NOTE') || c==='CMD:MISS_PING' || c==='CMD:DUAL_CLOCK' || c==='CMD:GEO_WEATHER' || c==='CMD:AFFIRM';
  setProg('gProc', 30, 'Sending ' + c.slice(0,32) + '...');
  if(isAi) setProg('aiProc', 35, 'Sending to Emo...');
  if(isNote) setProg('noteProc', 35, 'Sending across India ↔ Georgia...');
  try{
    await fetch('/cmd?c='+encodeURIComponent(c));
    setProg('gProc', 75, 'Delivered to Emo: ' + c.slice(0,32));
    if(isAi) setProg('aiProc', 80, 'Emo processing...');
    if(isNote) setProg('noteProc', 80, 'Delivered to Emo...');
    setTimeout(()=>{ setProg('gProc', 100, 'Completed: ' + c.slice(0,32)); if(isAi) setProg('aiProc', 100, 'Done!', 2200); if(isNote) setProg('noteProc', 100, 'Done!', 2200); }, 450);
    toast('Sent: '+c);
  }catch(e){
    setProg('gProc', 0, 'Failed: '+c);
  }
}

async function pingNow(){
  setProg('gProc', 40, 'Pinging Emo...');
  await fetch('/ping',{cache:'no-store'});
  toast('Sent silent heartbeat ping');
  setTimeout(()=>{ poll(); setProg('gProc', 100, 'Heartbeat ping complete'); }, 450);
}

let otaPhase = 'idle', otaSawOffline = false, otaStartedAt = 0, otaStartUptime = null, lastUptimeSeen = null;
function uploadOta(){
  const f = el('otaFile').files[0];
  if(!f){ toast('Pick EmoBot_v2.ino.bin first'); return; }
  const kb = Math.round(f.size/1024);
  otaPhase = 'uploading'; otaSawOffline = false; otaStartUptime = lastUptimeSeen;
  el('otaSt').textContent = 'Uploading ' + kb + ' KB...';
  setProg('otaProc', 2, 'Uploading ' + kb + ' KB to Render...');
  setProg('gProc', 5, 'OTA Upload: 0%');
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/firmware/upload?key='+HQ_KEY, true);
  xhr.upload.onprogress = e => {
    if(e.lengthComputable){
      const rawPct = Math.round((e.loaded / e.total) * 100);
      const pct = Math.round((e.loaded / e.total) * 70);
      setProg('otaProc', pct, 'Uploading: ' + rawPct + '% (' + Math.round(e.loaded/1024) + '/' + kb + ' KB)...');
      setProg('gProc', pct, 'OTA Upload: ' + rawPct + '%');
    }
  };
  xhr.onload = async () => {
    try{
      const j = JSON.parse(xhr.responseText || '{}');
      if(xhr.status===200 && j.ok){
        otaPhase = 'flashing'; otaStartedAt = Date.now();
        el('otaSt').textContent = 'Uploaded! Flashing Emo...';
        setProg('otaProc', 80, 'Triggering OTA flash on Emo...');
        setProg('gProc', 80, 'Flashing Emo over Wi-Fi...');
        await send('CMD:OTA_CHECK');
        setProg('otaProc', 90, 'Emo downloading & flashing (~30-60s)...');
        toast('OTA flash triggered!');
      } else {
        otaPhase = 'idle';
        el('otaSt').textContent = 'Upload failed';
        setProg('otaProc', 0, 'Upload failed', 4000);
      }
    }catch(e){ otaPhase = 'idle'; el('otaSt').textContent = 'Upload failed'; }
  };
  xhr.onerror = () => { otaPhase = 'idle'; el('otaSt').textContent = 'Upload error'; setProg('otaProc', 0, 'Network error', 4000); };
  xhr.send(f);
}

function fmtUptime(s){
  if(s==null) return '-';
  const h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=s%60;
  return (h>0?h+'h ':'')+m+'m '+sec+'s';
}

function startCam(m){
  setProg('camProc', 35, 'Starting ' + (m==='hq'?'HQ':'Normal') + ' camera...');
  send(m==='hq' ? 'CMD:CLOUD_HQ_ON' : 'CMD:CLOUD_CAM_ON');
  const img = el('camImg');
  img.onload = () => setProg('camProc', 100, 'Live ' + (m==='hq'?'HQ':'Video') + ' streaming');
  img.src = (m==='hq' ? '/hq/stream?key='+HQ_KEY+'&t=' : '/stream?t=') + Date.now();
}
function stopCam(){
  setProg('camProc', 50, 'Stopping camera & restoring OLED...');
  send('CMD:CLOUD_CAM_OFF');
  send('CMD:CLOUD_HQ_OFF');
  el('camImg').removeAttribute('src');
  setProg('camProc', 100, 'Camera stopped', 1800);
}

async function poll(){
  try{
    let r = await fetch('/state',{cache:'no-store'});
    let d = await r.json();
    el('dot').className = 'dot' + (d.wsOnline ? ' on' : '');
    el('sub').textContent = (d.wsOnline ? 'Connected • '+(d.ip||'') : (d.wifi ? 'Online • '+d.ip : 'Waiting for Emo...')) + ' • Emote: ' + (d.emote||'-');
    const a = d.audit || {};
    const ab = el('aBadge');
    ab.textContent = a.status || 'OFFLINE';
    ab.className = 'auditBadge ' + (a.status==='TWO-WAY OK' ? 'ok' : (a.status==='STALE' ? 'stale' : ''));
    el('aRtt').textContent = a.rttMs!=null ? (a.rttMs+' ms (avg '+(a.avgRttMs??a.rttMs)+' ms)') : '-';
    el('aAck').textContent = a.sent ? (a.ackPct+'% ('+a.acked+'/'+a.sent+')') : '-';
    el('aSeen').textContent = a.lastSeenSec!=null ? (a.lastSeenSec+'s ago') : '-';
    const hw = a.hw;
    if(hw && hw.uptime!=null) lastUptimeSeen = hw.uptime;
    if(otaPhase === 'flashing'){
      if(!d.wsOnline){
        otaSawOffline = true;
        setProg('otaProc', 96, 'Emo rebooting with new firmware...');
        setProg('gProc', 96, 'Emo rebooting with new firmware...');
      } else if(otaSawOffline || (hw && otaStartUptime!=null && hw.uptime < otaStartUptime) || (Date.now() - otaStartedAt > 45000)){
        otaPhase = 'idle';
        el('otaSt').textContent = 'Updated & Online!';
        setProg('otaProc', 100, 'OTA Update Complete! Emo is back online!', 6000);
        setProg('gProc', 100, 'OTA Update Complete! Emo is back online!');
        toast('OTA Update Complete!');
      }
    }
    if(hw){
      const mode = hw.stealth ? 'Stealth Cam' : (hw.sleep ? 'OLED Sleep' : 'Active');
      const pills = [
        ['OLED', hw.oled?'OK':'ERR', hw.oled],['Cam', hw.cam?'OK':'ERR', hw.cam],
        ['Voice SR', hw.sr?'OK':'OFF', hw.sr],['Servo', hw.servo?'OK':'OFF', hw.servo],
        ['MPU6050', hw.mpu?'OK':'OFF', hw.mpu],['RSSI', (hw.rssi??'-')+' dBm', true],
        ['Heap', Math.round((hw.heap||0)/1024)+' KB', (hw.heap||0)>8000],
        ['PSRAM', ((hw.psram||0)/1048576).toFixed(2)+' MB', true],
        ['Uptime', fmtUptime(hw.uptime), true],['Mode', mode, true]
      ];
      el('aPills').innerHTML = pills.map(p=>'<span class="pill '+(p[2]?'good':'bad')+'">'+p[0]+': <b>'+p[1]+'</b></span>').join('');
    } else {
      el('aPills').innerHTML = '<span class="pill">Waiting for first heartbeat from Emo...</span>';
    }
    const S = [
      ['Emote', d.emote||'-'],['Battery', (d.battery??'-')+'%'],['Affection', (d.affection??'-')+'%'],
      ['Happiness', (d.happiness??'-')+'%'],['Bond', 'Lv '+(d.bondLevel??'-')],['Water', (d.waterCups??0)+' cups'],
      ['Focus', d.pomodorosDone??0],['Meds', d.pillsTaken??0],['Servo', d.servoOn?(d.servoDeg+'°'):'Off'],
      ['Light', d.lightState||'-'],['Volume', (d.volume??'-')+'%'],['MPU6050', d.mpu?'OK':'Off']
    ];
    el('stats').innerHTML = S.map(s=>'<div class="stat"><div class="k">'+s[0]+'</div><div class="v">'+s[1]+'</div></div>').join('');
    el('twLogs').textContent = (d.twoWayLogs && d.twoWayLogs.length) ? d.twoWayLogs.slice(-24).join(String.fromCharCode(10)) : 'Waiting for two-way traffic...';
    el('logs').textContent = (d.logs && d.logs.length) ? d.logs.join(String.fromCharCode(10)) : 'No logs yet...';
    if(el('noteSt')) el('noteSt').textContent = d.loveNoteUnread ? 'Envelope waiting on OLED!' : 'No unread note';
    let copy = {...d}; delete copy.logs; delete copy.twoWayLogs;
    el('st').textContent = JSON.stringify(copy, null, 2);
  }catch(e){}
}

renderEmotes(); renderQuick(); renderCmds(); poll(); setInterval(poll, 2000);
</script></body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://localhost");

  if (u.pathname === "/stream" || u.pathname === "/hq/stream") {
    const isHq = u.pathname === "/hq/stream";
    if (isHq && u.searchParams.get("key") !== HQ_KEY) {
      res.writeHead(401);
      return res.end("Unauthorized");
    }
    res.writeHead(200, {
      "Content-Type": "multipart/x-mixed-replace; boundary=frame",
      "Cache-Control": "no-store"
    });
    const set = isHq ? hqViewers : viewers;
    set.add(res);
    req.on("close", () => set.delete(res));
    return;
  }

  if (u.pathname === "/state" && req.method === "POST") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      try { lastState = JSON.parse(body); } catch {}
      res.writeHead(200); res.end("ok");
    });
    return;
  }

  if (u.pathname === "/state") {
    const out = {
      ...lastState,
      wsOnline: !!(emoSocket && emoSocket.readyState === 1),
      audit: getAuditSnapshot(),
      twoWayLogs
    };
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(out));
  }

  if (u.pathname === "/audit") {
    const out = { ...getAuditSnapshot(), twoWayLogs };
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(out, null, 2));
  }

  if (u.pathname === "/two_way_logs") {
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    return res.end(twoWayLogs.join("\n") || "Waiting for two-way logs...");
  }

  if (u.pathname === "/ping") {
    let sent = false;
    if (emoSocket && emoSocket.readyState === 1) {
      const now = Date.now();
      auditState.sent++;
      auditState.lastPingAt = now;
      addTwoWayLog("-> EMO", `CMD:HB_PING:${now} (manual)`);
      try { emoSocket.send("CMD:HB_PING:" + now); sent = true; } catch {}
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ ok: sent }));
  }

  if (u.pathname === "/logs") {
    const lines = Array.isArray(lastState.logs) ? lastState.logs : [];
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    return res.end(lines.join("\n") || "Waiting for logs...");
  }

  if (u.pathname === "/firmware.bin") {
    const fwPath = fs.existsSync(TMP_FW) ? TMP_FW : (fs.existsSync(REPO_FW) ? REPO_FW : null);
    if (!fwPath) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("No firmware.bin uploaded yet");
    }
    const stat = fs.statSync(fwPath);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": "no-store"
    });
    fs.createReadStream(fwPath).pipe(res);
    return;
  }

  if (u.pathname === "/firmware/upload" && req.method === "POST") {
    if (u.searchParams.get("key") !== HQ_KEY) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
    }
    const chunks = [];
    let total = 0;
    req.on("data", c => {
      total += c.length;
      if (total <= 4194304) chunks.push(c);
    });
    req.on("end", () => {
      if (total < 100000 || total > 4194304) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: "invalid bin size" }));
      }
      fs.writeFileSync(TMP_FW, Buffer.concat(chunks));
      addTwoWayLog("SYS", `Uploaded OTA firmware (${total} B)`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, bytes: total }));
    });
    return;
  }

  if (u.pathname === "/poll") {
    const cmd = cmdQueue.shift() || "";
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    return res.end(cmd);
  }

  if (u.pathname === "/cmd") {
    const c = (u.searchParams.get("c") || "").trim();
    if (c === "CMD:CLOUD_HQ_ON") lastState.hqStreaming = true;
    else if (c === "CMD:CLOUD_CAM_ON" || c === "CMD:CLOUD_HQ_OFF" || c === "CMD:CLOUD_CAM_OFF") lastState.hqStreaming = false;
    if (c) {
      addTwoWayLog("-> EMO", c);
      if (emoSocket && emoSocket.readyState === 1) {
        emoSocket.send(c);
      } else {
        cmdQueue.push(c);
      }
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ ok: true, queued: c }));
  }

  if (u.pathname === "/hq") {
    if (u.searchParams.get("key") !== HQ_KEY) {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(`<!DOCTYPE html><html><body style="background:#070a11;color:#fff;font-family:system-ui;padding:40px;text-align:center">
        <h3>Private HQ Video</h3><input id="k" type="password" placeholder="PIN">
        <button onclick="location.href='/hq?key='+encodeURIComponent(document.getElementById('k').value)">Unlock</button></body></html>`);
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<!DOCTYPE html><html><body style="margin:0;background:#070a11;color:#fff;font-family:system-ui;text-align:center">
      <div style="padding:12px;background:#0f1523"><a href="/" style="color:#38bdf8;margin-right:12px">Command Center</a> <button onclick="fetch('/cmd?c=CMD:CLOUD_HQ_ON')">Start HQ</button> <button onclick="fetch('/cmd?c=CMD:CLOUD_HQ_OFF')">Stop HQ</button></div>
      <img src="/hq/stream?key=${HQ_KEY}" style="width:100%;max-height:88vh;object-fit:contain"></body></html>`);
  }

  if (u.pathname === "/video") {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<!DOCTYPE html><html><body style="margin:0;background:#070a11;color:#fff;font-family:system-ui;text-align:center">
      <div style="padding:12px;background:#0f1523"><a href="/" style="color:#38bdf8;margin-right:12px">Command Center</a> <button onclick="fetch('/cmd?c=CMD:CLOUD_CAM_ON')">Start Video</button> <button onclick="fetch('/cmd?c=CMD:CLOUD_CAM_OFF')">Stop Video</button> <a href="/hq" style="color:#f59e0b;margin-left:12px">Private HQ</a></div>
      <img src="/stream" style="width:100%;max-height:88vh;object-fit:contain"></body></html>`);
  }

  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(HTML_DASH);
});

const wss = new WebSocketServer({ server });
wss.on("connection", (ws, req) => {
  const u = new URL(req.url, "http://localhost");
  if (u.pathname === "/ws_emo") {
    emoSocket = ws;
    addTwoWayLog("SYS", "Emo WebSocket connected");
    while (cmdQueue.length > 0) {
      ws.send(cmdQueue.shift());
    }
    const initNow = Date.now();
    auditState.sent++;
    auditState.lastPingAt = initNow;
    addTwoWayLog("-> EMO", `CMD:HB_PING:${initNow} (init)`);
    try { ws.send("CMD:HB_PING:" + initNow); } catch {}
    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        frameCounter++;
        const targets = lastState.hqStreaming ? hqViewers : viewers;
        if (frameCounter === 1 || frameCounter % 25 === 0) {
          addTwoWayLog("<- EMO", `CAM frame ${data.length}B -> ${targets.size} ${lastState.hqStreaming ? "HQ" : "normal"} viewer(s)`);
        }
        const hdr = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${data.length}\r\n\r\n`;
        for (const res of targets) {
          if (res.writableLength > 65536) continue;
          try { res.write(hdr); res.write(data); res.write("\r\n"); } catch { targets.delete(res); }
        }
      } else {
        try {
          const msg = JSON.parse(data.toString());
          if (msg && msg.type === "hb") {
            const rtt = Math.max(0, Date.now() - Number(msg.ts || 0));
            auditState.acked++;
            auditState.rttMs = rtt;
            auditState.avgRttMs = auditState.avgRttMs == null ? rtt : Math.round(auditState.avgRttMs * 0.7 + rtt * 0.3);
            auditState.lastAckAt = Date.now();
            auditState.hw = msg;
            addTwoWayLog("<- EMO", `HB ack RTT=${rtt}ms heap=${Math.round((msg.heap || 0) / 1024)}KB rssi=${msg.rssi ?? "-"}dBm cam=${msg.cam ? 1 : 0} oled=${msg.oled ? 1 : 0}`);
          } else if (msg && msg.type === "tts" && msg.text) {
            const q = String(msg.text).slice(0, 180);
            addTwoWayLog("<- EMO", `TTS req: ${q}`);
            const ttsUrl = "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=" + encodeURIComponent(q);
            https.get(ttsUrl, { headers: { "User-Agent": "Mozilla/5.0" } }, (resp) => {
              if (resp.statusCode !== 200) {
                resp.resume();
                try { ws.send(Buffer.alloc(0), { binary: true }); } catch {}
                return;
              }
              const chunks = [];
              resp.on("data", c => chunks.push(c));
              resp.on("end", () => {
                const buf = Buffer.concat(chunks);
                addTwoWayLog("-> EMO", `TTS MP3 ${buf.length}B`);
                try { ws.send(buf.length <= 65536 ? buf : buf.subarray(0, 65536), { binary: true }); } catch {}
              });
            }).on("error", () => {
              try { ws.send(Buffer.alloc(0), { binary: true }); } catch {}
            });
          } else if (msg && msg.type === "fetch" && msg.kind) {
            const kind = String(msg.kind);
            addTwoWayLog("<- EMO", `Fetch req: ${kind}`);
            const sendTextRes = (txt) => {
              addTwoWayLog("-> EMO", `Fetch ${kind}: ${String(txt).slice(0, 60)}`);
              try { ws.send(String(txt || "")); } catch {}
            };
            if (kind === "weather" || kind === "geo_weather") {
              const isGeo = kind === "geo_weather";
              const lat = isGeo ? "41.7151" : "12.9716";
              const lon = isGeo ? "44.8271" : "77.5946";
              const pfx = isGeo ? "In Tbilisi, " : "";
              const wUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`;
              https.get(wUrl, (resp) => {
                let b = "";
                resp.on("data", c => b += c);
                resp.on("end", () => {
                  try {
                    const j = JSON.parse(b);
                    const t = Math.round(j.current.temperature_2m);
                    const wc = j.current.weather_code || 0;
                    const cond = wc >= 95 ? "stormy" : wc >= 80 ? "showery" : wc >= 51 ? "rainy" : wc >= 45 ? "foggy" : wc >= 1 ? "partly cloudy" : "clear";
                    sendTextRes(`${pfx}It is ${t} degrees Celsius and ${cond}.`);
                  } catch { sendTextRes(""); }
                });
              }).on("error", () => sendTextRes(""));
            } else if (kind === "joke") {
              https.get("https://icanhazdadjoke.com/", { headers: { "Accept": "text/plain", "User-Agent": "EmoBot" } }, (resp) => {
                let b = "";
                resp.on("data", c => b += c);
                resp.on("end", () => sendTextRes(b.trim()));
              }).on("error", () => sendTextRes(""));
            } else if (kind === "quote") {
              https.get("https://zenquotes.io/api/random", (resp) => {
                let b = "";
                resp.on("data", c => b += c);
                resp.on("end", () => {
                  try { const arr = JSON.parse(b); sendTextRes(arr[0] && arr[0].q ? arr[0].q : ""); } catch { sendTextRes(""); }
                });
              }).on("error", () => sendTextRes(""));
            } else if (kind === "fact") {
              https.get("https://uselessfacts.jsph.pl/api/v2/facts/random?language=en", (resp) => {
                let b = "";
                resp.on("data", c => b += c);
                resp.on("end", () => {
                  try { const j = JSON.parse(b); sendTextRes(j.text || ""); } catch { sendTextRes(""); }
                });
              }).on("error", () => sendTextRes(""));
            } else {
              sendTextRes("");
            }
          } else {
            lastState = msg;
            if (Array.isArray(msg.logs) && msg.logs.length > 0) {
              const latest = msg.logs[msg.logs.length - 1];
              if (latest !== lastSeenEmoLog) {
                lastSeenEmoLog = latest;
                addTwoWayLog("<- EMO", latest);
              }
            }
          }
        } catch {}
      }
    });
    ws.on("close", () => {
      if (emoSocket === ws) {
        emoSocket = null;
        addTwoWayLog("SYS", "Emo WebSocket disconnected");
      }
    });
    return;
  }

  if (u.pathname === "/ws_up") {
    const isHq = u.searchParams.get("hq") === "1";
    if (isHq && u.searchParams.get("key") !== HQ_KEY) return ws.close();
    const targets = isHq ? hqViewers : viewers;
    ws.on("message", (buf) => {
      const hdr = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`;
      for (const res of targets) {
        try { res.write(hdr); res.write(buf); res.write("\r\n"); } catch { targets.delete(res); }
      }
    });
  }
});

setInterval(() => {
  if (emoSocket && emoSocket.readyState === 1) {
    const now = Date.now();
    auditState.sent++;
    auditState.lastPingAt = now;
    try { emoSocket.send("CMD:HB_PING:" + now); } catch {}
  }
}, 5000);

server.listen(process.env.PORT || 3000, () => console.log("EMO Render Server listening"));
