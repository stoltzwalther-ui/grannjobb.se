{
const CFG = window.GRANNJOBB || {};
const CATS = ["Snöskottning","Gräsklippning","Lövkrattning","Hundpromenad","Handla åt någon","Städning","Läxhjälp","Övrigt"];
const STATUS = {open:"Ledigt",taken:"Bokat",done:"Klart, väntar på kundens betalning",paid:"Kunden har betalat, utbetalning pågår",settled:"Utbetalt"};
const FEE = CFG.feeRate ?? 0.10;
const state = {view:"find", cat:"Alla", jobs:[], session:null, profile:null, names:{}, swish:"", payouts:[], loaded:false};

const $ = s => document.querySelector(s);
const kr = n => new Intl.NumberFormat("sv-SE").format(n) + " kr";
const fmtDate = d => { try { return new Date(d+"T12:00").toLocaleDateString("sv-SE",{weekday:"short",day:"numeric",month:"short"}); } catch { return d; } };
const fmtPhone = n => String(n||"").replace(/^(\d{3})(\d{3})(\d{2})(\d{2})$/,"$1-$2 $3 $4");
const feeOf = j => j.fee ?? Math.round(j.price*FEE);
const netOf = j => j.worker_pay ?? (j.price - feeOf(j));
const me = () => state.session?.user?.id || null;
const isAdmin = () => !!state.profile?.is_admin;
const localDate = (d=new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;

function el(tag, attrs={}, ...kids){
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(attrs)){
    if (k==="class") e.className=v; else if (k.startsWith("on")) e.addEventListener(k.slice(2),v); else e.setAttribute(k,v);
  }
  for (const k of kids){ if (k==null) continue; e.append(k instanceof Node ? k : document.createTextNode(String(k))); }
  return e;
}
function toast(msg){ const t=$("#toast"); t.textContent=msg; t.hidden=false; clearTimeout(toast.t); toast.t=setTimeout(()=>t.hidden=true,3200); }
function banner(msg, ok){ const b=$("#banner"); b.textContent=msg||""; b.hidden=!msg; b.classList.toggle("ok",!!ok); }
function showErr(id,msg){ const e=$(id); e.textContent=msg||""; e.hidden=!msg; }
function errText(e){
  const m = e?.message || "";
  if (/Invalid login credentials/i.test(m)) return "Fel e-post eller lösenord.";
  if (/Email not confirmed/i.test(m)) return "Bekräfta din e-post först. Kolla inkorgen (och skräpposten).";
  if (/already registered/i.test(m)) return "Det finns redan ett konto med den e-posten. Logga in i stället.";
  if (/Password should be/i.test(m)) return "Lösenordet måste vara minst 8 tecken.";
  if (/rate limit/i.test(m)) return "För många försök. Vänta en stund och försök igen.";
  if (/permission denied|row-level security/i.test(m)) return "Du har inte behörighet att göra det.";
  if (/fetch|network/i.test(m)) return "Ingen kontakt med servern. Kontrollera internet och försök igen.";
  return m && /[åäö]/i.test(m) ? m : "Något gick fel. Försök igen.";
}

// ---------- Supabase ----------
if (!CFG.supabaseUrl || !CFG.supabaseAnonKey || !window.supabase){
  banner(!window.supabase ? "Kunde inte ladda Supabase. Kontrollera internetanslutningen." : "Supabase är inte kopplat än. Fyll i supabaseUrl och supabaseAnonKey i config.js.");
  throw new Error("Grannjobb: config saknas");
}
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);

// ---------- Inloggning / registrering ----------
function setAuthTab(t){
  document.querySelectorAll("[data-auth]").forEach(b=>b.setAttribute("aria-selected", String(b.dataset.auth===t)));
  $("#login-form").hidden = t!=="login";
  $("#register-form").hidden = t!=="register";
  $("#reset-form").hidden = t!=="reset";
  showErr("#login-err"); showErr("#register-err"); showErr("#reset-err");
}
document.querySelectorAll("[data-auth]").forEach(b=>b.addEventListener("click",()=>setAuthTab(b.dataset.auth)));

const thisYear = new Date().getFullYear();
$("#r-year").max = thisYear - 13;
$("#r-year").addEventListener("input",()=>{ const y=Number($("#r-year").value); $("#r-guardian-row").hidden = !(y && thisYear-y < 18); });

