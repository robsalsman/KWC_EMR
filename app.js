const $ = (id)=>document.getElementById(id);

let state = {
  stepIndex: 0,
  missionIndex: 0,
  score: 0,
  penalties: 0,
  startTs: Date.now(),
  timer: null,
  data: null,
  scenarios: [],
  view: 'home',
  flags: new Set(),
  orders: [],
  orderTs: {},
  inboxAck: new Set(),
  noteText: "",
  dischargeText: "",
  events: [],
  deferredInstall: null
};

init();

async function init(){
  // Network pill
  updateNetPill();
  window.addEventListener('online', updateNetPill);
  window.addEventListener('offline', updateNetPill);

  // PWA: service worker
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('./sw.js'); } catch {}
  }

  // PWA: install prompt
  window.addEventListener('beforeinstallprompt', (e)=>{
    e.preventDefault();
    state.deferredInstall = e;
    $('installBtn').classList.remove('hidden');
  });
  $('installBtn').addEventListener('click', async ()=>{
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    state.deferredInstall = null;
    $('installBtn').classList.add('hidden');
  });

  // Load scenarios from JSON. Use a built‑in fallback to avoid failures
  // when the fetch is blocked (e.g. by a service worker or by Netlify Drop caching).
  // If fetching fails for any reason, or returns an empty result, we fall back
  // to a hard‑coded scenario definition. This ensures the home view always
  // shows at least one scenario button.
  // Define fallback scenarios when JSON cannot be loaded (e.g. file:// protocol). This mirrors scenarios.json
  const fallbackScenarios = [
    {
      id: "inpatient_admit_discharge",
      title: "Inpatient Admission & Discharge",
      description: "Admit a patient with community‑acquired pneumonia, stabilize them, and prepare for discharge.",
      estimatedMinutes: 12,
      patient: {
        name: "Alex Morgan",
        mrn: "SYN-220931",
        age: 67,
        sex: "F",
        problems: ["Community-acquired pneumonia", "Hypertension"],
        allergies: ["Penicillin"],
        vitals: { bp: "146/88", hr: "96", rr: "22", temp: "101.2F", spo2: "92% RA" },
        homeMeds: [
          { name: "Lisinopril 10 mg PO daily", status: "Unknown" },
          { name: "Hydrochlorothiazide 25 mg PO daily", status: "Unknown" }
        ],
        inbox: [
          { subject: "ED sign-out", text: "Admit for CAP. Hypoxic. Start empiric antibiotics after cultures. Wean O2 as tolerated." }
        ],
        course: { day2: "Afebrile, SpO2 95% on room air, tolerating PO, improving cough." }
      },
      missions: [
        {
          id: "review",
          title: "Initial Review",
          prompt: "Review vitals and mark severity drivers (fever, hypoxia, tachypnea).",
          hint: "You’re not diagnosing—just recognizing acuity signals.",
          requires: [ { kind: "flag", value: "FEVER" }, { kind: "flag", value: "HYPOXIA" }, { kind: "flag", value: "TACHYPNEA" } ],
          score: 15
        },
        {
          id: "medrec",
          title: "Medication Reconciliation",
          prompt: "Reconcile home medications. Mark both antihypertensives as Taking.",
          hint: "A clean med list prevents downstream errors.",
          requires: [ { kind: "med", value: "Lisinopril 10 mg PO daily:Taking" }, { kind: "med", value: "Hydrochlorothiazide 25 mg PO daily:Taking" } ],
          score: 20
        },
        {
          id: "orders",
          title: "Order Entry",
          prompt: "Place admit orders in safe sequence: blood cultures → antibiotics → oxygen → chest X‑ray.",
          hint: "Cultures should precede antibiotics when feasible.",
          requires: [ { kind: "order", value: "Blood cultures" }, { kind: "order", value: "Antibiotics" }, { kind: "order", value: "Oxygen" }, { kind: "order", value: "CXR" } ],
          sequenceRule: { before: "Blood cultures", after: "Antibiotics" },
          score: 25
        },
        {
          id: "note",
          title: "Admission Documentation",
          prompt: "Write a concise admission H&P with assessment and plan: CAP, oxygen, antibiotics, cultures, disposition, and hypertension plan.",
          hint: "Short, audit‑proof, problem‑oriented notes win.",
          requires: [ { kind: "noteContains", value: "CAP" }, { kind: "noteContains", value: "oxygen" }, { kind: "noteContains", value: "antibiotic" }, { kind: "noteContains", value: "culture" }, { kind: "noteContains", value: "hypertension" } ],
          score: 20
        },
        {
          id: "inbox",
          title: "Communication",
          prompt: "Acknowledge the ED sign‑out and confirm you’re executing the plan.",
          hint: "Closed‑loop communication builds trust.",
          requires: [ { kind: "inboxAck", value: "ED sign-out" } ],
          score: 10
        },
        {
          id: "discharge",
          title: "Discharge Planning",
          prompt: "Prepare discharge: oral antibiotics, follow‑up, return precautions, and updated med list.",
          hint: "You’re packaging continuity, not writing a novel.",
          requires: [ { kind: "dischargeContains", value: "antibiotic" }, { kind: "dischargeContains", value: "follow" }, { kind: "dischargeContains", value: "return" }, { kind: "dischargeContains", value: "med" } ],
          score: 20
        }
      ]
    },
    {
      id: "ed_chest_pain",
      title: "ED Evaluation: Chest Pain",
      description: "Evaluate and manage a patient presenting to the emergency department with acute chest pain.",
      estimatedMinutes: 10,
      patient: {
        name: "Jamie Lee",
        mrn: "SYN-774512",
        age: 55,
        sex: "M",
        problems: ["Chest pain", "Hyperlipidemia"],
        allergies: ["None"],
        vitals: { bp: "134/78", hr: "88", rr: "18", temp: "98.7F", spo2: "97% RA" },
        homeMeds: [ { name: "Atorvastatin 40 mg PO nightly", status: "Unknown" } ],
        inbox: [ { subject: "Nursing note", text: "Patient arrived complaining of squeezing chest pain radiating to left arm. Vitals stable. Placed on monitor." } ],
        course: {}
      },
      missions: [
        { id: "review", title: "Initial Review", prompt: "Review vitals and identify red flags (chest pain description, risk factors).", hint: "Look for radiation to arm, pressure quality, risk factors.", requires: [ { kind: "flag", value: "CHESTPAIN" } ], score: 10 },
        { id: "orders", title: "Order Diagnostics", prompt: "Order ECG and cardiac biomarkers (troponin). Provide oxygen if needed.", hint: "ECG first, then labs.", requires: [ { kind: "order", value: "ECG" }, { kind: "order", value: "Troponin" }, { kind: "order", value: "Oxygen" } ], sequenceRule: { before: "ECG", after: "Troponin" }, score: 25 },
        { id: "note", title: "Documentation", prompt: "Document an ED note with history, exam, ECG interpretation, differential, and plan (MONA therapy, admit vs discharge).", hint: "Include risk stratification and next steps.", requires: [ { kind: "noteContains", value: "ECG" }, { kind: "noteContains", value: "troponin" }, { kind: "noteContains", value: "differential" }, { kind: "noteContains", value: "plan" } ], score: 25 },
        { id: "inbox", title: "Communication", prompt: "Respond to the nursing note acknowledging chest pain and communicate orders.", hint: "Acknowledge and clarify orders.", requires: [ { kind: "inboxAck", value: "Nursing note" } ], score: 10 },
        { id: "disposition", title: "Disposition", prompt: "Decide on disposition: admit to telemetry, treat and discharge, or consult cardiology. Document your rationale.", hint: "High-risk features require admission.", requires: [ { kind: "dischargeContains", value: "admit" } ], score: 20 }
      ]
    },
    {
      id: "clinic_diabetes_followup",
      title: "Clinic Visit: Diabetes Follow‑up",
      description: "Conduct a routine follow‑up visit for a patient with type 2 diabetes and hypertension.",
      estimatedMinutes: 8,
      patient: {
        name: "Maria Gonzalez",
        mrn: "SYN-991843",
        age: 60,
        sex: "F",
        problems: ["Type 2 Diabetes", "Hypertension"],
        allergies: ["Sulfa"],
        vitals: { bp: "150/90", hr: "80", rr: "16", temp: "98.2F", spo2: "98% RA" },
        homeMeds: [ { name: "Metformin 500 mg PO BID", status: "Unknown" }, { name: "Insulin glargine 20 units SC nightly", status: "Unknown" } ],
        inbox: [ { subject: "Patient question", text: "Should I adjust my insulin dose with my recent high sugars?" } ],
        course: {}
      },
      missions: [
        { id: "review", title: "Chart Review", prompt: "Review recent blood glucose readings and A1C. Identify if diabetes is well‑controlled or uncontrolled.", hint: "Look for A1C > 7% and fasting BG spikes.", requires: [ { kind: "flag", value: "HYPERGLYCEMIA" }, { kind: "flag", value: "A1C_HIGH" } ], score: 10 },
        { id: "medrec", title: "Medication Reconciliation", prompt: "Reconcile diabetes medications. Mark metformin and insulin as Taking.", hint: "Ensure doses are correct.", requires: [ { kind: "med", value: "Metformin 500 mg PO BID:Taking" }, { kind: "med", value: "Insulin glargine 20 units SC nightly:Taking" } ], score: 20 },
        { id: "orders", title: "Order Labs", prompt: "Order labs: Hemoglobin A1C and fasting glucose. Avoid duplicate orders.", hint: "Keep an eye on existing labs.", requires: [ { kind: "order", value: "A1C" }, { kind: "order", value: "Fasting glucose" } ], score: 20 },
        { id: "note", title: "Visit Note", prompt: "Document a clinic visit note with assessment and plan for diabetes and hypertension, including medication adjustments and lifestyle counseling.", hint: "Include A/P for both conditions.", requires: [ { kind: "noteContains", value: "diabetes" }, { kind: "noteContains", value: "hypertension" }, { kind: "noteContains", value: "A1C" }, { kind: "noteContains", value: "plan" } ], score: 25 },
        { id: "inbox", title: "Patient Communication", prompt: "Respond to the patient's question about adjusting insulin dose and provide guidance.", hint: "Acknowledge the question and recommend discussing dosing changes during the visit.", requires: [ { kind: "inboxAck", value: "Patient question" } ], score: 10 },
        { id: "followup", title: "Plan Follow‑up", prompt: "Arrange follow‑up appointment in 3 months and document patient instructions (diet, exercise, SMBG).", hint: "Provide clear instructions and timeframe.", requires: [ { kind: "dischargeContains", value: "follow" }, { kind: "dischargeContains", value: "diet" }, { kind: "dischargeContains", value: "exercise" } ], score: 15 }
      ]
    }
  ];
  let loaded;
  try {
    const resp = await fetch('./scenarios.json');
    if (resp.ok) {
      loaded = await resp.json();
    }
  } catch (err) {
    // ignore fetch errors
  }
  // Determine scenarios based on loaded JSON or fallback
  if (loaded) {
    if (Array.isArray(loaded)) {
      state.scenarios = loaded;
    } else if (loaded.scenarios) {
      state.scenarios = loaded.scenarios;
    } else {
      state.scenarios = [loaded];
    }
  }
  // If scenarios are empty, use fallback
  if (!state.scenarios || state.scenarios.length === 0) {
    state.scenarios = fallbackScenarios;
  }

  // Tabs (activated only during training view)
  document.querySelectorAll('.tabs button').forEach(b=>{
    b.onclick = () => setTab(b.dataset.tab);
  });

  // Action buttons (training only)
  $('actionBtn').onclick = validateStep;
  $('resetBtn').onclick = ()=>location.reload();
  $('retryBtn').onclick = ()=>location.reload();
  $('closeModal').onclick = ()=>hideModal();
  $('exportBtn').onclick = exportResults;
  $('printCertBtn').onclick = printCertificate;

  // Populate scenario list and show home view
  renderScenarioList();
  // Bind tutorial navigation
  $('viewTutorial').onclick = showTutorial;
  $('backHome').onclick = showHome;
  // Initially show home view
  showHome();
}

