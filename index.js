// MONTHELE RIDES v12.2 - WhatsApp e-hailing for Sekhukhune (CommonJS, Baileys + Express + Supabase)
'use strict';
const express=require('express');const QRCode=require('qrcode');
const {default:makeWASocket,useMultiFileAuthState,DisconnectReason,fetchLatestBaileysVersion,makeCacheableSignalKeyStore}=require('@whiskeysockets/baileys');
const pino=require('pino');const fs=require('fs');const path=require('path');
const {createClient}=require('@supabase/supabase-js');
const supabase=process.env.SUPABASE_SECRET_KEY?createClient('https://gkqrzomlmanwiqxgkmse.supabase.co',process.env.SUPABASE_SECRET_KEY):null;

const PAIR_NUMBER='27650279030',OWNER='27799688463',BOOKING_NUMBER='0650279030';
const EMAIL='selaomore@gmail.com',PAYSHAP='0799688463',SLOGAN='Stay The Course';
const PAYOUT_DAY='Friday 18:00',COMMISSION=0.20,AUTH='auth_both',DB_PATH=path.join(__dirname,'db.json');
const PROMOS={'MONTHELE10':0.10,'FIRST':15,'SAVER20':0.20};
const PORT=process.env.PORT||3000;
const OFFER_MS=60000,NOSHOW_WAIT=5*60000,STOP_FEE=10;