$("#login-form").addEventListener("submit", async e=>{
  e.preventDefault(); showErr("#login-err");
  const email=$("#l-email").value.trim(), password=$("#l-pass").value;
  if (!email || !password) return showErr("#login-err","Fyll i e-post och lösenord.");
  const btn=e.submitter; if (btn) btn.disabled=true;
  const { error } = await sb.auth.signInWithPassword({email,password});
  if (btn) btn.disabled=false;
  if (error) showErr("#login-err", errText(error));
});

$("#forgot").addEventListener("click", async ()=>{
  const email=$("#l-email").value.trim();
  if (!email) return showErr("#login-err","Skriv din e-post först, så skickar vi en länk.");
  const { error } = await sb.auth.resetPasswordForEmail(email, {redirectTo: location.origin + location.pathname});
  if (error) return showErr("#login-err", errText(error));
  banner("Om e-posten finns hos oss har vi skickat en länk för att välja nytt lösenord.", true);
});

$("#register-form").addEventListener("submit", async e=>{
  e.preventDefault(); showErr("#register-err");
  const name=$("#r-name").value.trim(), year=Number($("#r-year").value), email=$("#r-email").value.trim(), password=$("#r-pass").value;
  const age = thisYear - year;
  const p=[];
  if (!name) p.push("förnamn");
  if (!year || year<1900 || year>thisYear) p.push("födelseår");
  if (!/^\S+@\S+\.\S+$/.test(email)) p.push("en giltig e-post");
  if (password.length<8) p.push("ett lösenord på minst 8 tecken");
  if (p.length) return showErr("#register-err","Fyll i "+p.join(", ")+".");
  if (age < 13) return showErr("#register-err","Du behöver vara minst 13 år för att använda Grannjobb.");
  if (age < 18 && !$("#r-guardian").checked) return showErr("#register-err","Kryssa i att en förälder eller vårdnadshavare vet om att du använder Grannjobb.");
  if (!$("#r-terms").checked) return showErr("#register-err","Kryssa i att du har läst tipsen om trygghet.");
  const btn=e.submitter; if (btn) btn.disabled=true;
  const { data, error } = await sb.auth.signUp({email,password,options:{data:{name,birth_year:year},emailRedirectTo: location.origin + location.pathname}});
  if (btn) btn.disabled=false;
  if (error) return showErr("#register-err", errText(error));
  if (!data.session){
    e.target.reset(); setAuthTab("login"); $("#l-email").value=email;
    banner("Kontot är skapat! Vi har skickat ett mejl till "+email+". Klicka på länken i mejlet och logga sedan in.", true);
  }
});

$("#reset-form").addEventListener("submit", async e=>{
  e.preventDefault(); showErr("#reset-err");
  const password=$("#n-pass").value;
  if (password.length<8) return showErr("#reset-err","Lösenordet måste vara minst 8 tecken.");
  const { error } = await sb.auth.updateUser({password});
  if (error) return showErr("#reset-err", errText(error));
  toast("Lösenordet är bytt."); state.recovery=false; route();
});

$("#logout").addEventListener("click", async ()=>{ await sb.auth.signOut(); });

// ---------- Vyer ----------
document.querySelectorAll("#nav button").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.view)));
function setView(v){
  if (v==="admin" && !isAdmin()) v="find";
  state.view=v;
  document.querySelectorAll("#nav button").forEach(b=>b.dataset.view===v ? b.setAttribute("aria-current","page") : b.removeAttribute("aria-current"));
  for (const id of ["find","post","mine","admin"]) $("#view-"+id).hidden = id!==v;
  if (v==="admin") loadPayouts();
  render();
}

function route(){
  const inApp = !!state.session && !state.recovery;
  $("#view-auth").hidden = inApp;
  $("#app").hidden = !inApp;
  $("#nav").hidden = !inApp;
  $("#userbox").hidden = !state.session;
  if (state.recovery) setAuthTab("reset");
  $("#user-name").textContent = state.profile?.name || "";
  $("#tab-admin").hidden = !isAdmin();
  if (inApp) setView(state.view);
}

function buildFilters(){
  const f=$("#filters"); f.textContent="";
  for (const c of ["Alla",...CATS]) f.append(el("button",{type:"button","aria-pressed":String(state.cat===c),onclick:()=>{state.cat=c;buildFilters();render();}},c));
}
CATS.forEach(c=>$("#f-cat").append(el("option",{},c)));
function resetDate(){ const d=new Date(); d.setDate(d.getDate()+1); $("#f-when").value=localDate(d); $("#f-when").min=localDate(); }
resetDate();