function updateNetPill(){
  const el = $('net');
  if (navigator.onLine){
    el.innerText = "Online";
    el.style.color = "var(--ok)";
  } else {
    el.innerText = "Offline";
    el.style.color = "var(--warn)";
  }
}

function tick(){
  const s = Math.floor((Date.now()-state.startTs)/1000);
  $('timer').innerText = `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
}

// Render the list of scenarios on the home screen
function renderScenarioList(){
  const listDiv = $('scenarioList');
  if (!listDiv) return;
  listDiv.innerHTML = "";
  state.scenarios.forEach((scen, idx) => {
    const btn = document.createElement('button');
    btn.className = 'primary';
    btn.style.marginBottom = '8px';
    btn.textContent = scen.title || `Scenario ${idx+1}`;
    btn.dataset.index = idx;
    btn.onclick = () => startScenario(parseInt(btn.dataset.index));
    listDiv.appendChild(btn);
  });
}

// Show the home view with intro and scenario selection
function showHome(){
  state.view = 'home';
  // Hide other views
  $('homeView').classList.remove('hidden');
  $('tutorialView').classList.add('hidden');
  $('trainerView').classList.add('hidden');
  // Hide modal if open
  hideModal();
  // Hide footer and timer/score
  $('footer').classList.add('hidden');
  $('timer').classList.add('hidden');
  $('score').classList.add('hidden');
  // Clear scenario title
  $('scenarioTitle').innerText = '';
}

// Show the tutorial view
function showTutorial(){
  state.view = 'tutorial';
  $('homeView').classList.add('hidden');
  $('tutorialView').classList.remove('hidden');
  $('trainerView').classList.add('hidden');
  hideModal();
  $('footer').classList.add('hidden');
  $('timer').classList.add('hidden');
  $('score').classList.add('hidden');
  $('scenarioTitle').innerText = '';
}

// Start a selected scenario and switch to training view
function startScenario(index){
  // Defensive: ensure index exists
  if (!state.scenarios || !state.scenarios[index]) return;
  // Deep clone scenario to avoid state bleed between runs
  state.data = JSON.parse(JSON.stringify(state.scenarios[index]));
  // Reset training state
  // Reset mission and step indices
  state.stepIndex = 0;
  state.missionIndex = 0;
  state.score = 0;
  state.penalties = 0;
  state.flags = new Set();
  state.orders = [];
  state.orderTs = {};
  state.inboxAck = new Set();
  state.noteText = '';
  state.dischargeText = '';
  state.events = [];
  state.startTs = Date.now();
  state.view = 'training';
  // Update header
  $('scenarioTitle').innerText = state.data.title || '';
  // Show training view and hide others
  $('homeView').classList.add('hidden');
  $('tutorialView').classList.add('hidden');
  $('trainerView').classList.remove('hidden');
  // Show footer and scoreboard/time
  $('footer').classList.remove('hidden');
  $('timer').classList.remove('hidden');
  $('score').classList.remove('hidden');
  // Reset timer
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(tick, 1000);
  // Render first step
  renderAll();
}

function setTab(tab){
  document.querySelectorAll('.tabs button').forEach(x=>x.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));
  document.querySelector(`.tabs button[data-tab="${tab}"]`).classList.add('active');
  $(tab).classList.add('active');
}

function renderAll(){
  // Only render when actively training and scenario loaded
  if (state.view !== 'training' || !state.data) return;
  const missions = state.data.missions || state.data.steps;
  const mission = missions[state.missionIndex];
  // Update mission text and hint
  $('missionText').innerText = mission.prompt;
  $('hint').innerText = mission.hint || "";
  $('stepBadge').innerText = `Step ${state.missionIndex + 1} / ${missions.length}`;
  $('score').innerText = `Score: ${state.score}`;

  // Render requirements and various panels
  renderRequirements(mission);
  renderChart();
  renderOrders();
  renderNote();
  renderInbox();
  renderDischarge();

  $('coach').innerText = coachLine(mission);
}

function coachLine(mission){
  if (!mission) return "";
  const id = (mission.id || mission.type || '').toLowerCase();
  if (id.includes('orders')) return "Safety: sequence matters. Don’t create downstream harm with sloppy ordering.";
  if (id.includes('medrec') || id.includes('med')) return "This is where errors live. Clean med lists reduce everything that goes wrong later.";
  if (id.includes('note') || id.includes('documentation')) return "Write like an auditor will read it. Short. Explicit. Problem-oriented.";
  if (id.includes('discharge') || id.includes('followup') || id.includes('disposition')) return "Discharge is a product. Make it easy for the next clinician and the patient.";
  if (id.includes('review')) return "Start by orienting yourself: vitals, labs and problems guide your next steps.";
  if (id.includes('inbox') || id.includes('communication')) return "Close the loop. Acknowledge messages and confirm the plan.";
  return "Execute the workflow cleanly. No clicking for sport.";
}

function renderRequirements(step){
  const ul = $('reqList');
  ul.innerHTML = "";
  for (const req of step.requires){
    const ok = requirementSatisfied(req);
    const li = document.createElement('li');
    li.className = ok ? "liOk" : "liBad";
    li.textContent = formatReq(req);
    ul.appendChild(li);
  }
  // Sequence rule hint
  if (step.sequenceRule){
    const li = document.createElement('li');
    const ok = checkSequence(step.sequenceRule.before, step.sequenceRule.after);
    li.className = ok ? "liOk" : "liBad";
    li.textContent = `Sequence: "${step.sequenceRule.before}" before "${step.sequenceRule.after}"`;
    ul.appendChild(li);
  }
}

function formatReq(req){
  if (req.kind === "flag") return `Mark acuity signal: ${req.value}`;
  if (req.kind === "med") return `Med status: ${req.value}`;
  if (req.kind === "order") return `Order placed: ${req.value}`;
  if (req.kind === "noteContains") return `Note includes: ${req.value}`;
  if (req.kind === "inboxAck") return `Inbox acknowledged: ${req.value}`;
  if (req.kind === "dischargeContains") return `Discharge includes: ${req.value}`;
  return `${req.kind}: ${req.value}`;
}

function requirementSatisfied(req){
  if (req.kind === "flag") return state.flags.has(req.value);
  if (req.kind === "med"){
    const [name, status] = req.value.split(":");
    const med = state.data.patient.homeMeds.find(m=>m.name===name);
    return med && med.status === status;
  }
  if (req.kind === "order") return state.orders.includes(req.value);
  if (req.kind === "noteContains") return (state.noteText || "").toLowerCase().includes(req.value.toLowerCase());
  if (req.kind === "inboxAck") return state.inboxAck.has(req.value);
  if (req.kind === "dischargeContains") return (state.dischargeText || "").toLowerCase().includes(req.value.toLowerCase());
  return false;
}

function renderChart(){
  const p = state.data.patient;
  const medsHtml = p.homeMeds.map((m,i)=>`
    <div class="row">
      <div style="flex:1">${escapeHtml(m.name)}</div>
      <select onchange="setMed(${i},this.value)">
        ${opt(m.status,"Unknown")}${opt(m.status,"Taking")}${opt(m.status,"Not taking")}
      </select>
    </div>
  `).join("");

  // Determine available flag buttons from scenario requirements
  let flagNames = [];
  const missions = state.data.missions || state.data.steps || [];
  missions.forEach(m => {
    (m.requires || []).forEach(req => {
      if (req.kind === 'flag' && !flagNames.includes(req.value)) {
        flagNames.push(req.value);
      }
    });
  });
  if (flagNames.length === 0) {
    // default to some common flags
    flagNames = ["FEVER","HYPOXIA","TACHYPNEA"];
  }
  const flags = flagNames.map(f=>{
    const on = state.flags.has(f);
    const cls = on ? "btn ok" : "btn";
    return `<button class="${cls}" onclick="toggleFlag('${f}')">${f}</button>`;
  }).join("");

  $('chart').innerHTML = `
    <div class="card">
      <div class="row">
        <div class="kv">Name</div><div>${escapeHtml(p.name)}</div>
        <div class="kv">MRN</div><div>${escapeHtml(p.mrn)}</div>
        <div class="kv">Age</div><div>${p.age}</div>
      </div>
      <div class="row">
        <div class="kv">Vitals</div>
        <div>${escapeHtml(p.vitals.temp)}, ${escapeHtml(p.vitals.bp)}, HR ${escapeHtml(p.vitals.hr)}, RR ${escapeHtml(p.vitals.rr)}, SpO2 ${escapeHtml(p.vitals.spo2)}</div>
      </div>
      <div class="row">
        <div class="kv">Allergies</div>
        <div>${p.allergies.map(a=>`<span class="badge">${escapeHtml(a)}</span>`).join(" ")}</div>
      </div>
      <div class="row">
        <div class="kv">Problems</div>
        <div>${p.problems.map(x=>`<span class="badge">${escapeHtml(x)}</span>`).join(" ")}</div>
      </div>
    </div>

    <div class="card">
      <b>Acuity Signals</b>
      <div class="small">Mark drivers of inpatient severity (universal skill).</div>
      <div class="row" style="margin-top:8px">${flags}</div>
    </div>

    <div class="card">
      <b>Medication Reconciliation</b>
      <div class="small">Clean source-of-truth med list. No vendor UI needed.</div>
      <div style="margin-top:8px">${medsHtml}</div>
    </div>
  `;
}

function opt(current, value){
  const sel = (current===value) ? "selected" : "";
  return `<option ${sel}>${value}</option>`;
}

window.setMed = (i,val)=>{
  state.data.patient.homeMeds[i].status = val;
  logEvent("med.set", { index:i, value:val });
  renderAll();
};

window.toggleFlag = (f)=>{
  if (state.flags.has(f)) state.flags.delete(f);
  else state.flags.add(f);
  logEvent("flag.toggle", { flag:f, on: state.flags.has(f) });
  renderAll();
};

function renderOrders(){
  // Determine union of all order names required across the scenario
  const missions = state.data.missions || state.data.steps || [];
  let orderNames = [];
  missions.forEach(m => {
    (m.requires || []).forEach(req => {
      if (req.kind === 'order' && !orderNames.includes(req.value)) orderNames.push(req.value);
    });
  });
  if (orderNames.length === 0) {
    // fallback to a few common names
    orderNames = ["Blood cultures","Antibiotics","Oxygen","CXR"];
  }
  const orderBtns = orderNames.map(name => {
    const placed = state.orders.includes(name);
    const cls = placed ? "btn ok" : "btn";
    return `<button class="${cls}" onclick="placeOrder('${name}')">${escapeHtml(name)}</button>`;
  }).join("");
  const list = state.orders.map(o=>`<div class="row"><span class="badge">${escapeHtml(o)}</span><span class="small">${new Date(state.orderTs[o]).toLocaleTimeString()}</span></div>`).join("");
  // Sequence rule note for current mission
  let ruleNote = "";
  const missionsArr = state.data.missions || state.data.steps || [];
  const current = missionsArr[state.missionIndex];
  if (current && current.sequenceRule) {
    ruleNote = `<div class="small" style="margin-top:8px">Rule: ${escapeHtml(current.sequenceRule.before)} should precede ${escapeHtml(current.sequenceRule.after)} when feasible.</div>`;
  }
  $('orders').innerHTML = `
    <div class="card">
      <b>Orders</b>
      <div class="small">This simulates CPOE ordering logic without vendor UI.</div>
      <div class="row" style="margin-top:10px">${orderBtns}</div>
    </div>
    <div class="card">
      <b>Placed</b>
      ${list || `<div class="small">No orders placed yet.</div>`}
      ${ruleNote}
    </div>
  `;
}

window.placeOrder = (name)=>{
  if (!state.orders.includes(name)) state.orders.push(name);
  state.orderTs[name] = state.orderTs[name] || Date.now();
  logEvent("order.place", { name, ts: state.orderTs[name] });
  renderAll();
};

function checkSequence(before, after){
  const b = state.orderTs[before];
  const a = state.orderTs[after];
  if (!b || !a) return false;
  return b <= a;
}

function renderNote(){
  $('note').innerHTML = `
    <div class="card">
      <b>Admission H&P</b>
      <div class="small">Problem-oriented A/P. Keep it explicit and auditable.</div>
      <textarea id="noteBox" placeholder="Assessment & Plan..."></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn ok" onclick="saveNote()">Save</button>
        <div class="small">Saved: <span id="noteSaved">${state.noteText ? "Yes" : "No"}</span></div>
      </div>
    </div>
  `;
  // restore text into textarea after render
  const box = $('noteBox');
  if (box) box.value = state.noteText;
}

window.saveNote = ()=>{
  state.noteText = $('noteBox')?.value || "";
  logEvent("note.save", { len: state.noteText.length });
  toast(state.noteText.trim().length ? "Note saved." : "Note is empty.", state.noteText.trim().length ? "ok" : "warn");
  renderAll();
};

function renderInbox(){
  const items = state.data.patient.inbox.map(m=>{
    const done = state.inboxAck.has(m.subject);
    const cls = done ? "btn ok" : "btn";
    return `
      <div class="card">
        <b>${escapeHtml(m.subject)}</b>
        <div class="small" style="margin:8px 0">${escapeHtml(m.text)}</div>
        <button class="${cls}" onclick="ackInbox('${escapeHtml(m.subject)}')">${done ? "Acknowledged" : "Acknowledge"}</button>
      </div>
    `;
  }).join("");

  $('inbox').innerHTML = items || `<div class="card"><div class="small">No messages.</div></div>`;
}

window.ackInbox = (subject)=>{
  state.inboxAck.add(subject);
  logEvent("inbox.ack", { subject });
  renderAll();
};

function renderDischarge(){
  $('discharge').innerHTML = `
    <div class="card">
      <b>Discharge Builder</b>
      <div class="small">Package continuity: meds, follow-up, return precautions.</div>
      <div class="small" style="margin-top:8px">Hospital course: ${escapeHtml(state.data.patient.course.day2)}</div>
      <textarea id="dcBox" placeholder="Discharge summary and instructions..."></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn ok" onclick="saveDischarge()">Save</button>
        <div class="small">Saved: <span id="dcSaved">${state.dischargeText ? "Yes" : "No"}</span></div>
      </div>
    </div>
  `;
  const box = $('dcBox');
  if (box) box.value = state.dischargeText;
}

window.saveDischarge = ()=>{
  state.dischargeText = $('dcBox')?.value || "";
  logEvent("discharge.save", { len: state.dischargeText.length });
  toast(state.dischargeText.trim().length ? "Discharge saved." : "Discharge is empty.", state.dischargeText.trim().length ? "ok" : "warn");
  renderAll();
};

function validateStep(){
  // Determine current mission and mission list
  const missions = state.data.missions || state.data.steps;
  const mission = missions[state.missionIndex];
  if (!mission) return;

  // Check sequence rule if present
  let seqOk = true;
  if (mission.sequenceRule){
    seqOk = checkSequence(mission.sequenceRule.before, mission.sequenceRule.after);
  }
  const allReqOk = (mission.requires || []).every(requirementSatisfied);

  if (!allReqOk || (mission.sequenceRule && !seqOk)){
    const missing = (mission.requires || []).filter(r=>!requirementSatisfied(r)).map(formatReq);
    if (mission.sequenceRule && !seqOk) missing.push(`Sequence: "${mission.sequenceRule.before}" before "${mission.sequenceRule.after}"`);
    state.penalties += 1;
    // Deduct some points (half of mission score or 10) for missing
    const penalty = mission.score ? Math.round(mission.score/2) : 10;
    state.score = Math.max(0, state.score - penalty);
    toast(`Not yet. Missing: ${missing.slice(0,3).join(" | ")}${missing.length>3 ? " | ..." : ""}`, "bad");
    logEvent("mission.fail", { missionId: mission.id, missing });
    renderAll();
    return;
  }
  // Mission passed
  const bonus = mission.score || 20;
  state.score += bonus;
  toast(`Step validated. +${bonus}`, "ok");
  logEvent("mission.pass", { missionId: mission.id });
  // Advance to next mission or finish
  if (state.missionIndex < missions.length - 1){
    state.missionIndex += 1;
    renderAll();
    return;
  }
  finishRun();
}

function finishRun(){
  clearInterval(state.timer);
  const durationSec = Math.floor((Date.now()-state.startTs)/1000);
  const grade = computeGrade(state.score, state.penalties, durationSec);

  const body = `
    <div class="card">
      <div class="row">
        <div class="kv">Scenario</div><div>${escapeHtml(state.data.title)}</div>
        <div class="kv">Time</div><div>${fmtDuration(durationSec)}</div>
      </div>
      <div class="row">
        <div class="kv">Score</div><div><span class="badge">${state.score}</span></div>
        <div class="kv">Penalties</div><div><span class="badge">${state.penalties}</span></div>
      </div>
      <div class="row">
        <div class="kv">Grade</div><div><span class="badge">${grade}</span></div>
      </div>
      <div class="small" style="margin-top:8px">
        This completion certificate is a workflow-readiness artifact (not vendor certification).
      </div>
    </div>
  `;
  $('resultsBody').innerHTML = body;
  showModal();
  logEvent("run.finish", { durationSec, grade });
}

function computeGrade(score, penalties, durationSec){
  // Simple, harsh-ish.
  let points = score - penalties*10;
  if (durationSec > 12*60) points -= 10;
  if (points >= 110) return "A";
  if (points >= 90) return "B";
  if (points >= 70) return "C";
  return "Needs Repeat";
}

function fmtDuration(s){
  const m = Math.floor(s/60), r = s%60;
  return `${m}m ${r}s`;
}

function exportResults(){
  const durationSec = Math.floor((Date.now()-state.startTs)/1000);
  const payload = {
    scenarioId: state.data.id,
    scenarioTitle: state.data.title,
    completedAt: new Date().toISOString(),
    durationSec,
    score: state.score,
    penalties: state.penalties,
    stepIndex: state.missionIndex,
    flags: [...state.flags],
    meds: state.data.patient.homeMeds,
    orders: state.orders,
    orderTs: state.orderTs,
    noteLen: (state.noteText||"").length,
    dischargeLen: (state.dischargeText||"").length,
    events: state.events
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `day0_emr_results_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast("Exported results JSON.", "ok");
}