const log=(...a)=>{try{console.log(new Date().toISOString(),...a);}catch(e){}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const round2=n=>Math.round((Number(n)||0)*100)/100;
const R=n=>{const v=round2(n);return 'R'+(Number.isInteger(v)?v:v.toFixed(2));};
const WAL=n=>(n<0?'-':'')+R(Math.abs(n));
const pad=n=>String(n).padStart(2,'0');
process.on('uncaughtException',e=>log('uncaught',e&&e.stack||e));
process.on('unhandledRejection',e=>log('unhandled',e&&e.stack||e));

function sast(ts){const d=new Date((ts||Date.now())+7200000);return{y:d.getUTCFullYear(),mo:d.getUTCMonth(),d:d.getUTCDate(),h:d.getUTCHours(),mi:d.getUTCMinutes(),dow:d.getUTCDay()};}
function dayKey(ts){const s=sast(ts);return s.y+'-'+pad(s.mo+1)+'-'+pad(s.d);}
function weekKey(ts){const s=sast(ts);const back=(s.dow+6)%7;const m=new Date(Date.UTC(s.y,s.mo,s.d-back));return m.getUTCFullYear()+'-'+pad(m.getUTCMonth()+1)+'-'+pad(m.getUTCDate());}
function prevWeekKey(ts){return weekKey((ts||Date.now())-7*86400000);}
function fromSast(y,mo,d,h,mi){return Date.UTC(y,mo,d,h-2,mi);}

let DB={users:{},drivers:{},trips:{},ledger:{ownerTotal:0},nextTripId:1000,ownerId:'',ownerJid:'',learned:[],weeks:{},sched:{},refs:{}};
function loadDB(){
  const rd=f=>{try{if(fs.existsSync(f)){const j=JSON.parse(fs.readFileSync(f,'utf8'));if(j&&typeof j==='object')return j;}}catch(e){log('DB read fail',f,e.message);}return null;};
  const j=rd(DB_PATH)||rd(DB_PATH+'.bak');if(j)DB={...DB,...j};
  for(const k of ['users','drivers','trips','weeks','sched','refs'])if(!DB[k]||typeof DB[k]!=='object')DB[k]={};
  if(!DB.ledger||typeof DB.ledger!=='object')DB.ledger={};
  DB.ledger.ownerTotal=Number(DB.ledger.ownerTotal)||0;DB.ledger.received=Number(DB.ledger.received)||0;
  if(!Array.isArray(DB.ledger.entries))DB.ledger.entries=[];
  if(!Array.isArray(DB.learned))DB.learned=[];
  if(!DB.nextTripId||isNaN(DB.nextTripId))DB.nextTripId=1000;
  if(!DB.sched.rem)DB.sched.rem={};
}
let dirty=false,saveTimer=null,sbTimer=null;
function sbSave(){if(!supabase)return;clearTimeout(sbTimer);sbTimer=setTimeout(async()=>{try{await supabase.from('bot_state').upsert({id:'monthele',data:DB});}catch(e){log('Supabase save',e.message);}},2000);}
async function sbLoad(){if(!supabase)return;try{const {data,error}=await supabase.from('bot_state').select('data').eq('id','monthele').single();if(!error&&data&&data.data){DB={...DB,...data.data};log('Supabase DB loaded');}}catch(e){log('Supabase load',e.message);}}
function flush(){if(!dirty)return;try{const tmp=DB_PATH+'.tmp';fs.writeFileSync(tmp,JSON.stringify(DB));fs.renameSync(tmp,DB_PATH);dirty=false;}catch(e){log('save fail',e.message);}}
function save(){dirty=true;sbSave();if(saveTimer)return;saveTimer=setTimeout(()=>{saveTimer=null;flush();},300);}
function pushLedger(e){e.ts=Date.now();DB.ledger.entries.push(e);if(DB.ledger.entries.length>3000)DB.ledger.entries.splice(0,DB.ledger.entries.length-3000);}
loadDB();sbLoad();
if(!Array.isArray(DB.complaints))DB.complaints=[];
if(!DB.promos||typeof DB.promos!=='object')DB.promos={};
Object.assign(PROMOS,DB.promos);
function getUser(p){
  const def={trips:0,points:0,credit:0,ratingPending:false,ratingTrip:'',lastMsg:0,lastTrip:'',lang:'en',favs:{},noShows:0,cancels:0,blocked:false,rSum:0,rCount:0,usedPromos:{},promo:'',ref:'',referredBy:'',refPaid:false,jid:'',liveLink:'',sosUntil:0,contact:''};
  let u=DB.users[p];if(!u||typeof u!=='object'){u=DB.users[p]={};}
  for(const k of Object.keys(def))if(u[k]===undefined)u[k]=(typeof def[k]==='object')?JSON.parse(JSON.stringify(def[k])):def[k];
  return u;
}
function getDriver(p){
  if(!DB.drivers[p])DB.drivers[p]={};const d=DB.drivers[p];
  const def={name:'',plate:'',car:'',area:'',status:'OFFLINE',wallet:0,trips:0,approved:false,suspended:false,jid:'',blocked:false,blockReason:'',blockedWeek:'',loc:null,rSum:0,rCount:0,cancels:0,claims:[],lastTrip:''};
  for(const k of Object.keys(def))if(d[k]===undefined)d[k]=def[k];
  return d;
}
function findDriver(p){const d=DB.drivers[p];return(d&&d.name)?getDriver(p):null;}
function debtOf(d){return Math.max(0,round2(-(d.wallet||0)));}
function getWeek(wk,p){if(!DB.weeks[wk])DB.weeks[wk]={};if(!DB.weeks[wk][p])DB.weeks[wk][p]={trips:0,fare:0,commission:0,net:0,paid:0,blocked:false};return DB.weeks[wk][p];}
function normPhone(s){let d=String(s||'').replace(/\D/g,'');if(d.length===10&&d[0]==='0')return '27'+d.slice(1);if(d.length===9)return '27'+d;return d;}
function jidFor(p){return(DB.drivers[p]&&DB.drivers[p].jid)||(DB.users[p]&&DB.users[p].jid)||p+'@s.whatsapp.net';}

const PLACES=[],NORMS=[],CORES=[],PLACE_KEYS=new Set(),BYNORM=new Map();
let CSV_COUNT=0,LEARNED_COUNT=0,CSV_STATE='not loaded';
function norm(s){let t=String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();t=t.replace(/\b(?:str|st)\b/g,'street').replace(/\brd\b/g,'road').replace(/\bave\b/g,'avenue');return t.replace(/[^a-z0-9]/g,'');}
function core(n){return n.replace(/^(?:ga|ka|kwa)(?=.{4,})/,'');}
function addPlace(name,lat,lon){
  name=String(name||'').replace(/\s+/g,' ').trim();lat=Number(lat);lon=Number(lon);
  if(name.length<2||!isFinite(lat)||!isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))return false;
  const n=norm(name);if(n.length<2)return false;
  const k=n+'|'+lat.toFixed(4)+'|'+lon.toFixed(4);if(PLACE_KEYS.has(k))return false;PLACE_KEYS.add(k);
  const i=PLACES.length;PLACES.push({name,lat,lon});NORMS.push(n);CORES.push(core(n));
  let a=BYNORM.get(n);if(!a){a=[];BYNORM.set(n,a);}a.push(i);return true;
}
function parseCSVLine(l){const out=[];let cur='',q=false;for(let i=0;i<l.length;i++){const c=l[i];if(q){if(c==='"'){if(l[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=c;}else if(c==='"')q=true;else if(c===','){out.push(cur);cur='';}else cur+=c;}out.push(cur);return out;}
const SEED=[['Pick and Shovel Marishane',-24.724648,29.729884],['Pick n Shovel',-24.724648,29.729884],['140 Monthele Street',-24.73122,29.732473],['Monthele Rides HQ',-24.73122,29.732473],['Jane Furse Crossing',-24.75085,29.867655],['Jane Furse Plaza',-24.755163,29.856517],['Jane Furse Hospital',-24.76269,29.8676],['Mamone Supermarket',-24.718128,29.801774],['Ga-Tisane',-24.716941,29.787614],['Ga-Marishane',-24.7167,29.7333]];
function loadCSV(){
  for(const s of SEED)addPlace(s[0],s[1],s[2]);
  const base=PLACES.length;
  try{
    const p=path.join(__dirname,'places.csv');
    if(!fs.existsSync(p)){CSV_STATE='places.csv NOT FOUND';log(CSV_STATE);}
    else{
      const raw=fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'');const lines=raw.split(/\r?\n/);
      let ni=0,la=1,lo=2,start=0;
      if(lines.length){const h=parseCSVLine(lines[0]);if(h.length>=3&&isNaN(parseFloat(h[1]))){start=1;
        const a=h.findIndex(c=>/name|place|street|town|village/i.test(c)),b=h.findIndex(c=>/^\s*lat/i.test(c)),c2=h.findIndex(c=>/^\s*(lon|lng)/i.test(c));
        if(a>=0)ni=a;if(b>=0)la=b;if(c2>=0)lo=c2;}}
      for(let i=start;i<lines.length;i++){const l=lines[i];if(!l||l.length<5)continue;const a=parseCSVLine(l);if(a.length<3)continue;
        let lat=parseFloat(a[la]),lon=parseFloat(a[lo]);if(isNaN(lat)||isNaN(lon))continue;
        if(Math.abs(lat)>90&&Math.abs(lon)<=90){const t=lat;lat=lon;lon=t;}
        addPlace(a[ni],lat,lon);}
      CSV_STATE='loaded';
    }
  }catch(e){CSV_STATE='error '+e.message;log('CSV error',e.message);}
  CSV_COUNT=PLACES.length-base;
  for(const p of DB.learned||[])if(p&&addPlace(p.name,p.lat,p.lon))LEARNED_COUNT++;
  log('Places',PLACES.length,'(csv',CSV_COUNT,'learned',LEARNED_COUNT+')');
}
loadCSV();
function learnPlace(name,lat,lon){
  name=String(name||'').replace(/\s+/g,' ').trim().slice(0,60);if(name.length<3)return false;
  if(addPlace(name,lat,lon)){DB.learned.push({name,lat,lon});LEARNED_COUNT++;save();return true;}return false;
}
function haversine(a,b){const R6=6371,dLat=(b.lat-a.lat)*Math.PI/180,dLon=(b.lon-a.lon)*Math.PI/180,x=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;return 2*R6*Math.asin(Math.sqrt(x));}
function pickNearest(idxs,ref){if(!ref||idxs.length===1)return PLACES[idxs[0]];let b=idxs[0],bd=Infinity;for(const i of idxs){const d=haversine(ref,PLACES[i]);if(d<bd){bd=d;b=i;}}return PLACES[b];}
function uniqueByName(idxs,max){const seen=new Set(),out=[];for(const i of idxs){if(seen.has(NORMS[i]))continue;seen.add(NORMS[i]);out.push(PLACES[i]);if(out.length>=max)break;}return out;}
function searchPlaces(text,ref){
  const q=norm(text);if(q.length<2)return{kind:'none',list:[]};const qc=core(q);
  let ex=BYNORM.get(q)||[];
  if(!ex.length){const alt=[];for(let i=0;i<NORMS.length;i++){if(CORES[i]===q||NORMS[i]===qc||CORES[i]===qc){alt.push(i);if(alt.length>=20)break;}}ex=alt;}
  if(ex.length)return{kind:'found',place:pickNearest(ex,ref)};
  if(q.length>=3){
    const part=[];
    for(let i=0;i<NORMS.length;i++){const n=NORMS[i];let r=-1;if(n.startsWith(q))r=0;else if(n.includes(q))r=1;else if(n.length>=4&&q.includes(n))r=2;if(r>=0){part.push([r,Math.abs(n.length-q.length),i]);if(part.length>=3000)break;}}
    if(part.length){part.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const u=uniqueByName(part.map(x=>x[2]),5);
      const all=new Set(part.map(x=>NORMS[x[2]]));
      if(all.size===1)return{kind:'found',place:pickNearest(part.map(x=>x[2]),ref)};
      return{kind:'list',list:u};}
  }
  const qb=new Set();for(let i=0;i<q.length-1;i++)qb.add(q.slice(i,i+2));const ql=Math.max(1,q.length-1);
  let top=[];
  for(let i=0;i<NORMS.length;i++){const n=NORMS[i];let hits=0;for(let k=0;k<n.length-1;k++)if(qb.has(n.slice(k,k+2)))hits++;
    const sc=2*Math.min(hits,ql)/(ql+Math.max(1,n.length-1));
    if(sc>=0.25&&(top.length<12||sc>top[top.length-1][0])){top.push([sc,i]);top.sort((a,b)=>b[0]-a[0]);if(top.length>12)top.pop();}}
  if(!top.length)return{kind:'none',list:[]};
  const list=uniqueByName(top.map(x=>x[1]),5);
  const best=top[0][0],second=top.find(x=>NORMS[x[1]]!==NORMS[top[0][1]]);
  if(best>=0.85&&(!second||second[0]<best-0.1)){
    return{kind:'found',place:pickNearest(top.filter(x=>NORMS[x[1]]===NORMS[top[0][1]]).map(x=>x[1]),ref)};
  }
  return{kind:'list',list};
}
// ---------------------------------------------------------------------
// RESTORED BLOCK (was missing/corrupted in the uploaded file - see notes)
// Bilingual (English / Sepedi) text templates
function tx(user,key,extra){
  const lang=(user&&user.lang)==='nso'?'nso':'en';
  const EN={
    hi:'Hi! Where are you? Type your pickup place name or send a location pin.',
    searching:'Searching for the nearest driver...',
    cancelled:'Cancelled. Type Hi to book again.',
    live:nm=>'Pickup: '+nm+'. Please share your LIVE location now (WhatsApp: Attach > Location > Share Live Location) so we can find your nearest driver.',
    pax:'What kind of trip?\n1 Solo\n2 Group (2-6 people)\n3 Parcel\nReply 1, 2 or 3 (or STOP to add another stop first)',
    liveOn:'Live location ON. Where are you going? Type the destination name or send a location pin.',
    livePin:'Please share your LIVE location (not just a pin). Attach > Location > Share Live Location.',
    liveReq:'Please share your live location first. Attach > Location > Share Live Location.',
    notFound:nm=>'Could not find "'+nm+'" exactly.',
    similar:'Did you mean one of these?',
    yes:'Reply YES to book, OFFER R(amount) to negotiate the price, or 2 to cancel.',
    where:type=>'Where are you? ('+type+' booking) Type your pickup place name or send a location pin.',
    thanks:n=>'Thanks, you rated the driver '+n+'/5.'
  };
  const NSO={
    hi:'Dumela! O kae? Ngwala leina la lefelo leo o lego go lona goba o romele pine ya lefelo.',
    searching:'Re nyaka moemedi yo a lego kgaufsi...',
    cancelled:'Go sa tšwelele pele. Ngwala Hi gore o thome gape.',
    live:nm=>'Lefelo la go tloga: '+nm+'. Ka kgopelo, abelana ka lefelo la gago la LIVE gore re kgone go go hwetša moemedi yo a lego kgaufsi.',
    pax:'Leeto la mohuta mang?\n1 Motho a tee\n2 Sehlopha (batho ba 2-6)\n3 Parsele\nAraba 1, 2 goba 3 (goba STOP go oketsa lefelo le lengwe)',
    liveOn:'Lefelo la LIVE le šomile. O ya kae? Ngwala leina la lefelo leo o yago go lona goba o romele pine.',
    livePin:'Ka kgopelo abelana ka lefelo la LIVE (e sego fela pine). Attach > Location > Share Live Location.',
    liveReq:'Ka kgopelo abelana ka lefelo la gago la LIVE pele.',
    notFound:nm=>'Ga ke kgone go hwetša "'+nm+'" ka nepagalo.',
    similar:'Na o be o re:',
    yes:'Araba YES go beeletša, OFFER R(tšhelete) go kgokgontšha theko, goba 2 go khansela.',
    where:type=>'O kae? (go beeletša '+type+') Ngwala leina la lefelo leo o lego go lona goba o romele pine.',
    thanks:n=>'Re a leboga, o lekotše moemedi '+n+'/5.'
  };
  const pack=lang==='nso'?NSO:EN;
  const v=pack[key];
  if(typeof v==='function')return v(extra);
  return v||'';
}
// Optional sub-area menus: MENUS[norm(placeName)] = [list of specific spots].
// Left empty - none were recovered. Add entries like:
// MENUS[norm('Jane Furse Plaza')]=['Main entrance','Taxi rank side','Bank side'];
const MENUS={};
function findExact(name){const n=norm(name);const idxs=BYNORM.get(n);return(idxs&&idxs.length)?PLACES[idxs[0]]:null;}
// Fare calculation - PLACEHOLDER pricing, calibrate to your market.
// type: SOLO | ZOOM | VIP | GROUP | PARCEL ; shared: SPLIT fare; runAt: scheduled trip time (for surge)
function calcFare(km,type,shared,runAt){
  const BASE=20,PER_KM=6.5;
  const MULT={SOLO:1,ZOOM:0.85,VIP:1.6,GROUP:1.3,PARCEL:0.9}[type]||1;
  let fare=(BASE+PER_KM*km)*MULT;
  if(shared)fare*=0.65;
  const s=sast(runAt||Date.now());
  const peak=(s.h>=6&&s.h<8)||(s.h>=16&&s.h<19);
  const surge=peak?1.3:1;
  fare*=surge;
  fare=Math.max(29,Math.round(fare));
  return{fare,surge};
}
// WhatsApp connection state (declared here so they exist before any function closing over them runs)
let sock=null,isConnected=false,starting=false,gen=0,attempts=0;
let lastQR='',lastCode='',qrAt=0,lastCodeAt=0,lastConnectedAt=0,lastRestartAt=0,registered=false;
let pairTimer=null,restartTimer=null;
// Outbound message queue - messages sent while the socket is down are queued and flushed on reconnect.
const outbox=[];
// Baileys 7.x can ask for the content of a message we sent earlier (retry/re-encrypt). Keep a short cache.
const sentMsgCache=new Map();
function cacheSent(jid,id,text){if(!id)return;sentMsgCache.set(jid+'|'+id,{conversation:text});if(sentMsgCache.size>500){const k=sentMsgCache.keys().next().value;sentMsgCache.delete(k);}}
async function sendJid(jid,text){
  if(!jid)return false;
  if(!sock||!isConnected){outbox.push({jid,text,ts:Date.now()});if(outbox.length>500)outbox.shift();return false;}
  try{const sent=await sock.sendMessage(jid,{text});if(sent&&sent.key)cacheSent(jid,sent.key.id,text);return true;}
  catch(e){log('sendJid fail',e.message);outbox.push({jid,text,ts:Date.now()});if(outbox.length>500)outbox.shift();return false;}
}
async function flushOutbox(){
  if(!sock||!isConnected||!outbox.length)return;
  const items=outbox.splice(0,outbox.length);
  for(const it of items){
    if(Date.now()-it.ts>24*3600000)continue;
    try{const sent=await sock.sendMessage(it.jid,{text:it.text});if(sent&&sent.key)cacheSent(it.jid,sent.key.id,it.text);}catch(e){log('flushOutbox fail',e.message);outbox.push(it);}
    await sleep(250);
  }
}
async function notifyPhone(phone,text){if(!phone)return false;return sendJid(jidFor(phone),text);}
async function notifyOwner(text){if(DB.ownerJid)return sendJid(DB.ownerJid,text);return notifyPhone(DB.ownerId||OWNER,text);}
// ---------------------------------------------------------------------
  const timers={};
function clearT(id){if(timers[id]){clearTimeout(timers[id]);delete timers[id];}}
function activeTripOf(p){return Object.values(DB.trips).find(t=>(t.rider===p||t.driver===p)&&['WAITING','ACCEPTED','ARRIVED','ON_TRIP'].includes(t.status));}
function riderOpenTrips(p){return Object.values(DB.trips).filter(t=>t.rider===p&&['SCHEDULED','WAITING','ACCEPTED','ARRIVED','ON_TRIP','NO_DRIVER'].includes(t.status));}
function ratingText(d){return d.rCount?(Math.round(d.rSum/d.rCount*10)/10)+'/5':'new';}
function drvFree(d){return(d.blocked||d.suspended||!d.approved)?'OFFLINE':'ONLINE';}
function blockMsg(d){return 'BLOCKED. You owe '+R(debtOf(d))+'. Pay Payshap '+PAYSHAP+' then send PAID amount. After owner CONFIRM PAYMENT of the full amount you can go ONLINE.';}
function canWork(d){if(!d.approved)return 'Not approved';if(d.suspended)return 'Suspended. Call '+BOOKING_NUMBER;if(d.blocked)return blockMsg(d);return '';}
function nearbyDrivers(t){
  const out=[];
  for(const [p,d] of Object.entries(DB.drivers)){
    if(!d||!d.name||d.status!=='ONLINE'||!d.approved||d.suspended||d.blocked||p===t.rider)continue;
    if((t.offered||[]).includes(p)||(t.excluded||[]).includes(p))continue;
    let dist=Infinity;if(d.loc&&Date.now()-d.loc.ts<20*60000&&t.pickupGPS)dist=haversine(d.loc,t.pickupGPS);
    out.push({p,d,dist});
  }
  out.sort((a,b)=>a.dist===b.dist?(a.d.trips||0)-(b.d.trips||0):a.dist-b.dist);return out;
}
async function dispatch(id){
  clearT(id);const t=DB.trips[id];if(!t||t.status!=='WAITING')return;
  t.offered=t.offered||[];const c=nearbyDrivers(t);
  if(!c.length){
    if(t.offered.length){t.offered=[];t.rounds=(t.rounds||0)+1;}else t.empty=(t.empty||0)+1;
    if((t.rounds||0)>=2||(t.empty||0)>=6){t.status='NO_DRIVER';t.current='';save();
      await sendJid(t.riderJid,'No driver available now. Type RETRY or CANCEL. Support '+BOOKING_NUMBER);
      await notifyOwner('No driver for trip #'+id+' '+t.from+' to '+t.to+' '+R(t.price));return;}
    if(!t.noticed){t.noticed=true;await sendJid(t.riderJid,tx(getUser(t.rider),'searching'));}
    save();timers[id]=setTimeout(()=>dispatch(id).catch(e=>log('dispatch',e.message)),t.offered.length?20000:30000);return;
  }
  const {p,d,dist}=c[0];t.offered.push(p);t.current=p;t.offerAt=Date.now();save();
  const away=isFinite(dist)?'\nPickup '+(Math.round(dist*13)/10)+'km from you':'';
  const extra=(t.stops&&t.stops.length?'\nStops: '+t.stops.join(', '):'')+(t.pax?'\nPassengers: '+t.pax:'')+(t.note?'\nParcel: '+t.note:'');
  await sendJid(d.jid||p+'@s.whatsapp.net','TRIP #'+id+' '+t.from+' to '+t.to+'\n'+R(t.price)+' '+t.km+'km '+t.type+(t.shared?' SPLIT':'')+'\nPay: '+(t.pay||'CASH')+extra+away+'\n'+(t.pickupLink||'')+'\nACCEPT '+id+' or DECLINE '+id+' (60s)');
  timers[id]=setTimeout(()=>offerTimeout(id,p).catch(e=>log('offerTimeout',e.message)),OFFER_MS);
}
async function offerTimeout(id,p){const t=DB.trips[id];if(!t||t.status!=='WAITING'||t.current!==p)return;await notifyPhone(p,'Trip #'+id+' expired.');await dispatch(id);}
function etaMin(d,t){if(d.loc&&Date.now()-d.loc.ts<20*60000&&t.pickupGPS)return Math.max(2,Math.round(haversine(d.loc,t.pickupGPS)*1.3/35*60));return 0;}
async function acceptTrip(phone,d,id,reply){
  const t=DB.trips[id];
  if(!t||t.status!=='WAITING'||t.current!==phone){await reply('Not waiting');return;}
  clearT(id);t.status='ACCEPTED';t.driver=phone;t.acceptedAt=Date.now();d.status='BUSY';d.lastTrip=id;
  const eta=etaMin(d,t);t.eta=eta;save();
  await reply('ACCEPTED #'+id+' '+t.from+'\n'+(t.pickupLink||'')+'\nAsk rider for the 4-digit code. ARRIVED when there, then START code. ETA minutes: ETA 5');
  {const ru=getUser(t.rider);if(ru.contact)notifyPhone(normPhone(ru.contact),'Monthele Rides: '+t.rider+' is on a trip.\n'+t.from+' to '+t.to+'\nDriver '+d.name+' '+d.car+' '+d.plate).catch(()=>{});}
  await sendJid(t.riderJid,'Driver '+d.name+' '+d.car+' '+d.plate+' ('+ratingText(d)+')\nCode '+t.code+(eta?'\nETA about '+eta+' min':'')+'\nShare trip: SHARE 07xxxxxxxx. SOS for help.');
}
async function cancelTrip(t,role,reason){
  clearT(t.id);const drv=t.driver?DB.drivers[t.driver]:null;reason=reason||'';
  if(role==='driver'&&['ACCEPTED','ARRIVED'].includes(t.status)){
    if(drv){drv.cancels=(drv.cancels||0)+1;drv.status=drvFree(drv);}
    t.excluded=(t.excluded||[]).concat([t.driver]);t.history=(t.history||[]).concat([{driver:t.driver,reason,ts:Date.now()}]);
    t.driver='';t.current='';t.status='WAITING';t.empty=0;t.rounds=0;t.offered=[];save();
    await sendJid(t.riderJid,'Your driver cancelled ('+reason+'). Finding another driver.');
    await dispatch(t.id);return;
  }
  t.status='CANCELLED';t.cancelBy=role;t.cancelReason=reason;
  if(drv&&drv.status==='BUSY')drv.status=drvFree(drv);
  if(role==='rider'){const u=getUser(t.rider);u.cancels=(u.cancels||0)+1;if(t.driver)await notifyPhone(t.driver,'Trip #'+t.id+' cancelled by rider. '+reason);}
  else if(t.riderJid)await sendJid(t.riderJid,'Trip #'+t.id+' cancelled. '+reason);
  save();
}
function nextRunAt(ts,rep){let n=ts+86400000;if(rep==='WEEKLY')return ts+7*86400000;if(rep==='WEEKDAYS'){while([0,6].includes(sast(n).dow))n+=86400000;}return n;}
async function activateScheduled(t){
  const u=getUser(t.rider);
  if(u.loc&&Date.now()-u.loc.ts<30*60000)t.pickupGPS={lat:u.loc.lat,lon:u.loc.lon};
  t.status='WAITING';t.offered=[];t.excluded=[];t.empty=0;t.rounds=0;save();
  await sendJid(t.riderJid,'Your scheduled ride #'+t.id+' is starting now. '+tx(u,'searching'));
  if(t.repeat){const id=String(DB.nextTripId++);const n=nextRunAt(t.runAt,t.repeat);
    DB.trips[id]={...JSON.parse(JSON.stringify(t)),id,code:String(Math.floor(1000+Math.random()*9000)),status:'SCHEDULED',runAt:n,driver:'',current:'',offered:[],excluded:[],history:[],noticed:false,empty:0,rounds:0,created:Date.now()};
    save();}
  await dispatch(t.id);
}
function driversWorked(wk){return Object.entries(DB.weeks[wk]||{}).filter(([p,w])=>w.trips>0&&DB.drivers[p]);}
async function weeklyTick(){
  if(!isConnected)return;const now=Date.now(),s=sast(now),wk=weekKey(now);const rem=DB.sched.rem;
  const slots=[];
  if(s.dow===5&&s.h>=6)slots.push('fri');
  if(s.dow===6&&s.h>=9)slots.push('sat');
  if(s.dow===0&&s.h>=9)slots.push('sun1');
  if(s.dow===0&&s.h>=18)slots.push('sun2');
  for(const sl of slots){
    const key=wk+'|'+sl;if(rem[key])continue;rem[key]=true;save();
    const head={fri:'FRIDAY REMINDER',sat:'SATURDAY REMINDER',sun1:'SUNDAY FINAL WARNING',sun2:'LAST CALL - deadline tonight 23:59'}[sl];
    for(const [p] of driversWorked(wk)){const d=DB.drivers[p],debt=debtOf(d);if(debt<=0)continue;
      await notifyPhone(p,head+'\nYou worked this week and owe '+R(debt)+' commission.\nPay Payshap '+PAYSHAP+' then send: PAID '+debt+'\nPay between Friday and Sunday 23:59. If not paid in full you are BLOCKED Monday 00:01.');await sleep(400);}
  }
  const prev=prevWeekKey(now);
  if(s.dow>=1&&s.dow<=4&&!(s.dow===1&&s.h===0&&s.mi<1)&&DB.sched.blockedFor!==prev){
    const blocked=[];
    for(const [p,w] of driversWorked(prev)){const d=DB.drivers[p],debt=debtOf(d);if(debt>0&&!d.blocked){d.blocked=true;d.blockReason='WEEKLY';d.blockedWeek=prev;d.status='OFFLINE';w.blocked=true;blocked.push(p);
      pushLedger({type:'AUTOBLOCK',driver:p,amount:debt,week:prev});}}
    DB.sched.blockedFor=prev;save();
    for(const p of blocked)await notifyPhone(p,blockMsg(getDriver(p)));
    await notifyOwner('Monday auto-block for week '+prev+': '+(blocked.length?blocked.map(p=>DB.drivers[p].name+' '+p+' owes '+R(debtOf(DB.drivers[p]))).join('\n'):'none'));
  }
}
function weekLines(wk){
  const w=DB.weeks[wk]||{};const rows=Object.entries(w).filter(([p])=>DB.drivers[p]);
  if(!rows.length)return 'No data';
  return rows.map(([p,x])=>(DB.drivers[p].name||p)+' '+p+' trips '+x.trips+' fare '+R(x.fare)+' comm '+R(x.commission)+' paid '+R(x.paid)+' bal '+R(Math.max(0,x.commission-x.paid))+(x.blocked?' BLOCKED':'')).join('\n');
}
const clients={};
const seen=new Map();const flood=new Map();
function cleanName(t){return String(t||'').replace(/[\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().slice(0,60);}
function helpText(isOwner,isDrv){
  let s='MONTHELE RIDES - '+SLOGAN+'\nHi = book a ride\nZOOM / VIP / SPLIT / PRICE\nTRIPS, CANCEL, SHARE 07xxxxxxxx, SOS, SUPPORT\nFAV, FAV SAVE name, REPEAT, SCHEDULE 07:30 DAILY\nPOINTS, REDEEM, REFERRAL, REF code, PROMO code\nRECEIPT, HISTORY, WHEREIS (driver location)\nCONTACT 07xxxxxxxx (safety contact), REPORT / LOST message\nSEPEDI / ENGLISH\nDRIVER = register as driver';
  if(isDrv)s+='\n\nDRIVER: ONLINE OFFLINE ACCEPT id DECLINE id ARRIVED ETA 5 START code DONE NOSHOW CANCEL reason RATE 1-5 EARNINGS WEEK HISTORY WALLET DEBT PAID amount TOPUP amount PAYOUT';
  if(isOwner)s+='\n\nOWNER: drivers dash PLACES DEBTS WEEKLY STATUS APPROVE n SUSPEND n UNSUSPEND n BLOCK n UNBLOCK n CREDIT n amt CONFIRM PAYMENT n amt PAYOUTDONE n amt BLOCKRIDER n UNBLOCKRIDER n BROADCAST DRIVERS|RIDERS|ALL msg TRIP id RIDERS WHO n REPORTS PROMOADD code value PROMODEL code PROMOS MYID';
  return s;
}
function parseAmt(s){const v=parseFloat(String(s||'').replace(',','.').replace(/[^\d.]/g,''));return(isFinite(v)&&v>0&&v<100000)?round2(v):0;}
function resolveDriver(arg){const c=normPhone(arg);return DB.drivers[c]&&DB.drivers[c].name?c:'';}
async function handle(m){
  if(!m||!m.message||!m.key||m.key.fromMe)return;
  const from=m.key.remoteJid;if(!from||from.endsWith('@g.us')||from==='status@broadcast'||from.endsWith('@broadcast')||from.endsWith('@newsletter'))return;
  const id=m.key.id;if(id){if(seen.has(id))return;seen.set(id,1);if(seen.size>3000){const k=seen.keys().next().value;seen.delete(k);}}
  const ts=Number(m.messageTimestamp&&m.messageTimestamp.low!==undefined?m.messageTimestamp.low:m.messageTimestamp)||0;if(ts&&Date.now()/1000-ts>600)return;
  const phone=String(m.key.remoteJidAlt||from).split('@')[0].split(':')[0];
  const msg=m.message.ephemeralMessage?.message||m.message.viewOnceMessage?.message||m.message;
  const user=getUser(phone);user.jid=from;const drv=findDriver(phone);if(drv)drv.jid=from;
  const isOwner=(phone===OWNER||phone===DB.ownerId);if(isOwner&&DB.ownerJid!==from){DB.ownerJid=from;save();}
  const reply=t=>sendJid(from,t);
  const fl=flood.get(phone)||[];const now=Date.now();fl.push(now);while(fl.length&&now-fl[0]>10000)fl.shift();flood.set(phone,fl);
  if(user.mutedUntil&&now<user.mutedUntil)return;if(fl.length>15){user.mutedUntil=now+60000;return;}
  const live=msg.liveLocationMessage,pin=msg.locationMessage;
  if(live||pin){const l=live||pin;const lat=Number(l.degreesLatitude),lon=Number(l.degreesLongitude);
    if(!isFinite(lat)||!isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))return;
    return handleLocation({phone,from,user,drv,reply,isOwner,lat,lon,isLive:!!live});}
  const text=String(msg.conversation||msg.extendedTextMessage?.text||msg.imageMessage?.caption||'').trim().slice(0,500);
  if(!text)return;
  if(now-(user.lastMsg||0)<800)return;user.lastMsg=now;
  const ctx={phone,from,user,drv,reply,isOwner,text,lower:text.toLowerCase(),upper:text.toUpperCase()};
  const parts=text.split(/\s+/);ctx.cmd=parts[0].toUpperCase();ctx.args=parts.slice(1);ctx.arg=ctx.args.join(' ');
  try{await handleText(ctx);}catch(e){log('text err',e&&e.stack||e);try{await reply('Something went wrong. Type CANCEL then Hi, or SUPPORT '+BOOKING_NUMBER);}catch(x){}}
  save();
}
async function handleLocation(ctx){
  const {phone,user,drv,reply,lat,lon,isLive}=ctx;const c=clients[phone];const link='https://maps.google.com/?q='+lat+','+lon;
  if(isLive){user.liveLink=link;user.loc={lat,lon,ts:Date.now()};}
  if(drv){drv.loc={lat,lon,ts:Date.now()};}
  if(c)c.ts=Date.now();
  if(isLive&&c&&c.step==='pickup_live'){
    c.pickupGPS={lat,lon};c.pickupLink=link;
    if(c.learnName){learnPlace(c.learnName,lat,lon);c.learnName='';}
    if(c.dropoffGPS){c.step='passengers';await reply('Live location ON.\n'+tx(user,'pax'));}
    else{c.step='dropoff';await reply(tx(user,'liveOn'));}
    return;
  }
  if(!isLive&&c&&c.step==='pickup_live'){await reply(tx(user,'livePin'));return;}
  if(!isLive&&c&&/^(dropoff|stop)/.test(c.step)){
    const nm=c.dropLearn?cleanName(c.dropLearn):'';if(nm)learnPlace(nm,lat,lon);
    const place={name:nm||'GPS Pin',lat,lon};
    if(c.step.startsWith('stop')){c.stops=c.stops||[];c.stops.push(place);}else{c.dropoff=place.name;c.dropoffGPS={lat,lon};}
    c.dropLearn='';c.step='passengers';await reply(tx(user,'pax'));return;
  }
  if(!isLive){return;}
  if(user.sosUntil>Date.now()&&(!user.lastSosFwd||Date.now()-user.lastSosFwd>30000)){user.lastSosFwd=Date.now();await notifyOwner('SOS live '+phone+': '+link);}
  const t=DB.trips[user.lastTrip];
  if(t&&t.rider===phone){
    if(['WAITING','ACCEPTED','SCHEDULED'].includes(t.status)){t.pickupGPS={lat,lon};t.pickupLink=link;}
    if(t.driver&&['ACCEPTED','ARRIVED','ON_TRIP'].includes(t.status)&&(!t.lastLive||Date.now()-t.lastLive>30000)){t.lastLive=Date.now();await notifyPhone(t.driver,'Customer live:\n'+link);}
  }
  if(drv){const dt=DB.trips[drv.lastTrip];if(dt&&dt.driver===phone&&['ACCEPTED','ARRIVED'].includes(dt.status)&&(!dt.lastDLive||Date.now()-dt.lastDLive>60000)){dt.lastDLive=Date.now();await sendJid(dt.riderJid,'Driver live:\n'+link);}}
}
async function doSOS(ctx){
  const {phone,user,reply}=ctx;const t=activeTripOf(phone)||DB.trips[user.lastTrip];const d=DB.drivers[phone];
  let s='SOS ALERT\nFrom: '+phone+(d&&d.name?' (driver '+d.name+')':'')+'\n';
  if(t){s+='Trip #'+t.id+' '+t.status+' code '+t.code+'\n'+t.from+' to '+t.to+'\nRider '+t.rider+'\n';const dv=t.driver&&DB.drivers[t.driver];if(dv)s+='Driver '+dv.name+' '+dv.car+' '+dv.plate+' '+t.driver+'\n';}
  if(user.contact)notifyPhone(normPhone(user.contact),'SOS ALERT from '+phone+' (Monthele Rides)'+(user.liveLink?'\nLast location: '+user.liveLink:'')+'\nPlease call them or 112.').catch(()=>{});
  s+=user.liveLink?'Last location: '+user.liveLink+'\n':'No live location yet.\n';s+='Live updates will follow.';
  user.sosUntil=Date.now()+30*60000;save();await notifyOwner(s);
  await reply('Call 112 now. Support '+BOOKING_NUMBER+'. The owner has your trip details'+(user.liveLink?' and last live location':'')+'. Keep live location ON.');
}
async function handleText(ctx){
  const {phone,user,drv,reply,isOwner,text,lower,upper,cmd,args,arg}=ctx;const c=clients[phone];
  if(c)c.ts=Date.now();
  if(upper==='MYID'){await reply('ID '+phone+' Owner '+(isOwner?'YES':'NO')+' Places '+PLACES.length);return;}
  if(upper==='IAMOWNER '+(process.env.OWNER_CODE||PAYSHAP).toUpperCase()){DB.ownerId=phone;DB.ownerJid=ctx.from;save();await reply('Owner recognized. APPROVE ME');return;}
  if(['SEPEDI','NSO'].includes(upper)||upper==='LANGUAGE SEPEDI'){user.lang='nso';await reply('Sepedi e kgethilwe. Ngwala Hi.');return;}
  if(['ENGLISH','LANGUAGE ENGLISH'].includes(upper)){user.lang='en';await reply('English selected. Type Hi.');return;}
  if(cmd==='CANCEL'){await doCancel(ctx);return;}
  if(c&&c.step==='driver_name'){getDriver(phone).name=cleanName(text);c.step='driver_car';save();await reply('Car?');return;}
  if(c&&c.step==='driver_car'){getDriver(phone).car=cleanName(text);c.step='driver_plate';save();await reply('Plate?');return;}
  if(c&&c.step==='driver_plate'){getDriver(phone).plate=upper.slice(0,15);c.step='driver_area';save();await reply('Area?');return;}
  if(c&&c.step==='driver_area'){const d=getDriver(phone);d.area=cleanName(text);d.jid=ctx.from;delete clients[phone];save();await reply('Wait approval');
    await notifyOwner('New driver: '+d.name+' '+d.car+' '+d.plate+' '+d.area+'\nAPPROVE '+phone);return;}
  if(upper==='SOS'){await doSOS(ctx);return;}
  if(lower==='support'){await reply(BOOKING_NUMBER+' '+EMAIL);return;}
  if(cmd==='HELP'||cmd==='MENU'||cmd==='AMEHLO'){await reply(helpText(isOwner,!!drv));return;}
  if(c&&c.step==='pickup_live'){await reply(tx(user,'liveReq'));return;}
  if(isOwner&&await ownerCmd(ctx))return;
  if(drv&&await driverCmd(ctx))return;
  if(await riderCmd(ctx))return;
  if(lower==='driver'){clients[phone]={step:'driver_name',ts:Date.now()};await reply('Full name?');return;}
  if(!clients[phone]&&user.ratingPending&&['1','2','3','4','5'].includes(text)){await rateDriver(ctx,Number(text));return;}
  if(clients[phone]){if(await flow(ctx))return;}
  if(!clients[phone]&&['hi','hello','hey','taxi','dumela','molo','start'].includes(lower)){
    const open=riderOpenTrips(phone)[0];if(open){await reply(tripLine(open));return;}
    if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return;}
    clients[phone]={step:'pickup',ts:Date.now()};await reply(tx(user,'hi'));return;}
  if(!clients[phone]){const open=riderOpenTrips(phone)[0];await reply(open?tripLine(open):'Monthele Rides Type Hi');}
}
function tripLine(t){
  const dv=t.driver&&DB.drivers[t.driver];
  return '#'+t.id+' '+t.status+' '+t.from+' to '+t.to+' '+R(t.price)+(t.runAt?' at '+pad(sast(t.runAt).h)+':'+pad(sast(t.runAt).mi)+' '+dayKey(t.runAt)+(t.repeat?' '+t.repeat:''):'')+(dv?'\nDriver '+dv.name+' '+dv.car+' '+dv.plate+' Code '+t.code:'')+'\nCANCEL '+t.id+' to cancel';
}
async function doCancel(ctx){
  const {phone,user,reply,args}=ctx;
  if(clients[phone]){delete clients[phone];await reply(tx(user,'cancelled'));return;}
  let tid='',reason=args.join(' ');
  if(args[0]&&/^\d+$/.test(args[0])&&DB.trips[args[0]]){tid=args[0];reason=args.slice(1).join(' ');}
  let t=tid?DB.trips[tid]:null;
  if(!t){t=Object.values(DB.trips).find(x=>x.rider===phone&&['WAITING','ACCEPTED','ARRIVED','NO_DRIVER','SCHEDULED'].includes(x.status))||Object.values(DB.trips).find(x=>x.driver===phone&&['ACCEPTED','ARRIVED'].includes(x.status));}
  if(!t||(t.rider!==phone&&t.driver!==phone)){await reply(tx(user,'cancelled'));return;}
  const role=t.driver===phone?'driver':'rider';
  if(t.status==='ON_TRIP'){await reply('Trip already started. SOS for help or SUPPORT '+BOOKING_NUMBER);return;}
  if(['ACCEPTED','ARRIVED'].includes(t.status)&&!reason){
    await reply('Reason needed. Reply: '+(role==='driver'?'CANCEL car problem / CANCEL rider unreachable / CANCEL too far':'CANCEL changed plans / CANCEL driver too far / CANCEL wrong pickup'));return;}
  if(!['WAITING','ACCEPTED','ARRIVED','NO_DRIVER','SCHEDULED'].includes(t.status)){await reply('Trip #'+t.id+' is '+t.status);return;}
  await cancelTrip(t,role,reason);
  await reply(role==='driver'&&t.status==='WAITING'?'Trip #'+t.id+' released. Rider gets another driver.':'Trip #'+t.id+' cancelled. Type Hi');
}
async function rateDriver(ctx,n){
  const {phone,user,reply}=ctx;user.ratingPending=false;const t=DB.trips[user.ratingTrip];
  if(t&&t.driver&&DB.drivers[t.driver]&&!t.rRating){const d=DB.drivers[t.driver];d.rSum=(d.rSum||0)+n;d.rCount=(d.rCount||0)+1;t.rRating=n;
    if(n<=2)await notifyOwner('Low rating '+n+'/5 for driver '+d.name+' '+t.driver+' trip #'+t.id);
    if(d.rCount>=5&&d.rSum/d.rCount<3.5)await notifyOwner('Driver '+d.name+' '+t.driver+' average '+ratingText(d));}
  save();await reply(tx(user,'thanks',n));
}
async function riderCmd(ctx){
  const {phone,user,reply,text,upper,cmd,args,arg}=ctx;
  if(upper==='POINTS'){await reply('Points '+(user.points||0)+(user.credit?' Credit '+R(user.credit):'')+'\nREDEEM: 100 points = R10 off');return true;}
  if(cmd==='REDEEM'){if((user.points||0)<100){await reply('Need 100 points. You have '+(user.points||0));return true;}user.points-=100;user.credit=(user.credit||0)+10;save();await reply('R10 credit added. Total credit '+R(user.credit));return true;}
  if(cmd==='PROMO'){const code=args[0]?args[0].toUpperCase():'';
    if(!code||PROMOS[code]===undefined){await reply('Invalid promo');return true;}
    if(code==='FIRST'&&(user.trips>0||user.usedPromos.FIRST)){await reply('FIRST is for your first ride only');return true;}
    user.promo=code;save();await reply('Promo saved');return true;}
  if(cmd==='REFERRAL'||cmd==='INVITE'){if(!user.ref){let r;do{r='MR'+Math.random().toString(36).slice(2,7).toUpperCase();}while(DB.refs[r]);user.ref=r;DB.refs[r]=phone;save();}
    await reply('Your referral code: '+user.ref+'\nFriend sends REF '+user.ref+' before first ride. You both get 50 points after their first trip.');return true;}
  if(cmd==='REF'){const code=(args[0]||'').toUpperCase();const owner=DB.refs[code];
    if(!owner||owner===phone){await reply('Invalid referral code');return true;}
    if(user.trips>0||user.referredBy){await reply('Referral only before your first ride');return true;}
    user.referredBy=owner;save();await reply('Referral saved. Book your first ride with Hi');return true;}
  if(['ZOOM','VIP','SPLIT','PRICE'].includes(upper)){
    if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return true;}
    clients[phone]={step:'pickup',ts:Date.now(),type:upper==='SPLIT'?'SOLO':upper,shared:upper==='SPLIT',estimate:upper==='PRICE'};await reply(tx(user,'where',upper));return true;}
  if(cmd==='CONTACT'){const n=normPhone(args[0]);
    if(!args[0]){await reply(user.contact?'Safety contact: '+user.contact+'\nCONTACT OFF to remove.':'Use: CONTACT 0821234567. They get your trip details automatically and any SOS.');return true;}
    if(args[0].toUpperCase()==='OFF'){user.contact='';save();await reply('Safety contact removed');return true;}
    if(!/^27\d{9}$/.test(n)||n===phone){await reply('Use: CONTACT 0821234567');return true;}
    user.contact=n;save();await reply('Safety contact saved: '+n+'. They will get your trip details and SOS alerts.');return true;}
  if(cmd==='REPORT'||cmd==='COMPLAIN'||cmd==='LOST'){const msg=cleanName(arg);
    if(msg.length<5){await reply('Use: '+cmd+' tell us what happened (trip number helps). Lost item? Send LOST item and trip number.');return true;}
    DB.complaints.push({phone,type:cmd,msg,trip:user.lastTrip,ts:Date.now()});if(DB.complaints.length>500)DB.complaints.shift();save();
    await notifyOwner(cmd+' from '+phone+' (last trip #'+(user.lastTrip||'none')+'):\n'+msg);
    await reply('Received. Owner will contact you. Support '+BOOKING_NUMBER);return true;}
  if(cmd==='RECEIPT'){const t=DB.trips[user.lastTrip];if(!t||t.rider!==phone||t.status!=='COMPLETED'){await reply('No completed trip yet');return true;}
    const dv=DB.drivers[t.driver];await reply('RECEIPT #'+t.id+'\n'+dayKey(t.doneAt)+' '+pad(sast(t.doneAt).h)+':'+pad(sast(t.doneAt).mi)+'\n'+t.from+' to '+t.to+(t.stops&&t.stops.length?' (+'+t.stops.length+' stop)':'')+'\n'+t.km+'km '+t.type+'\nTotal '+R(t.price)+' ('+(t.pay||'CASH')+')'+(dv?'\nDriver '+dv.name+' '+dv.car+' '+dv.plate:'')+'\nMonthele Rides - '+SLOGAN);return true;}
  if(cmd==='HISTORY'){const l=Object.values(DB.trips).filter(t=>t.rider===phone&&t.status==='COMPLETED').slice(-5).reverse();
    await reply(l.length?'LAST TRIPS\n'+l.map(t=>'#'+t.id+' '+dayKey(t.doneAt)+' '+t.from+' to '+t.to+' '+R(t.price)).join('\n'):'No completed trips yet');return true;}
  if(cmd==='WHEREIS'){const t=activeTripOf(phone);const dv=t&&t.rider===phone&&t.driver&&DB.drivers[t.driver];
    if(!dv){await reply('No driver assigned yet');return true;}
    if(dv.loc&&Date.now()-dv.loc.ts<10*60000){await reply('Driver '+dv.name+' last seen '+Math.max(1,Math.round((Date.now()-dv.loc.ts)/60000))+' min ago:\nhttps://maps.google.com/?q='+dv.loc.lat+','+dv.loc.lon);}
    else await reply('Driver location not available right now. Call support '+BOOKING_NUMBER);return true;}
  if(cmd==='TRIPS'||cmd==='STATUS'){const o=riderOpenTrips(phone);await reply(o.length?o.map(tripLine).join('\n\n'):'No active trips. Type Hi');return true;}
  if(cmd==='RETRY'){const t=Object.values(DB.trips).find(x=>x.rider===phone&&x.status==='NO_DRIVER');if(!t){await reply('Nothing to retry');return true;}
    t.status='WAITING';t.offered=[];t.excluded=[];t.rounds=0;t.empty=0;t.noticed=false;save();await reply(tx(user,'searching'));await dispatch(t.id);return true;}
  if(cmd==='SHARE'){const t=activeTripOf(phone);const n=normPhone(args[0]);
    if(!t||t.rider!==phone){await reply('No active trip to share');return true;}
    if(!/^27\d{9}$/.test(n)){await reply('Use: SHARE 0821234567');return true;}
    const dv=t.driver&&DB.drivers[t.driver];
    await notifyPhone(n,'Trip shared by '+phone+'\nMonthele Rides #'+t.id+' '+t.status+'\n'+t.from+' to '+t.to+'\n'+(dv?'Driver '+dv.name+' '+dv.car+' '+dv.plate+'\n':'')+(user.liveLink?'Rider location: '+user.liveLink:''));
    await reply('Trip shared with '+n);return true;}
  if(cmd==='FAV'){
    if(args[0]&&args[0].toUpperCase()==='SAVE'){const nm=cleanName(args.slice(1).join(' ')).toLowerCase();const r=user.lastRoute;
      if(!nm||!r){await reply('Book a ride first, then FAV SAVE home');return true;}user.favs[nm]=r;save();await reply('Saved favourite '+nm+'. Use FAV '+nm);return true;}
    if(!args.length){const k=Object.keys(user.favs);await reply(k.length?'Favourites: '+k.join(', ')+'\nFAV name to book. FAV SAVE name saves your last trip destination.':'No favourites. Book a ride then FAV SAVE home');return true;}
    const f=user.favs[arg.toLowerCase()];if(!f){await reply('Favourite not found');return true;}
    return startPreset(ctx,{dropoff:f.dropoff,dropoffGPS:f.dropoffGPS,stops:f.stops||[],type:f.type==='GROUP'||f.type==='PARCEL'?'SOLO':f.type});}
  if(cmd==='REPEAT'){const r=user.lastRoute;if(!r){await reply('No previous trip');return true;}
    return startPreset(ctx,{dropoff:r.dropoff,dropoffGPS:r.dropoffGPS,stops:r.stops||[],type:r.type==='GROUP'||r.type==='PARCEL'?'SOLO':r.type});}
  if(cmd==='SCHEDULE'){
    const mt=/^SCHEDULE\s+(?:(\d{1,2})[\/-](\d{1,2})\s+)?(\d{1,2})[:h.](\d{2})(?:\s+(DAILY|WEEKDAYS|WEEKLY))?$/.exec(upper);
    if(!mt){await reply('Use: SCHEDULE 07:30 or SCHEDULE 25/12 07:30 or SCHEDULE 07:30 DAILY (DAILY, WEEKDAYS, WEEKLY)');return true;}
    const s=sast(),h=+mt[3],mi=+mt[4];if(h>23||mi>59){await reply('Invalid time');return true;}
    let run;if(mt[1]){let y=s.y;run=fromSast(y,+mt[2]-1,+mt[1],h,mi);if(run<Date.now())run=fromSast(y+1,+mt[2]-1,+mt[1],h,mi);}
    else{run=fromSast(s.y,s.mo,s.d,h,mi);if(run<Date.now()+15*60000)run+=86400000;}
    if(run<Date.now()+15*60000||run>Date.now()+31*86400000){await reply('Pick a time between 15 minutes and 30 days from now');return true;}
    return startPreset(ctx,{sched:{runAt:run,repeat:mt[5]||''}});}
  return false;
}
async function startPreset(ctx,preset){
  const {phone,user,reply}=ctx;if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return true;}
  clients[phone]=Object.assign({step:'pickup',ts:Date.now(),stops:[]},preset);
  const extra=preset.sched?'Scheduled '+dayKey(preset.sched.runAt)+' '+pad(sast(preset.sched.runAt).h)+':'+pad(sast(preset.sched.runAt).mi)+(preset.sched.repeat?' '+preset.sched.repeat:'')+'\n':'';
  await reply(extra+(preset.dropoff?'To: '+preset.dropoff+'\n':'')+'Where are you?');return true;
}
function showList(c,list,kind,user){
  c.options=list;c.step=kind+'_pick';
  return tx(user,'similar')+'\n'+list.map((x,i)=>(i+1)+' '+x.name).join('\n')+'\nReply number'+(kind==='pickup'?', NEW to save a new place':', or send a location pin')+', or type another name.';
}
async function flow(ctx){
  const {phone,user,reply,text,lower,upper}=ctx;const c=clients[phone];const st=c.step;
  const kinds=['pickup','dropoff','stop'];
  for(const kind of kinds){
    if(st===kind){
      if(MENUS[norm(text)]){c.menu=MENUS[norm(text)];c.step=kind+'_menu';await reply('Where exactly in '+text+'?\n'+c.menu.map((x,i)=>(i+1)+' '+x).join('\n'));return true;}
      const r=searchPlaces(text,kind==='pickup'?null:c.pickupGPS);
      if(text.length<3){await reply('Type at least 3 letters');return true;}
      if(r.kind==='found'){await acceptPlace(ctx,kind,r.place);return true;}
      const nm=cleanName(text);
      if(kind==='pickup'){
        if(!r.list.length){c.pickup=nm;c.learnName=nm;c.step='pickup_live';await reply(tx(user,'live',nm));return true;}
        c.pending=nm;await reply(tx(user,'notFound',nm)+'\n'+showList(c,r.list,kind,user));return true;}
      c.dropLearn=nm;
      if(!r.list.length){await reply(tx(user,'notFound',nm)+'\nSend a location pin for it (I will save it), or type another name.');return true;}
      await reply(tx(user,'notFound',nm)+'\n'+showList(c,r.list,kind,user));return true;
    }
    if(st===kind+'_menu'){
      const n=parseInt(text);
      if(n>=1&&n<=c.menu.length){const name=c.menu[n-1];const p=findExact(name);
        if(p){await acceptPlace(ctx,kind,p);return true;}
        if(kind==='pickup'){c.pickup=name;c.learnName=name;c.step='pickup_live';await reply(tx(user,'live',name));return true;}
        c.dropLearn=name;c.step=kind;await reply('Send a location pin for '+name+' (I will save it).');return true;}
      c.step=kind;await reply('Type exact place');return true;
    }
    if(st===kind+'_pick'){
      const n=parseInt(text);
      if(/^\d+$/.test(text.trim())&&n>=1&&n<=c.options.length){await acceptPlace(ctx,kind,c.options[n-1]);return true;}
      if(upper==='NEW'){
        if(kind==='pickup'){c.pickup=c.pending;c.learnName=c.pending;c.step='pickup_live';await reply(tx(user,'live',c.pending));return true;}
        c.step=kind;await reply('Send a location pin for '+(c.dropLearn||'the place')+' (I will save it).');return true;}
      c.step=kind;return flow(ctx);
    }
  }
  if(st==='passengers'){
    if(upper==='STOP'){if((c.stops||[]).length>=3){await reply('Maximum 3 extra stops');return true;}c.step='stop';await reply('Next stop? Type place or send pin');return true;}
    if(text==='1'){c.type=c.type||'SOLO';return quote(ctx);}
    if(text==='2'){c.type='GROUP';c.step='group_size';await reply('How many passengers? 2 to 6');return true;}
    if(text==='3'){c.type='PARCEL';c.step='parcel_note';await reply('Parcel: receiver name, number and what is it?');return true;}
    await reply('Reply 1,2,3 (or STOP)');return true;
  }
  if(st==='group_size'){const n=parseInt(text);if(!(n>=2&&n<=6)){await reply('Reply a number from 2 to 6');return true;}c.pax=n;return quote(ctx);}
  if(st==='parcel_note'){if(text.length<3){await reply('Receiver name, number and what is it?');return true;}c.note=cleanName(text).slice(0,120);return quote(ctx);}
  if(st==='confirm'){
    const mo=/^OFFER\s+R?(\d{2,4})$/.exec(upper);
    if(mo){const v=Number(mo[1]),min=Math.max(29,Math.round(c.quoted*0.85)),max=Math.round(c.quoted*2);
      if(v<min||v>max){await reply('Offer between R'+min+' and R'+max);return true;}c.fare=v;await reply('Your offer R'+v+'. YES to book or CANCEL.');return true;}
    if(text==='2'){delete clients[phone];await reply(tx(user,'cancelled'));return true;}
    const my=/^(yes|y|ja|ee|1)(\s+(cash|payshap))?$/.exec(lower);
    if(!my){await reply('YES or CANCEL');return true;}
    if(c.estimate){delete clients[phone];await reply('Estimate only');return true;}
    return book(ctx,my[3]?my[3].toUpperCase():'CASH');
  }
  return false;
}
async function acceptPlace(ctx,kind,p){
  const {user,reply}=ctx;const c=clients[ctx.phone];
  if(kind==='pickup'){c.pickup=p.name;c.pickupGPS={lat:p.lat,lon:p.lon};c.step='pickup_live';await reply(tx(user,'live',p.name));return;}
  if(kind==='dropoff'){c.dropoff=p.name;c.dropoffGPS={lat:p.lat,lon:p.lon};c.dropLearn='';c.step='passengers';await reply(tx(user,'pax'));return;}
  c.stops=c.stops||[];c.stops.push({name:p.name,lat:p.lat,lon:p.lon});c.step='passengers';await reply(tx(user,'pax'));
}
async function quote(ctx){
  const {phone,user,reply}=ctx;const c=clients[phone];
  if(!c.pickupGPS||!c.dropoffGPS||!isFinite(c.pickupGPS.lat)){c.step='pickup_live';await reply(tx(user,'live',c.pickup||'Pickup'));return true;}
  const path_=[c.pickupGPS,c.dropoffGPS].concat((c.stops||[]).map(s=>({lat:s.lat,lon:s.lon})));
  let d=0;for(let i=1;i<path_.length;i++)d+=haversine(path_[i-1],path_[i]);
  const km=Math.max(2,Math.round(d*1.3*10)/10);
  if(km>250){delete clients[phone];await reply('Too far for this service. Call '+BOOKING_NUMBER);return true;}
  const v=calcFare(km,c.type||'SOLO',c.shared,c.sched?c.sched.runAt:undefined);let fare=v.fare+STOP_FEE*(c.stops||[]).length;let note='';
  const code=user.promo;
  if(code&&PROMOS[code]!==undefined&&!(code==='FIRST'&&(user.trips>0||user.usedPromos.FIRST))){const pr=PROMOS[code];fare=pr<1?Math.round(fare*(1-pr)):Math.max(29,fare-pr);c.promoUsed=code;note+=' Promo '+code;}
  else c.promoUsed='';
  c.creditUsed=0;if(user.credit>0){const nf=Math.max(29,fare-user.credit);c.creditUsed=fare-nf;fare=nf;if(c.creditUsed>0)note+=' Credit -R'+c.creditUsed;}
  c.fare=fare;c.quoted=fare;c.km=km;c.surge=v.surge;c.step='confirm';
  const mins=Math.max(3,Math.round(km/40*60));
  const online=Object.values(DB.drivers).filter(x=>x.status==='ONLINE'&&x.approved&&!x.suspended&&!x.blocked).length;
  await reply('R'+fare+' '+c.pickup+' to '+c.dropoff+(c.stops&&c.stops.length?' +'+c.stops.length+' stop':'')+' '+km+'km ~'+mins+'min'+(v.surge>1?' (busy x'+v.surge+')':'')+note+'\n3% cheaper than Bolt\nPay cash or Payshap to driver. Drivers online: '+online+'\n'+(c.estimate?'PRICE only. CANCEL to close.':tx(user,'yes')));
  return true;
}
async function book(ctx,pay){
  const {phone,user,reply,from}=ctx;const c=clients[phone];
  const id=String(DB.nextTripId++),code=String(Math.floor(1000+Math.random()*9000));
  const sched=c.sched&&c.sched.runAt?c.sched:null;
  const t={id,rider:phone,riderJid:from,driver:'',current:'',from:c.pickup,to:c.dropoff,pickupLink:c.pickupLink||'',pickupGPS:c.pickupGPS,dropGPS:c.dropoffGPS,stops:(c.stops||[]).map(s=>s.name),price:c.fare,status:sched?'SCHEDULED':'WAITING',code,type:c.type||'SOLO',shared:!!c.shared,km:c.km,pax:c.pax||0,note:c.note||'',pay,offered:[],excluded:[],created:Date.now()};
  if(sched){t.runAt=sched.runAt;t.repeat=sched.repeat||'';}
  DB.trips[id]=t;user.trips++;user.lastTrip=id;
  user.lastRoute={pickup:c.pickup,dropoff:c.dropoff,dropoffGPS:c.dropoffGPS,stops:c.stops||[],type:c.type||'SOLO'};
  if(c.promoUsed){if(c.promoUsed==='FIRST')user.usedPromos.FIRST=true;user.promo='';}
  if(c.creditUsed>0)user.credit=Math.max(0,user.credit-c.creditUsed);
  delete clients[phone];save();
  await reply('Booking '+id+' R'+t.price+' Code '+code+(sched?'\nScheduled for '+dayKey(sched.runAt)+' '+pad(sast(sched.runAt).h)+':'+pad(sast(sched.runAt).mi)+(sched.repeat?' ('+sched.repeat+')':'')+'\nWe start looking 10 minutes before. Keep your live location ON.':'\nPay '+pay.toLowerCase()+' to driver. Share trip: SHARE 07xxxxxxxx'));
  if(!sched)await dispatch(id);
  return true;
}
async function driverCmd(ctx){
  const {phone,drv:d,reply,text,upper,cmd,args,arg}=ctx;
  switch(cmd){
  case 'ONLINE':{const w=canWork(d);if(w){await reply(w);return true;}d.status='ONLINE';save();await reply('ONLINE. Send your live location so nearest-driver dispatch can find you.');return true;}
  case 'OFFLINE':{if(d.status==='BUSY'){await reply('You have an active trip. Finish with DONE first.');return true;}d.status='OFFLINE';save();await reply('OFFLINE');return true;}
  case 'WALLET':await reply('Wallet '+WAL(d.wallet)+(d.wallet<0?' (you owe '+R(debtOf(d))+')':'')+'\nWeekly payment window Friday to Sunday 23:59. Payout '+PAYOUT_DAY);return true;
  case 'DEBT':{await reply('You owe '+R(debtOf(d))+(d.blocked?'\nYou are BLOCKED.':'')+'\nPay Payshap '+PAYSHAP+' (reference '+phone+') then send: PAID amount\nDeadline Sunday 23:59, otherwise blocked Monday 00:01.');return true;}
  case 'PAID':case 'TOPUP':{const a=parseAmt(arg);if(!a){await reply('Use: '+cmd+' 150 (amount you paid)');return true;}
    d.claims=d.claims||[];d.claims.push({amount:a,ts:Date.now(),type:cmd});if(d.claims.length>50)d.claims.shift();save();
    await notifyOwner('PAYMENT CLAIM: '+d.name+' '+phone+' says '+cmd+' '+R(a)+'. Check Payshap, then reply: CONFIRM PAYMENT '+phone+' '+a);
    await reply('Received. Owner will check Payshap and CONFIRM PAYMENT. Your balance changes only after confirmation.');return true;}
  case 'PAYOUT':{if((d.wallet||0)<=0){await reply('No credit to pay out. Wallet '+WAL(d.wallet));return true;}
    await notifyOwner('PAYOUT REQUEST: '+d.name+' '+phone+' wallet '+R(d.wallet)+'. After paying reply: PAYOUTDONE '+phone+' '+d.wallet);
    await reply('Payout request sent for '+R(d.wallet)+'. Payouts '+PAYOUT_DAY+'.');return true;}
  case 'HISTORY':{const l=Object.values(DB.trips).filter(t=>t.driver===phone&&t.status==='COMPLETED').slice(-10).reverse();
    await reply(l.length?'LAST TRIPS\n'+l.map(t=>'#'+t.id+' '+dayKey(t.doneAt)+' '+R(t.price)+' comm '+R(t.commission||0)).join('\n'):'No completed trips yet');return true;}
  case 'EARNINGS':case 'WEEK':{const wk=weekKey(),w=getWeek(wk,phone);const today=dayKey();
    const td=Object.values(DB.trips).filter(t=>t.driver===phone&&t.status==='COMPLETED'&&t.doneAt&&dayKey(t.doneAt)===today);
    await reply('Today: '+td.length+' trips, '+R(td.reduce((a,t)=>a+t.price,0))+' fare\nWeek '+wk+': '+w.trips+' trips, fare '+R(w.fare)+', commission '+R(w.commission)+', you keep '+R(w.net)+', paid '+R(w.paid)+'\nWallet '+WAL(d.wallet)+' Rating '+ratingText(d));return true;}
  case 'ACCEPT':{const w=canWork(d);if(w){await reply(w);return true;}
    if(d.status==='BUSY'){await reply('You are on a trip');return true;}
    let id=args[0];if(!id){const t=Object.values(DB.trips).find(x=>x.status==='WAITING'&&x.current===phone);id=t&&t.id;}
    await acceptTrip(phone,d,id,reply);return true;}
  case 'DECLINE':{let id=args[0];if(!id){const t=Object.values(DB.trips).find(x=>x.status==='WAITING'&&x.current===phone);id=t&&t.id;}
    const t=DB.trips[id];if(!t||t.status!=='WAITING'||t.current!==phone){await reply('Not waiting');return true;}
    d.declines=(d.declines||0)+1;await reply('Declined');await dispatch(id);return true;}
  case 'ARRIVED':{const t=Object.values(DB.trips).find(x=>x.driver===phone&&x.status==='ACCEPTED');if(!t){await reply('No accepted trip');return true;}
    t.status='ARRIVED';t.arrivedAt=Date.now();save();await reply('Rider told. Ask for code, then START code. If no show after 5 min send NOSHOW.');
    await sendJid(t.riderJid,'Your driver '+d.name+' has ARRIVED. '+d.car+' '+d.plate+'\nGive the driver code '+t.code);return true;}
  case 'ETA':{const t=Object.values(DB.trips).find(x=>x.driver===phone&&['ACCEPTED','ARRIVED'].includes(x.status));const n=parseInt(args[0]);
    if(!t||!(n>0&&n<=120)){await reply('Use: ETA 5 (minutes) on an accepted trip');return true;}
    t.eta=n;save();await sendJid(t.riderJid,'Driver ETA about '+n+' min');await reply('ETA sent');return true;}
  case 'START':{const code=(args[0]||'').trim();
    const t=Object.values(DB.trips).find(x=>x.code===code&&x.driver===phone&&['ACCEPTED','ARRIVED'].includes(x.status));
    if(!t){await reply('Wrong code');return true;}
    t.status='ON_TRIP';t.startedAt=Date.now();save();await reply('STARTED DONE on arrival');
    await sendJid(t.riderJid,'Trip started. Share it: SHARE 07xxxxxxxx. SOS for help.');return true;}
  case 'DONE':{const t=Object.values(DB.trips).find(x=>x.driver===phone&&x.status==='ON_TRIP');if(!t){await reply('No trip');return true;}
    t.status='COMPLETED';t.doneAt=Date.now();const o=round2(t.price*COMMISSION);t.commission=o;
    d.wallet=round2((d.wallet||0)-o);d.trips++;d.status=drvFree(d);d.lastTrip=t.id;
    DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal+o);pushLedger({type:'COMMISSION',driver:phone,trip:t.id,amount:o,fare:t.price});
    const w=getWeek(weekKey(),phone);w.trips++;w.fare=round2(w.fare+t.price);w.commission=round2(w.commission+o);w.net=round2(w.net+t.price-o);
    const ru=getUser(t.rider);ru.ratingPending=true;ru.ratingTrip=t.id;ru.points=(ru.points||0)+10;
    if(ru.referredBy&&!ru.refPaid){ru.refPaid=true;ru.points+=50;const rf=getUser(ru.referredBy);rf.points=(rf.points||0)+50;await notifyPhone(ru.referredBy,'Referral bonus: +50 points. Type POINTS');}
    save();
    await reply('DONE '+R(t.price)+' collected. Commission '+R(o)+' deducted. Wallet '+WAL(d.wallet)+'\nRate rider: RATE 1-5');
    await sendJid(t.riderJid,'DONE '+R(t.price)+'. Pay cash or Payshap to driver. Rate 1-5');return true;}
  case 'NOSHOW':{const t=Object.values(DB.trips).find(x=>x.driver===phone&&x.status==='ARRIVED');if(!t){await reply('Send ARRIVED first');return true;}
    const left=NOSHOW_WAIT-(Date.now()-t.arrivedAt);if(left>0){await reply('Wait '+Math.ceil(left/60000)+' more minute(s) before NOSHOW');return true;}
    t.status='NO_SHOW';d.status=drvFree(d);const ru=getUser(t.rider);ru.noShows=(ru.noShows||0)+1;
    if(ru.noShows>=3){ru.blocked=true;await notifyOwner('Rider '+t.rider+' auto-blocked after '+ru.noShows+' no-shows. UNBLOCKRIDER '+t.rider);}
    save();await reply('No-show recorded. You are free for new trips.');
    await sendJid(t.riderJid,'Driver waited 5 minutes. Trip #'+t.id+' marked no-show.'+(ru.blocked?' Your account is blocked. Support '+BOOKING_NUMBER:' 3 no-shows block your account.'));return true;}
  case 'RATE':{const n=parseInt(args[0]);const t=DB.trips[d.lastTrip];if(!(n>=1&&n<=5)||!t||t.driver!==phone||t.driverRated){await reply('Use RATE 1-5 after a completed trip');return true;}
    t.driverRated=n;const ru=getUser(t.rider);ru.rSum+=n;ru.rCount++;
    if(ru.rCount>=3&&ru.rSum/ru.rCount<2&&!ru.blocked){ru.blocked=true;await notifyOwner('Rider '+t.rider+' auto-blocked: low average rating. UNBLOCKRIDER '+t.rider);}
    save();await reply('Thanks '+n+'/5');return true;}
  }
  return false;
}
async function ownerCmd(ctx){
  const {phone,reply,lower,upper,cmd,args,arg}=ctx;
  if(lower==='drivers'){let s='DRIVERS\n';for(const [p,d] of Object.entries(DB.drivers)){if(!d.name)continue;s+=(d.approved?'Approved ':'Pending ')+d.name+' '+p+' '+d.status+' '+WAL(d.wallet)+(d.blocked?' BLOCKED':'')+(d.suspended?' SUSPENDED':'')+'\n';}await reply(s);return true;}
  if(lower==='dash'){
    const tr=Object.values(DB.trips),today=dayKey();const done=tr.filter(t=>t.status==='COMPLETED');const td=done.filter(t=>t.doneAt&&dayKey(t.doneAt)===today);
    const ds=Object.values(DB.drivers).filter(d=>d.name);const owed=ds.reduce((a,d)=>a+debtOf(d),0);
    await reply('DASH\nTrips '+tr.length+' Active '+tr.filter(t=>['WAITING','ACCEPTED','ARRIVED','ON_TRIP'].includes(t.status)).length+' Scheduled '+tr.filter(t=>t.status==='SCHEDULED').length+'\nDone today '+td.length+' ('+R(td.reduce((a,t)=>a+t.price,0))+')\nYour 20% R'+round2(DB.ledger.ownerTotal)+' Received '+R(DB.ledger.received)+' Owed to you '+R(owed)+'\nDrivers '+ds.length+' Online '+ds.filter(d=>d.status==='ONLINE').length+' Busy '+ds.filter(d=>d.status==='BUSY').length+' Blocked '+ds.filter(d=>d.blocked).length+'\nRiders '+Object.keys(DB.users).length+' Places '+PLACES.length);return true;}
  if(upper==='PLACES'){await reply('Places '+PLACES.length+'\nplaces.csv: '+CSV_STATE+' ('+CSV_COUNT+' loaded)\nLearned from live location: '+LEARNED_COUNT);return true;}
  if(upper==='STATUS'){await reply('Connected '+isConnected+' Uptime '+Math.round(process.uptime())+'s Places '+PLACES.length+' Mem '+Math.round(process.memoryUsage().rss/1048576)+'MB Week '+weekKey()+' Time '+dayKey()+' '+pad(sast().h)+':'+pad(sast().mi));return true;}
  if(upper==='DEBTS'){const rows=Object.entries(DB.drivers).filter(([p,d])=>d.name&&(debtOf(d)>0||d.blocked));const wk=weekKey();
    let tot=0;const s=rows.map(([p,d])=>{tot+=debtOf(d);const w=(DB.weeks[wk]||{})[p]||{};return d.name+' '+p+' owes '+R(debtOf(d))+' paid this week '+R(w.paid||0)+(d.blocked?' BLOCKED':' ok');}).join('\n');
    await reply('DEBTS\n'+(s||'No debts')+'\nTotal owed '+R(tot));return true;}
  if(cmd==='WEEKLY'){const wk=args[0]&&args[0].toUpperCase()==='LAST'?prevWeekKey():weekKey();await reply('WEEK '+wk+'\n'+weekLines(wk));return true;}
  if(cmd==='APPROVE'||cmd==='SUSPEND'||cmd==='UNSUSPEND'){
    const a=(args[0]||'').toUpperCase();const c=a==='ME'?phone:resolveDriver(a);
    if(!c||!DB.drivers[c]||!DB.drivers[c].name){await reply('Driver not found');return true;}
    const d=getDriver(c);
    if(cmd==='APPROVE'){d.approved=true;d.suspended=false;}else if(cmd==='SUSPEND'){d.suspended=true;d.status='OFFLINE';}else d.suspended=false;
    save();await reply(cmd+' '+d.name);await notifyPhone(c,cmd==='APPROVE'?'You are approved. Type ONLINE.':cmd==='SUSPEND'?'Your account is suspended. Call '+BOOKING_NUMBER:'Suspension lifted.');return true;}
  if(cmd==='BLOCK'||cmd==='UNBLOCK'){const c=resolveDriver(args[0]);if(!c){await reply('Driver not found. Use '+cmd+' 0821234567');return true;}const d=getDriver(c);
    if(cmd==='BLOCK'){d.blocked=true;d.blockReason='MANUAL';d.status='OFFLINE';pushLedger({type:'BLOCK',driver:c});await notifyPhone(c,'You are blocked. Call '+BOOKING_NUMBER);}
    else{d.blocked=false;d.blockReason='';pushLedger({type:'UNBLOCK',driver:c,amount:debtOf(d)});const w=(DB.weeks[d.blockedWeek]||{})[c];if(w)w.blocked=false;await notifyPhone(c,'You are unblocked. Type ONLINE. Owed '+R(debtOf(d)));}
    save();await reply(cmd+' '+d.name+' done');return true;}
  if(cmd==='CREDIT'){const c=resolveDriver(args[0]);const a=parseAmt(args[1]);if(!c||!a){await reply('Use: CREDIT 0821234567 100');return true;}
    const d=getDriver(c);d.wallet=round2((d.wallet||0)+a);pushLedger({type:'CREDIT',driver:c,amount:a});save();await reply('Credited '+R(a)+' to '+d.name+'. Wallet '+WAL(d.wallet));await notifyPhone(c,'Wallet credited '+R(a)+'. Wallet '+WAL(d.wallet));return true;}
  if(upper.startsWith('CONFIRM PAYMENT')){const c=resolveDriver(args[1]);const a=parseAmt(args[2]);if(!c||!a){await reply('Use: CONFIRM PAYMENT 0821234567 150');return true;}
    const d=getDriver(c);const before=debtOf(d);d.wallet=round2((d.wallet||0)+a);DB.ledger.received=round2(DB.ledger.received+a);
    getWeek(weekKey(),c).paid=round2(getWeek(weekKey(),c).paid+a);pushLedger({type:'PAYMENT',driver:c,amount:a});
    let msg='Payment '+R(a)+' confirmed. Wallet '+WAL(d.wallet);
    if(d.blocked&&d.blockReason==='WEEKLY'){if(debtOf(d)<=0){d.blocked=false;d.blockReason='';const w=(DB.weeks[d.blockedWeek]||{})[c];if(w)w.blocked=false;msg+='\nYou are UNBLOCKED. Type ONLINE.';}else msg+='\nStill blocked: owe '+R(debtOf(d))+'. Pay the full amount.';}
    save();await notifyPhone(c,msg);await reply('Confirmed '+R(a)+' for '+d.name+' (owed before '+R(before)+', now '+R(debtOf(d))+')'+(d.blocked?' STILL BLOCKED':''));return true;}
  if(cmd==='PAYOUTDONE'){const c=resolveDriver(args[0]);const a=parseAmt(args[1]);if(!c||!a){await reply('Use: PAYOUTDONE 0821234567 150');return true;}
    const d=getDriver(c);if(a>(d.wallet||0)){await reply('Amount more than wallet '+WAL(d.wallet));return true;}
    d.wallet=round2(d.wallet-a);pushLedger({type:'PAYOUT',driver:c,amount:a});save();await reply('Payout recorded. Wallet '+WAL(d.wallet));await notifyPhone(c,'Payout '+R(a)+' paid. Wallet '+WAL(d.wallet));return true;}
  if(upper==='REPORTS'){const l=DB.complaints.slice(-8).reverse();await reply(l.length?'REPORTS\n'+l.map(x=>dayKey(x.ts)+' '+x.type+' '+x.phone+' #'+(x.trip||'-')+': '+x.msg).join('\n'):'No reports');return true;}
  if(upper==='PROMOS'){await reply('PROMOS\n'+Object.entries(PROMOS).map(([k,v])=>k+' '+(v<1?Math.round(v*100)+'% off':R(v)+' off')).join('\n'));return true;}
  if(cmd==='PROMOADD'){const code=(args[0]||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,15);const v=parseFloat(String(args[1]||'').replace(',','.'));
    if(code.length<3||!(v>0)||v>=100||(v>=1&&v>50)){await reply('Use: PROMOADD CODE 0.10 (10% off) or PROMOADD CODE 15 (R15 off, max R50)');return true;}
    PROMOS[code]=v;DB.promos[code]=v;save();await reply('Promo '+code+' saved');return true;}
  if(cmd==='PROMODEL'){const code=(args[0]||'').toUpperCase();if(PROMOS[code]===undefined){await reply('Promo not found');return true;}delete PROMOS[code];delete DB.promos[code];save();await reply('Promo '+code+' removed (built-in codes return after restart)');return true;}
  if(cmd==='WHO'){const n=normPhone(args[0]);const u=DB.users[n],d=DB.drivers[n];if(!u&&!d){await reply('Not found');return true;}
    let o='WHO '+n+'\n';if(u)o+='Rider trips '+u.trips+' noShows '+(u.noShows||0)+' cancels '+(u.cancels||0)+(u.rCount?' rating '+(Math.round(u.rSum/u.rCount*10)/10):'')+(u.blocked?' BLOCKED':'')+'\n';
    if(d&&d.name)o+='Driver '+d.name+' '+d.car+' '+d.plate+' '+d.status+' trips '+d.trips+' wallet '+WAL(d.wallet)+' rating '+ratingText(d)+(d.blocked?' BLOCKED':'')+(d.suspended?' SUSPENDED':'');
    await reply(o);return true;}
  if(cmd==='BROADCAST'){const grp=(args[0]||'').toUpperCase();const msg=cleanName(args.slice(1).join(' '));
    if(!['DRIVERS','RIDERS','ALL'].includes(grp)||msg.length<3){await reply('Use: BROADCAST DRIVERS|RIDERS|ALL your message');return true;}
    const set=new Set();if(grp!=='RIDERS')for(const [p,d] of Object.entries(DB.drivers))if(d.name&&d.approved)set.add(p);
    if(grp!=='DRIVERS')for(const [p,u] of Object.entries(DB.users))if(!u.blocked&&(u.trips>0||u.lastMsg))set.add(p);
    const list=[...set].slice(0,500);await reply('Sending to '+list.length+' people...');
    (async()=>{let n=0;for(const p of list){if(await notifyPhone(p,'Monthele Rides: '+msg))n++;await sleep(1200);}await notifyOwner('Broadcast done: '+n+'/'+list.length+' sent');})().catch(e=>log('broadcast',e.message));return true;}
  if(cmd==='TRIP'){const t=DB.trips[args[0]];if(!t){await reply('Trip not found');return true;}
    const dv=t.driver&&DB.drivers[t.driver];await reply('TRIP #'+t.id+' '+t.status+'\n'+t.from+' to '+t.to+' '+R(t.price)+' '+t.km+'km '+t.type+'\nRider '+t.rider+(dv?'\nDriver '+dv.name+' '+t.driver+' '+dv.plate:'')+'\nCode '+t.code+' Pay '+(t.pay||'CASH')+(t.cancelBy?'\nCancelled by '+t.cancelBy+' '+(t.cancelReason||''):''));return true;}
  if(upper==='RIDERS'){const us=Object.values(DB.users);await reply('RIDERS '+us.length+'\nWith trips '+us.filter(u=>u.trips>0).length+' Blocked '+us.filter(u=>u.blocked).length);return true;}
  if(cmd==='BLOCKRIDER'||cmd==='UNBLOCKRIDER'){const n=normPhone(args[0]);if(!DB.users[n]){await reply('Rider not found');return true;}
    const u=getUser(n);u.blocked=cmd==='BLOCKRIDER';if(!u.blocked){u.noShows=0;u.rSum=0;u.rCount=0;}save();await reply(cmd+' '+n+' done');return true;}
  return false;
}
function killSock(){const s=sock;sock=null;isConnected=false;if(!s)return;try{s.ev.removeAllListeners();}catch(e){}try{s.end(undefined);}catch(e){}try{s.ws&&s.ws.close();}catch(e){}}
function clearPair(){if(pairTimer){clearInterval(pairTimer);pairTimer=null;}}
function scheduleStart(ms){if(restartTimer)clearTimeout(restartTimer);restartTimer=setTimeout(()=>{restartTimer=null;startBot().catch(e=>log('startBot',e.message));},ms);}
const chains=new Map();
function enqueue(m){
  const k=m&&m.key;const ph=k?String(k.remoteJidAlt||k.remoteJid||'x').split('@')[0]:'x';
  const prev=chains.get(ph)||Promise.resolve();
  const next=prev.then(()=>handle(m)).catch(e=>log('handle',e&&e.stack||e)).then(()=>{if(chains.get(ph)===next)chains.delete(ph);});
  chains.set(ph,next);
}
async function resumeTrips(){for(const t of Object.values(DB.trips)){if(t.status==='WAITING'&&!timers[t.id]){t.offered=[];t.current='';dispatch(t.id).catch(e=>log('resume',e.message));}}}
async function startBot(){
  if(starting)return;starting=true;const myGen=++gen;
  try{
    killSock();clearPair();
    const {state,saveCreds}=await useMultiFileAuthState(AUTH);
    let version;try{version=(await fetchLatestBaileysVersion()).version;}catch(e){log('version fetch failed, using default');}
    if(myGen!==gen)return;
    const baileysLogger=pino({level:'silent'});
    const s=makeWASocket({
      ...(version?{version}:{}),
      logger:baileysLogger,
      printQRInTerminal:false,
      auth:{creds:state.creds,keys:makeCacheableSignalKeyStore(state.keys,baileysLogger)},
      browser:['Monthele Rides','Chrome','1.0'],
      syncFullHistory:false,
      getMessage:async(key)=>sentMsgCache.get((key.remoteJid||'')+'|'+key.id)||undefined
    });
    sock=s;registered=!!state.creds.registered;
    s.ev.on('creds.update',()=>{try{saveCreds();}catch(e){log('creds',e.message);}});
    s.ev.on('connection.update',async u=>{
      try{
        if(myGen!==gen)return;const {connection,lastDisconnect,qr}=u;if(connection)log('wa',connection);
        if(qr){lastQR=qr;lastCode='';qrAt=Date.now();log('QR ready at /qr');}
        if(connection==='open'){isConnected=true;registered=true;lastQR='';lastCode='';lastConnectedAt=Date.now();attempts=0;clearPair();flushOutbox().catch(()=>{});setTimeout(()=>resumeTrips().catch(()=>{}),3000);}
        if(connection==='close'){
          isConnected=false;lastQR='';lastCode='';clearPair();const code=lastDisconnect&&lastDisconnect.error&&lastDisconnect.error.output&&lastDisconnect.error.output.statusCode;
          if(code===DisconnectReason.loggedOut){try{fs.rmSync(AUTH,{recursive:true,force:true});}catch(e){}registered=false;log('logged out - auth cleared, new pairing needed');scheduleStart(3000);}
          else{attempts++;let delay=Math.min(60000,2000*Math.pow(2,Math.min(attempts,5)))+Math.floor(Math.random()*1000);if(code===DisconnectReason.connectionReplaced)delay=Math.max(delay,30000);scheduleStart(delay);}
        }
      }catch(e){log('conn.update',e.message);}
    });
    s.ev.on('messages.upsert',({messages,type})=>{try{if(myGen!==gen||type!=='notify')return;for(const m of messages)enqueue(m);}catch(e){log('upsert',e.message);}});
  }catch(e){log('startBot error',e&&e.message);scheduleStart(5000);}
  finally{starting=false;}
}
const app=express();app.use(express.json());
app.get('/',(r,s)=>s.send('Monthele Rides LIVE places:'+PLACES.length));
app.get('/ping',(r,s)=>s.send('OK'));
app.get('/health',(r,s)=>s.json({ok:true,connected:isConnected,places:PLACES.length,uptime:process.uptime()}));
app.get('/qr',async(r,s)=>{
  s.set('Cache-Control','no-store');
  try{
    if(isConnected)return s.send('<h1>ALREADY LINKED</h1><p>Bot 0650279030 connected</p>');
    if(!lastQR)return s.send('<h2>Generating QR...</h2><script>setTimeout(()=>location.reload(),3000)</script>');
    const img=await QRCode.toDataURL(lastQR);
    s.send('<h2>Scan with bot 0650279030</h2><img src="'+img+'" style="width:320px"/><p>QR age '+Math.round((Date.now()-qrAt)/1000)+'s</p><script>setTimeout(()=>location.reload(),10000)</script>');
  }catch(e){log('qr route',e.message);s.status(500).send('error');}
});
app.get('/pair',async(r,s)=>{
  s.set('Cache-Control','no-store');
  if(isConnected)return s.send('ALREADY LINKED');
  if(!sock||registered)return s.send('Not ready, wait 10s and refresh');
  try{
    if(!lastCode||Date.now()-lastCodeAt>60000){
      lastCode=await sock.requestPairingCode(PAIR_NUMBER);
      lastCodeAt=Date.now();lastQR='';
    }
    s.send('<h2>Pairing code 0650279030</h2><h1>'+lastCode+'</h1><p>WhatsApp Linked devices, Link with phone number</p>');
  }catch(e){s.send('Pair error: '+e.message);}
});
app.use((err,r,s,n)=>{log('express',err&&err.message);try{s.status(500).send('error');}catch(e){}});
app.listen(PORT,()=>log('Monthele '+PORT));
setInterval(async()=>{try{if(process.env.RENDER_EXTERNAL_URL&&typeof fetch==='function'){await fetch(process.env.RENDER_EXTERNAL_URL+'/ping',{signal:AbortSignal.timeout(15000)});}}catch(e){}},240000);
setInterval(()=>{try{
  if(registered&&!isConnected&&!starting&&Date.now()-lastConnectedAt>120000&&Date.now()-lastRestartAt>120000){lastRestartAt=Date.now();log('watchdog: restarting WhatsApp');scheduleStart(500);}
}catch(e){log('watchdog',e.message);}},60000);
setInterval(()=>{try{
  log('heartbeat connected='+isConnected+' places='+PLACES.length+' uptime='+Math.round(process.uptime())+'s mem='+Math.round(process.memoryUsage().rss/1048576)+'MB');
  flush();if(fs.existsSync(DB_PATH))fs.copyFileSync(DB_PATH,DB_PATH+'.bak');
}catch(e){}},600000);
setInterval(async()=>{
  try{
    const now=Date.now();
    for(const t of Object.values(DB.trips)){if(t.status==='SCHEDULED'&&t.runAt&&now>=t.runAt-600000&&isConnected){await activateScheduled(t);}}
    await weeklyTick();
    stuckCheck();
    for(const k of Object.keys(clients))if(now-(clients[k].ts||0)>30*60000)delete clients[k];
    for(const [k,v] of flood)if(!v.length||now-v[v.length-1]>60000)flood.delete(k);
    const keys=Object.keys(DB.trips);if(keys.length>6000){const old=keys.filter(k=>['COMPLETED','CANCELLED','NO_SHOW','NO_DRIVER'].includes(DB.trips[k].status)).slice(0,keys.length-5000);for(const k of old)delete DB.trips[k];save();}
    const wks=Object.keys(DB.sched.rem||{});if(wks.length>200){for(const k of wks.slice(0,wks.length-100))delete DB.sched.rem[k];save();}
  }catch(e){log('tick',e&&e.message);}
},30000);
function stuckCheck(){
  const now=Date.now();
  for(const t of Object.values(DB.trips)){
    if(t.stuckNotified)continue;
    if((t.status==='ACCEPTED'&&now-(t.acceptedAt||now)>60*60000)||(t.status==='ARRIVED'&&now-(t.arrivedAt||now)>30*60000)||(t.status==='ON_TRIP'&&now-(t.startedAt||now)>8*3600000)){
      t.stuckNotified=true;save();notifyOwner('Trip #'+t.id+' looks stuck in '+t.status+' ('+t.from+' to '+t.to+', rider '+t.rider+', driver '+t.driver+'). Type TRIP '+t.id).catch(()=>{});}
  }
}
setInterval(()=>{try{flush();if(!fs.existsSync(DB_PATH))return;const dir=__dirname;
  fs.copyFileSync(DB_PATH,path.join(dir,'db.daily-'+dayKey()+'.json'));
  const old=fs.readdirSync(dir).filter(f=>/^db\.daily-.*\.json$/.test(f)).sort();
  while(old.length>7){try{fs.unlinkSync(path.join(dir,old.shift()));}catch(e){}}
}catch(e){log('daily backup',e.message);}},3600000);
function shutdown(){try{flush();sbSave();}catch(e){}process.exit(0);}
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
startBot().catch(e=>log('start',e.message));