function nameOf(id){ if (!id) return "Någon"; if (id===me()) return "du"; return state.names[id] || "En granne"; }

// ---------- Jobbkort ----------
function card(j){
  const mineP = j.created_by===me(), mineT = j.taken_by===me();
  const acts = el("div",{class:"actions"});
  const act = (label, fn, ghost) => acts.append(el("button",{class:"btn"+(ghost?" ghost":""),type:"button",onclick:async e=>{
    const b=e.currentTarget; b.disabled=true;
    try { await fn(); } catch(err){ toast(errText(err)); } finally { b.disabled=false; }
  }},label));
  if (j.status==="open" && !mineP) act("Ta jobbet", ()=>rpc("take_job",j,"Jobbet är ditt! Det finns under Mina jobb."));
  if (j.status==="open" && mineP) act("Ta bort", ()=>removeJob(j), true);
  if (j.status==="taken" && mineT){ act("Markera som klart", ()=>rpc("mark_done",j,"Bra jobbat! Grannen har fått besked.")); act("Avboka", ()=>rpc("cancel_job",j,"Jobbet är ledigt igen."), true); }
  if (j.status==="done" && mineP) act("Jag har Swishat "+kr(j.price)+" till Grannjobb", ()=>rpc("mark_paid",j,"Tack! Grannjobb betalar nu ut till den som gjort jobbet."));
  let who = "Upplagt av "+nameOf(j.created_by);
  if (j.taken_by) who += " · utförs av "+nameOf(j.taken_by);
  return el("article",{class:"card"},
    el("div",{class:"top"}, el("div",{}, el("div",{class:"cat"},j.category), el("h3",{},j.title)), el("div",{class:"price"}, kr(j.price))),
    j.description ? el("p",{},j.description) : null,
    el("div",{class:"meta"}, el("span",{},j.area), el("span",{},fmtDate(j.job_date)), el("span",{},j.duration), el("span",{},"Från "+j.min_age+" år")),
    el("span",{class:"status s-"+j.status}, STATUS[j.status]||j.status),
    el("div",{class:"split"}, "Utföraren får ", el("b",{},kr(netOf(j))), " · avgift till Grannjobb "+kr(feeOf(j))),
    (j.status==="done" && mineP) ? el("div",{class:"paybox"},
      el("div",{}, "Swisha ", el("b",{},kr(j.price)), " till Grannjobb: ", el("b",{},CFG.platformSwish||""), "."),
      el("div",{}, "Skriv meddelandet ”"+j.title.slice(0,40)+"”."),
      el("div",{}, "Vi betalar ut "+kr(netOf(j))+" till den som gjort jobbet och behåller "+kr(feeOf(j))+" i serviceavgift.")) : null,
    (j.status==="paid" && mineT) ? el("div",{class:"paybox"}, el("div",{}, "Kunden har betalat. Grannjobb Swishar ", el("b",{},kr(netOf(j))), " till dig inom kort.")) : null,
    el("div",{class:"who"},who),
    acts);
}
function emptyBox(title, text, cta){
  const b=el("div",{class:"empty"}, el("h3",{},title), el("p",{},text));
  if (cta) b.append(el("button",{class:"btn",type:"button",onclick:()=>setView("post")},cta));
  return b;
}
function grid(list){ const g=el("div",{class:"grid"}); list.forEach(j=>g.append(card(j))); return g; }