function printCertificate(){
  const durationSec = Math.floor((Date.now()-state.startTs)/1000);
  const grade = computeGrade(state.score, state.penalties, durationSec);

  const html = `
  <html><head><title>Certificate</title>
    <style>
      body{font-family:Inter,Arial; padding:36px}
      .box{border:2px solid #111; padding:24px}
      h1{margin:0 0 8px 0}
      .muted{color:#444}
      .row{display:flex;justify-content:space-between;margin-top:10px}
      .sig{margin-top:30px;display:flex;gap:40px}
      .line{border-top:1px solid #111; width:240px; padding-top:6px}
    </style>
  </head>
  <body>
    <div class="box">
      <h1>KWC Medtech – EMR Readiness</h1>
      <div class="muted">Workflow Readiness Completion Certificate (Vendor-Agnostic)</div>
      <div class="row"><div><b>Scenario</b></div><div>${escapeHtml(state.data.title)}</div></div>
      <div class="row"><div><b>Completed</b></div><div>${new Date().toLocaleString()}</div></div>
      <div class="row"><div><b>Time</b></div><div>${fmtDuration(durationSec)}</div></div>
      <div class="row"><div><b>Score</b></div><div>${state.score}</div></div>
      <div class="row"><div><b>Grade</b></div><div>${grade}</div></div>
      <div class="muted" style="margin-top:14px">
        This cert reflects completion of a vendor-agnostic workflow readiness simulation. It does not certify proficiency in any specific EMR product.
      </div>
      <div class="sig">
        <div class="line">Instructor / Supervisor</div>
        <div class="line">Participant</div>
      </div>
    </div>
    <script>window.print()</script>
  </body></html>
  `;
  const w = window.open("", "_blank");
  w.document.write(html);
  w.document.close();
}

function showModal(){ $('modal').classList.remove('hidden'); }
function hideModal(){ $('modal').classList.add('hidden'); }

function toast(msg, kind){
  const t = $('toast');
  t.className = `toast ${kind||""}`;
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(()=>t.classList.add('hidden'), 2600);
}

function logEvent(type, data){
  state.events.push({ ts: Date.now(), type, data });
}

function escapeHtml(s){
  return String(s ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"','&quot;').replaceAll("'","&#039;");
}