function render(){
  const fl=$("#find-list"); fl.textContent="";
  if (!state.loaded) fl.append(emptyBox("Hämtar jobb…","Lediga uppdrag i grannskapet visas här."));
  else {
    const open = state.jobs.filter(j=>j.status==="open" && (state.cat==="Alla"||j.category===state.cat));
    fl.append(open.length ? grid(open) : emptyBox(state.cat==="Alla"?"Inga lediga jobb just nu":"Inga lediga jobb i "+state.cat.toLowerCase(),"Har du något som behöver göras? Lägg upp det så ser ungdomar i området det direkt.","Lägg upp ett jobb"));
  }
  const ml=$("#mine-list"); ml.textContent="";
  const taken = state.jobs.filter(j=>j.taken_by===me());
  const posted = state.jobs.filter(j=>j.created_by===me());
  ml.append(el("h2",{class:"section-h"},"Jobb jag utför"));
  ml.append(taken.length ? grid(taken) : emptyBox("Du har inte tagit något jobb än","Gå till Hitta jobb och välj ett uppdrag nära dig."));
  ml.append(el("h2",{class:"section-h"},"Jobb jag lagt upp"));
  ml.append(posted.length ? grid(posted) : emptyBox("Du har inte lagt upp något jobb","Behöver du hjälp med snön eller gräset?","Lägg upp ett jobb"));
  const sum = (arr, st) => arr.filter(j=>st.includes(j.status)).reduce((s,j)=>s+netOf(j),0);
  $("#earn").textContent = kr(sum(taken,["settled"]));
  $("#earn-sub").textContent = taken.length ? `Utbetalt till dig. ${kr(sum(taken,["done","paid"]))} väntar på utbetalning · ${kr(sum(taken,["taken"]))} bokat` : "Ta ditt första jobb för att börja tjäna.";
  $("#swish-status").textContent = state.swish ? "Sparat. Hit betalar Grannjobb ut dina pengar. Bara du och Grannjobb kan se numret." : "Behövs innan du tar ett jobb, så att vi kan betala ut till dig. Bara du och Grannjobb kan se numret.";
  renderAdmin();
}

// ---------- Admin ----------
function stat(label,val,sub){ return el("div",{class:"panel"}, el("div",{class:"cat"},label), el("div",{class:"earn"},val), el("div",{class:"earn-sub"},sub)); }
function payoutRow(p){
  const done = p.status==="settled";
  return el("div",{class:"prow"},
    el("div",{}, el("b",{},p.title), el("div",{class:"split"}, (p.worker_name||"Okänd")+" · Swish "+(p.swish?fmtPhone(p.swish):"saknas")+" · avgift "+kr(p.fee))),
    el("div",{class:"price"}, kr(p.worker_pay)),
    done ? el("span",{class:"status s-settled"},"Utbetalt")
         : el("button",{class:"btn",type:"button",onclick:async e=>{ const b=e.currentTarget; b.disabled=true; try { await rpc("mark_settled",{id:p.job_id},"Markerat som utbetalt."); } catch(err){ toast(errText(err)); b.disabled=false; } }},"Utbetalt"));
}
function renderAdmin(){
  const al=$("#admin-list"); al.textContent="";
  if (!isAdmin()) return;
  const paid=state.payouts.filter(p=>p.status==="paid"), settled=state.payouts.filter(p=>p.status==="settled");
  const done=state.jobs.filter(j=>j.status==="done");
  al.append(el("div",{class:"stats"},
    stat("Grannjobbs intäkter", kr(state.payouts.reduce((s,p)=>s+p.fee,0)), "10 % av betalda jobb"),
    stat("Att betala ut", kr(paid.reduce((s,p)=>s+p.worker_pay,0)), paid.length+" jobb"),
    stat("Väntar på kunden", kr(done.reduce((s,j)=>s+j.price,0)), done.length+" jobb")));
  al.append(el("h2",{class:"section-h"},"Att betala ut"));
  if (!paid.length) al.append(emptyBox("Inget att betala ut","När en kund har Swishat Grannjobb dyker jobbet upp här, med beloppet och utförarens Swishnummer."));
  else { const t=el("div",{class:"payouts"}); paid.forEach(p=>t.append(payoutRow(p))); al.append(t); }
  al.append(el("h2",{class:"section-h"},"Utbetalda"));
  if (!settled.length) al.append(el("p",{class:"split"},"Inga utbetalningar än."));
  else { const t=el("div",{class:"payouts"}); settled.forEach(p=>t.append(payoutRow(p))); al.append(t); }
}

// ---------- Data ----------
async function rpc(fn, j, msg){
  const { error } = await sb.rpc(fn, {job: j.id});
  if (error) throw error;
  toast(msg); await loadJobs(); if (isAdmin()) await loadPayouts();
}
async function removeJob(j){
  const { error } = await sb.from("jobs").delete().eq("id", j.id);
  if (error) throw error;
  toast("Jobbet är borttaget."); await loadJobs();
}
async function loadJobs(){
  const { data, error } = await sb.from("jobs").select("*").order("created_at",{ascending:false});
  if (error){ banner("Jobben kunde inte hämtas. "+errText(error)); return; }
  state.jobs = data; state.loaded = true; banner("");
  render(); loadNames();
}
async function loadNames(){
  const ids=[...new Set(state.jobs.flatMap(j=>[j.created_by,j.taken_by]).filter(id=>id && !(id in state.names)))];
  if (!ids.length) return;
  const { data } = await sb.rpc("profile_names",{ids});
  (data||[]).forEach(r=>state.names[r.id]=r.name);
  render();
}
async function loadPayouts(){
  if (!isAdmin()) return;
  const { data, error } = await sb.rpc("admin_payouts");
  if (!error){ state.payouts=data||[]; render(); }
}
async function loadMe(){
  const [{data:prof},{data:pay}] = await Promise.all([
    sb.from("profiles").select("id,name,birth_year,is_admin").eq("id",me()).maybeSingle(),
    sb.from("payout_details").select("swish").eq("user_id",me()).maybeSingle()
  ]);
  state.profile = prof; state.swish = pay?.swish || "";
  $("#swish-in").value = fmtPhone(state.swish);
}

let channel=null, reloadT=null;
function subscribe(){
  if (channel) return;
  channel = sb.channel("jobs").on("postgres_changes",{event:"*",schema:"public",table:"jobs"},()=>{
    clearTimeout(reloadT); reloadT=setTimeout(()=>{ loadJobs(); if (isAdmin() && state.view==="admin") loadPayouts(); },300);
  }).subscribe();
}

$("#swish-save").addEventListener("click", async e=>{
  const n=$("#swish-in").value.replace(/\D/g,"");
  if (!/^07\d{8}$/.test(n)) return toast("Skriv ett mobilnummer, till exempel 070-123 45 67.");
  const b=e.currentTarget; b.disabled=true;
  const { error } = await sb.from("payout_details").upsert({user_id:me(), swish:n, updated_at:new Date().toISOString()});
  b.disabled=false;
  if (error) return toast(errText(error));
  state.swish=n; $("#swish-in").value=fmtPhone(n); toast("Swishnumret är sparat."); render();
});

function updateSplit(){
  const p=Math.round(Number($("#f-price").value));
  $("#f-split").textContent = p>=20 ? `Utföraren får ${kr(p-Math.round(p*FEE))} och Grannjobb får ${kr(Math.round(p*FEE))} (10 %).` : "Ange en ersättning så ser du hur den fördelas.";
}
$("#f-price").addEventListener("input",updateSplit);

$("#post-form").addEventListener("submit", async e=>{
  e.preventDefault(); showErr("#form-err");
  const v = {title:$("#f-title").value.trim(), category:$("#f-cat").value, price:Math.round(Number($("#f-price").value)), area:$("#f-area").value.trim(), job_date:$("#f-when").value, min_age:Number($("#f-age").value), duration:$("#f-dur").value, description:$("#f-desc").value.trim()};
  const p=[];
  if (!v.title) p.push("vad som ska göras");
  if (!(v.price>=20 && v.price<=5000)) p.push("en ersättning mellan 20 och 5 000 kr");
  if (!v.area) p.push("område");
  if (!v.job_date) p.push("datum");
  if (!$("#f-ok").checked) p.push("att du godkänner betalning via Swish");
  if (p.length) return showErr("#form-err","Fyll i "+p.join(", ")+".");
  const btn=$("#f-submit"); btn.disabled=true;
  const { error } = await sb.from("jobs").insert(v);
  btn.disabled=false;
  if (error) return showErr("#form-err", errText(error));
  e.target.reset(); resetDate(); updateSplit();
  toast("Jobbet är publicerat."); await loadJobs(); setView("find");
});

// ---------- Start ----------
buildFilters();
async function onSession(session){
  const was = me();
  state.session = session;
  if (!session){ $("#toast").hidden=true; state.profile=null; state.jobs=[]; state.payouts=[]; state.loaded=false; state.swish=""; if (channel){ sb.removeChannel(channel); channel=null; } route(); return; }
  if (was !== session.user.id){ await loadMe(); route(); await loadJobs(); subscribe(); }
  else route();
}
sb.auth.onAuthStateChange((event, session)=>{
  if (event==="PASSWORD_RECOVERY") state.recovery = true;
  setTimeout(()=>onSession(session)); // undvik att anropa Supabase inne i callbacken
});
}
