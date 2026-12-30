// MONTHELE RIDES v12 - WhatsApp e-hailing for Sekhukhune (CommonJS, Baileys + Express)
'use strict';
const express=require('express');const QRCode=require('qrcode');
let makeWASocket,useMultiFileAuthState,DisconnectReason={loggedOut:401,connectionReplaced:440,badSession:500},fetchLatestBaileysVersion,fetchLatestWaWebVersion,Browsers;
async function loadBaileys(){if(makeWASocket)return;const m=await import('@whiskeysockets/baileys');const d=m.default;
  makeWASocket=typeof d==='function'?d:(m.makeWASocket||(d&&d.makeWASocket));useMultiFileAuthState=m.useMultiFileAuthState||(d&&d.useMultiFileAuthState);
  DisconnectReason=m.DisconnectReason||(d&&d.DisconnectReason)||DisconnectReason;fetchLatestBaileysVersion=m.fetchLatestBaileysVersion||(d&&d.fetchLatestBaileysVersion);
  fetchLatestWaWebVersion=m.fetchLatestWaWebVersion||(d&&d.fetchLatestWaWebVersion);Browsers=m.Browsers||(d&&d.Browsers);
  if(typeof makeWASocket!=='function')throw new Error('Baileys failed to load');}
const pino=require('pino');const fs=require('fs');const path=require('path');

const PAIR_NUMBER=process.env.PAIR_NUMBER||'27650279030',OWNER='27799688463',OWNER_CODE=process.env.OWNER_CODE||'MH-OWN-7Q4K-2291',BOOKING_NUMBER='0650279030';
const EMAIL='selaomore@gmail.com',PAYSHAP='',PAY_TO='0650279030@standardbank',SLOGAN='Stay The Course';
const PAYOUT_DAY='Friday 18:00',COMMISSION=0.20,AUTH='auth_both',DB_PATH=path.join(__dirname,'db.json');
const PROMOS={'MONTHELE10':0.10,'FIRST':15,'SAVER20':0.20};
const PORT=process.env.PORT||3000;
const REQ_EXPIRE_MS=10*60000,NODRV_EXPIRE_MS=5*60000,OFFER_MS=60000,NOSHOW_WAIT=5*60000,STOP_FEE=10;

const log=(...a)=>{try{console.log(new Date().toISOString(),...a);}catch(e){}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const round2=n=>Math.round((Number(n)||0)*100)/100;
const R=n=>{const v=round2(n);return 'R'+(Number.isInteger(v)?v:v.toFixed(2));};
const WAL=n=>(n<0?'-':'')+R(Math.abs(n));
const pad=n=>String(n).padStart(2,'0');
process.on('uncaughtException',e=>log('uncaught',e&&e.stack||e));
process.on('unhandledRejection',e=>log('unhandled',e&&e.stack||e));

// ---------- TIME (South Africa, UTC+2, no DST) ----------
function sast(ts){const d=new Date((ts||Date.now())+7200000);return{y:d.getUTCFullYear(),mo:d.getUTCMonth(),d:d.getUTCDate(),h:d.getUTCHours(),mi:d.getUTCMinutes(),dow:d.getUTCDay()};}
function dayKey(ts){const s=sast(ts);return s.y+'-'+pad(s.mo+1)+'-'+pad(s.d);}
function weekKey(ts){const s=sast(ts);const back=(s.dow+6)%7;const m=new Date(Date.UTC(s.y,s.mo,s.d-back));return m.getUTCFullYear()+'-'+pad(m.getUTCMonth()+1)+'-'+pad(m.getUTCDate());}
function prevWeekKey(ts){return weekKey((ts||Date.now())-7*86400000);}
function fromSast(y,mo,d,h,mi){return Date.UTC(y,mo,d,h-2,mi);}

// ---------- DATABASE (db.json) ----------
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
  DB.prices={base:20,km:6.25,min:50,sharedDiv:3,sharedMin:35,night:1.2,busyCap:1.3,commission:0.15,group:1.22,vip:1.55,zoom:0.8,...(DB.prices||{})};
  if(!Array.isArray(DB.audit))DB.audit=[];
}
let dirty=false,saveTimer=null,cloudDirty=false;
function flush(){if(!dirty)return;try{const tmp=DB_PATH+'.tmp';fs.writeFileSync(tmp,JSON.stringify(DB));fs.renameSync(tmp,DB_PATH);dirty=false;try{cloudDirty=true;}catch(e){}}catch(e){log('save fail',e.message);}}
function save(){dirty=true;if(saveTimer)return;saveTimer=setTimeout(()=>{saveTimer=null;flush();},300);}
// ---------- CLOUD BACKUP (Supabase REST) ----------
const SB_URL=String(process.env.SUPABASE_URL||'https://gkqrzomlmanwiqxgkmse.supabase.co').replace(/\/+$/,''),SB_KEY=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_KEY||process.env.SUPABASE_SERVICE_KEY||'';
const CLOUD=!!(SB_URL&&SB_KEY&&typeof fetch==='function');
const cloudState={ok:false,last:0,err:'',authLast:0};
async function sb(method,pathq,body,extra){
  const r=await fetch(SB_URL+'/rest/v1/'+pathq,{method,headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,'Content-Type':'application/json',...(extra||{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  if(!r.ok){const t=await r.text().catch(()=>'');throw new Error('HTTP '+r.status+' '+t.slice(0,150));}
  return r;
}
async function cloudPut(key,value){await sb('POST','kv?on_conflict=key',{key,value,updated_at:new Date().toISOString()},{Prefer:'resolution=merge-duplicates,return=minimal'});}
async function cloudGet(key){const r=await sb('GET','kv?key=eq.'+encodeURIComponent(key)+'&select=value,updated_at');const j=await r.json();return j&&j[0]?j[0].value:null;}
let pushing=false,lastDaily='';
async function cloudPush(force){
  if(!CLOUD||pushing)return false;
  if(!force&&Date.now()-cloudState.last<15000)return false;
  pushing=true;
  try{
    flush();DB.savedAt=Date.now();
    await cloudPut('db',DB);
    const dk=dayKey();if(lastDaily!==dk){await cloudPut('db_daily_'+dk,DB);lastDaily=dk;try{await sb('DELETE','kv?key=eq.db_daily_'+dayKey(Date.now()-8*86400000));}catch(e){}}
    cloudState.ok=true;cloudState.last=Date.now();cloudState.err='';return true;
  }catch(e){cloudState.ok=false;cloudState.err=e.message;log('cloud push fail',e.message);return false;}
  finally{pushing=false;}
}
function packAuth(){const o={};try{for(const f of fs.readdirSync(AUTH))o[f]=fs.readFileSync(path.join(AUTH,f),'utf8');}catch(e){}return o;}
let authDirty=false;
async function authPush(){
  if(!CLOUD||!authDirty)return;
  try{const o=packAuth();if(!o['creds.json'])return;await cloudPut('auth',o);authDirty=false;cloudState.authLast=Date.now();}catch(e){log('auth push fail',e.message);}
}
async function cloudRestore(){
  if(!CLOUD){log('CLOUD OFF: set SUPABASE_URL and SUPABASE_KEY on Render');return;}
  try{
    const remote=await cloudGet('db');
    const localHas=fs.existsSync(DB_PATH);
    if(remote&&typeof remote==='object'&&(!localHas||(Number(remote.savedAt)||0)>(Number(DB.savedAt)||0))){
      DB={...DB,...remote};try{fs.writeFileSync(DB_PATH,JSON.stringify(DB));}catch(e){}
      loadDB();log('DB restored from Supabase users='+Object.keys(DB.users).length);
    }
    if(!fs.existsSync(path.join(AUTH,'creds.json'))){
      const a=await cloudGet('auth');
      if(a&&a['creds.json']){fs.mkdirSync(AUTH,{recursive:true});for(const [f,c] of Object.entries(a))fs.writeFileSync(path.join(AUTH,path.basename(f)),c);log('WhatsApp session restored from Supabase');}
    }
    if(!fs.existsSync(OSM_FILE)){const p=await cloudGet('places_osm');if(Array.isArray(p)&&p.length){fs.writeFileSync(OSM_FILE,JSON.stringify(p));loadOsm();}}
    cloudState.ok=true;await cloudPush(true);
  }catch(e){cloudState.err=e.message;log('cloud restore fail',e.message,'- did you create the kv table?');}
}
function backupCreds(){try{const f=path.join(AUTH,'creds.json');if(!fs.existsSync(f))return;const t=fs.readFileSync(f,'utf8');JSON.parse(t);fs.writeFileSync(f+'.bak',t);}catch(e){}}
function restoreCredsIfBroken(){try{const f=path.join(AUTH,'creds.json');if(!fs.existsSync(AUTH))return;let bad=false;if(fs.existsSync(f)){try{JSON.parse(fs.readFileSync(f,'utf8'));}catch(e){bad=true;}}else if(fs.existsSync(f+'.bak'))bad=true;
  if(bad&&fs.existsSync(f+'.bak')){fs.copyFileSync(f+'.bak',f);log('creds.json restored from backup');}}catch(e){log('creds restore',e.message);}}
function backupLocal(){try{if(!fs.existsSync(DB_PATH))return;const t=fs.readFileSync(DB_PATH,'utf8');JSON.parse(t);fs.writeFileSync(DB_PATH+'.bak',t);}catch(e){log('local backup skipped',e.message);}}

function pushLedger(e){e.ts=Date.now();DB.ledger.entries.push(e);if(DB.ledger.entries.length>3000)DB.ledger.entries.splice(0,DB.ledger.entries.length-3000);}
loadDB();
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

// ---------- PLACES (places.csv only: indexed, never downloaded) ----------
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
const EMBED_PLACES=`Ga-Marishane|-24.72478|29.74191
Ga-Marishane Central (Monthele St)|-24.72698|29.74839
Ga-Marishane South|-24.72886|29.74867
Jane Furse|-24.7561|29.8586
Glen Cowie|-24.8167|29.8667
Schoonoord|-24.7458|29.9881
Nebo|-24.9189|29.7664
Ga-Masemola|-24.6667|29.6667
Ga-Maila Mapitsane|-24.6914|29.7112
Ga-Moloi|-24.7089|29.7845
Phokoane|-24.8542|29.7914
Mogorwane|-24.7789|29.8412
Ga-Tisane|-24.7385|29.8124
Mamone|-24.7312|29.8845
Ga-Phaahla|-24.7894|29.8956
Ga-Mampane|-24.8312|29.8345
Manganeng|-24.7145|29.9312
Ga-Nkoana|-24.6845|29.9145
Ga-Masha|-24.6512|29.8812
Ga-Radingwana|-24.8812|29.8412
Tshehlwaneng|-24.8645|29.8845
Kome|-24.8112|29.9212
Diphagane|-24.7745|29.9412
Makgane|-24.7212|29.9645
Mohlaletse|-24.6812|29.9812
Ga-Maloma|-24.7912|29.7512
Makhutso|-24.8412|29.7412
Vlakplaas|-24.9412|29.7312
Madibaneng|-24.7621|29.7812
Ga-Kgoete|-24.7492|29.7689
Mokwete|-24.7012|29.8312
Ga-Seopela|-24.8954|29.8123
Mathapisa|-24.8245|29.7812
Malegale|-24.7045|29.8612
Mabintwane|-24.7689|29.9112
Ga-Mohlala|-24.8456|29.8612
Lobethal|-24.6745|29.7912
Machacha|-24.6989|29.7456
Kgohloane|-24.7412|29.7212
Mampuru|-24.7812|29.8012
Ditwebeleng|-24.8712|29.7612
Patantswane|-24.9012|29.8312
Eenzaam|-24.7512|29.9612
Setlaboswane|-24.8312|29.9012
Mashabela|-24.7189|29.7612
Ga-Molopane|-24.7545|29.7489
Marulaneng|-24.7412|29.8712
Magukubjane|-24.7945|29.8212
Thabampshe|-24.8612|29.7112
Masehlaneng|-24.8845|29.7812
Burgersfort|-24.6776|30.3304
Praktiseer|-24.6214|30.3489
Steelpoort|-24.7289|30.1936
Ohrigstad|-24.7486|30.5661
Apel|-24.4161|29.7689
Atok|-24.3312|29.8345
Ga-Nkwana|-24.3712|29.8112
Strydkraal|-24.4512|29.7412
Ga-Selepe|-24.4812|29.8212
Mphanama|-24.5112|29.8612
Ga-Riba|-24.6412|30.2512
Ga-Motodi|-24.6589|30.2945
Driekop|-24.6012|30.1412
Mecklenburg|-24.5512|30.0812
Moroke|-24.5112|30.0412
Maandagshoek|-24.5812|30.1012
Ga-Malekana|-24.7112|30.1612
Ga-Mampuru|-24.7612|30.1212
Tukakgomo|-24.7912|30.1512
Ga-Mapodile|-24.7412|30.2112
Penge|-24.3812|30.3112
Ga-Maroga|-24.5612|30.2212
Bothashoek|-24.6345|30.3612
Alverton|-24.6512|30.3812
Mashamothane|-24.6912|30.2812
Taung|-24.6112|30.2812
Ga-Phasha|-24.4412|29.8812
Malokela|-24.4712|29.9412
Ga-Masha (Tubatse)|-24.6812|30.1812
Ngwaabe|-24.7612|30.1812
Riba Cross|-24.6489|30.2412
Makgemeng|-24.5312|30.1612
Mabocha|-24.7189|30.2412
Rostock|-24.3912|29.8612
Sefateng|-24.3512|29.8212
Bogalatladi|-24.3612|29.8512
Ga-Nchabeleng|-24.4312|29.7912
Masete|-24.4612|29.7712
Ditwebeleng (Tubatse)|-24.5412|30.1812
Mahlakwena|-24.4912|29.9812
Ga-Podile|-24.6612|30.2112
Kgautswane|-24.6912|30.4412
Manoke|-24.6112|30.3112
Modubeng|-24.6312|30.2712
Groblersdal|-25.1661|29.3936
Dennilton|-25.2764|29.1889
Monsterlus|-25.0419|29.7014
Hlogotlou|-25.0289|29.7145
Motetema|-25.1012|29.4612
Tafelkop|-25.0712|29.5212
Luckau|-25.0112|29.6212
Ga-Matlala Ramoshebo|-24.9812|29.6612
Elandsdoorn|-25.2612|29.1612
Ntwane|-25.2412|29.1212
Moutse|-25.2212|29.1012
Zaaiplaas|-25.0312|29.5512
Roossenekal|-25.1912|29.9212
Laersdrif|-25.3212|29.8512
Stoffberg|-25.4112|29.8312
Sephaku|-25.1512|29.5812
Ga-Kopa|-25.0812|29.6112
Mpheleng|-25.0512|29.6512
Masakaneng|-25.1412|29.4212
Ramogwerane|-25.0612|29.5612
Keerom|-25.1212|29.5412
Dikgalaopeng|-25.0912|29.6712
Kwarrielaagte|-25.2912|29.1412
Rammupudu|-25.0812|29.4912
Makaepea|-25.1112|29.5812
Marble Hall|-24.9661|29.2931
Leeuwfontein|-24.9312|29.3612
Moganyaka|-24.9012|29.4112
Elandskraal|-24.8512|29.4512
Tsimanyane|-24.8212|29.4812
Mbuzini|-24.8812|29.4312
Manapyane|-24.9512|29.4212
Moomane|-24.9712|29.4512
Ditholong|-24.8012|29.5112
Ga-Matlala Lehwelere|-24.7812|29.5512
Rathoke|-24.9112|29.5112
Vaalbank|-25.1212|29.2112
Matlerekeng|-24.9912|29.3312
Driefontein|-24.8712|29.3912
Mmakgatle|-24.8312|29.5312
Letebejane|-24.8612|29.4912
Spitskop|-24.9412|29.4812
Polokwane CBD|-23.8962|29.4486
Bendor|-23.8912|29.4812
Flora Park|-23.9045|29.4789
Fauna Park|-23.9145|29.4712
Ivy Park|-23.9212|29.4412
Nirvana|-23.9112|29.4312
Westenburg|-23.9012|29.4112
Ladanna|-23.8812|29.4312
Seshego|-23.8489|29.3936
Mankweng (Turfloop)|-23.8836|29.7189
Sebayeng|-23.7612|29.7012
Ga-Dikgale|-23.8012|29.7512
Ga-Mamabolo|-23.8412|29.7812
Ga-Molepo|-24.0112|29.7812
Ga-Mothapo|-23.9112|29.6612
Ga-Maja|-24.1212|29.5812
Ga-Chuene|-24.1612|29.5412
Ga-Matlala|-23.7512|29.0112
Moletjie|-23.7812|29.3112
Ga-Makweya|-23.8212|29.2612
Perskebult|-23.8112|29.3612
Blood River|-23.8312|29.3312
Lebowakgomo|-24.3036|29.5661
Zebediela|-24.31|29.27
Magatle|-24.3512|29.3212
Ga-Mphahlele|-24.3312|29.6812
Mafefe|-24.2112|29.9812
Mathabatha|-24.1812|29.8812
Tooseng|-24.2812|29.6212
Senwabarwana (Bochum)|-23.2812|29.1312
Alldays|-22.6812|29.1012
Ga-Manaka|-23.2112|29.0512
Ga-Kibi|-23.1512|28.9512
Vivo|-23.0412|29.2712
Tolwe|-22.9812|28.5812
Dendron (Mogwadi)|-23.3712|29.3212
Morebeng (Soekmekaar)|-23.4912|29.9312
Ga-Ramokgopa|-23.5412|29.8412
Botlokwa|-23.4812|29.7412
Tzaneen|-23.8336|30.1636
Nkowankowa|-23.8912|30.2812
Lenyenye|-23.9712|30.2912
Haenertsburg|-23.9412|29.9412
Letsitele|-23.8812|30.3912
Ga-Maake|-24.0212|30.2512
Giyani|-23.3112|30.7112
Nsami|-23.2512|30.7612
Homu|-23.3512|30.6512
Phalaborwa|-23.9412|31.1412
Namakgale|-23.9412|31.0312
Lulekani|-23.8712|31.0812
Gravelotte|-23.9512|30.6112
Modjadjiskloof|-23.6912|30.1412
Ga-Kgapane|-23.6412|30.2212
Hoedspruit|-24.3512|30.9512
Metz|-24.2112|30.4612
Thohoyandou|-22.9458|30.4847
Sibasa|-22.9412|30.4612
Shayandima|-22.9912|30.4112
Makwarela|-22.9312|30.4912
Makhado (Louis Trichardt)|-23.0439|29.9036
Elim|-23.1612|30.0512
Dzanani|-22.9012|30.0412
Tshakhuma|-23.0512|30.3112
Vuwani|-23.1212|30.4212
Malamulele|-23.0012|30.6912
Hlanganani|-23.2212|30.1812
Saselamani|-22.8512|30.8612
Musina|-22.3486|30.0419
Mutale|-22.4812|30.5112
Mokopane|-24.1861|29.0114
Mahwelereng|-24.1412|28.9812
Ga-Mapela|-23.9812|28.9212
Bakenberg|-23.8112|28.7812
Rebone|-23.5812|28.5812
Modimolle|-24.7014|28.4061
Phagameng|-24.6912|28.4212
Mookgophong|-24.5212|28.7112
Vaalwater|-24.2912|28.1112
Bela-Bela|-24.8836|28.2936
Lephalale|-23.6712|27.7412
Marapong|-23.6612|27.6312
Thabazimbi|-24.5912|27.4112
Northam|-24.9612|27.2712
Mabopane Unit A|-25.4976|28.1008
Mabopane Unit B|-25.4902|28.0954
Mabopane Unit C|-25.4835|28.1042
Mabopane Unit D|-25.4791|28.0918
Mabopane Unit E|-25.4748|28.1015
Mabopane Unit U|-25.5052|28.0846
Mabopane Unit X|-25.5124|28.0792
Mabopane Station|-25.5089|28.0967
Winterveld|-25.4328|28.0461
Ga-Rankuwa Zone 1|-25.6147|28.0014
Ga-Rankuwa Zone 2|-25.6085|28.0082
Ga-Rankuwa Zone 4|-25.5982|28.0154
Ga-Rankuwa Zone 5|-25.5912|28.0218
Ga-Rankuwa Industrial|-25.6025|27.9892
Soshanguve Block F|-25.5241|28.1045
Soshanguve Block G|-25.5189|28.0982
Soshanguve Block H|-25.5146|28.1003
Soshanguve Block K|-25.5064|28.1118
Soshanguve Block L|-25.5012|28.1165
Soshanguve Block M|-25.4958|28.121
Soshanguve Block VV|-25.4785|28.1194
Soshanguve Block XX|-25.4721|28.1268
Hammanskraal|-25.4056|28.2764
Temba|-25.3894|28.2619
Akasia|-25.6642|28.1419
Rosslyn|-25.6264|28.0911
Pretoria North|-25.6764|28.1742
Pretoria CBD|-25.7479|28.2293
Mamelodi West|-25.7145|28.3688
Mamelodi East|-25.7182|28.4195
Atteridgeville|-25.7731|28.0758
Centurion|-25.8603|28.1894
Midrand|-25.9992|28.1263
Sandton|-26.1076|28.0567
Johannesburg CBD|-26.2041|28.0473
Soweto|-26.2485|27.854
Tembisa|-25.9964|28.2268
Mbombela (Nelspruit)|-25.4753|30.9694
eMalahleni (Witbank)|-25.8728|29.2553
Middelburg|-25.7753|29.4647
Secunda|-26.5158|29.1914
Rustenburg|-25.6544|27.2559
Brits|-25.6347|27.7803
Klipgat|-25.4385|27.9712
Hebron|-25.5458|28.0189
Mahikeng|-25.8653|25.6442
Durban|-29.8587|31.0218
Pietermaritzburg|-29.6006|30.3794
Richards Bay|-28.7807|32.0383
Cape Town|-33.9249|18.4241
George|-33.963|22.4617
Gqeberha (Port Elizabeth)|-33.9608|25.6022
East London|-33.0153|27.9116
Mthatha|-31.5889|28.7844
Bloemfontein|-29.0852|26.1596
Welkom|-27.9774|26.735
Kimberley|-28.7282|24.7499
Upington|-28.4572|21.2425`;
function loadCSV(){
  for(const s of SEED)addPlace(s[0],s[1],s[2]);
  for(const l of EMBED_PLACES.split('\n')){const a=l.split('|');if(a.length===3)addPlace(a[0],parseFloat(a[1]),parseFloat(a[2]));}
  const base=PLACES.length;
  try{
    const p=path.join(__dirname,'places.csv');
    if(!fs.existsSync(p)){CSV_STATE='built-in list only (no places.csv)';log(CSV_STATE);}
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
  CSV_COUNT=PLACES.length-base;log('Built-in places',base);
  for(const p of DB.learned||[])if(p&&addPlace(p.name,p.lat,p.lon))LEARNED_COUNT++;
  log('Places',PLACES.length,'(csv',CSV_COUNT,'learned',LEARNED_COUNT+')');
}
loadCSV();

// ---------- OSM PLACE GROWER (real places from OpenStreetMap, saved to places_osm.json + Supabase) ----------
const OSM_FILE=path.join(__dirname,'places_osm.json');
const OSM_CAT={city:'City',town:'Town',village:'Village',hamlet:'Hamlet',suburb:'Suburb',neighbourhood:'Neighbourhood',locality:'Locality',isolated_dwelling:'Homestead'};
let growing=false;
function loadOsm(){let n=0;try{if(fs.existsSync(OSM_FILE)){const a=JSON.parse(fs.readFileSync(OSM_FILE,'utf8'));for(const r of a)if(addPlace(r[0],r[1],r[2]))n++;}}catch(e){log('osm load',e.message);}if(n)log('OSM places added',n);return n;}
loadOsm();
async function growPlaces(isos){
  if(growing)return{busy:true};growing=true;
  try{
    isos=(isos&&isos.length)?isos:['ZA-LP'];
    let all=[];try{if(fs.existsSync(OSM_FILE))all=JSON.parse(fs.readFileSync(OSM_FILE,'utf8'));}catch(e){}
    const have=new Set(all.map(r=>norm(r[0])+'|'+r[1].toFixed(3)+'|'+r[2].toFixed(3)));
    let added=0,found=0;
    for(const iso of isos){
      if(!/^ZA-[A-Z]{2}$/.test(iso))continue;
      const q='[out:json][timeout:240];area["ISO3166-2"="'+iso+'"]->.a;(node["place"~"^(city|town|village|hamlet|suburb|neighbourhood|locality|isolated_dwelling)$"]["name"](area.a););out;';
      let els=null;
      for(const url of ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter']){
        try{const r=await fetch(url,{method:'POST',body:'data='+encodeURIComponent(q),headers:{'Content-Type':'application/x-www-form-urlencoded'},signal:AbortSignal.timeout(250000)});
          if(r.ok){els=(await r.json()).elements||[];break;}log('overpass HTTP',r.status);}catch(e){log('overpass',e.message);}
      }
      if(!els)continue;found+=els.length;
      for(const e of els){
        const t=e.tags||{};const name=String(t.name||'').replace(/\s+/g,' ').trim().slice(0,60);
        if(name.length<2||!isFinite(e.lat)||!isFinite(e.lon))continue;
        const n=norm(name);if(n.length<2)continue;
        if((BYNORM.get(n)||[]).some(i=>Math.abs(PLACES[i].lat-e.lat)<0.05&&Math.abs(PLACES[i].lon-e.lon)<0.05))continue;
        const lat=Math.round(e.lat*1e5)/1e5,lon=Math.round(e.lon*1e5)/1e5;
        if(addPlace(name,lat,lon)){all.push([name,lat,lon,OSM_CAT[t.place]||'Place']);added++;}
      }
    }
    if(added){try{fs.writeFileSync(OSM_FILE,JSON.stringify(all));}catch(e){log('osm write',e.message);}try{await cloudPut('places_osm',all);}catch(e){log('osm cloud',e.message);}}
    return{found,added,total:PLACES.length};
  }finally{growing=false;}
}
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
  if(best>=0.85&&(!second||second[0]<best-0.1))return{kind:'found',place:PLACES[top[0][1]]};
  return{kind:'list',list};
}
function findExact(name){const a=BYNORM.get(norm(name));return a?PLACES[a[0]]:null;}
const MENUS={janefurse:['Jane Furse Crossing','Jane Furse Plaza','Jane Furse Hospital'],marishane:['Pick and Shovel Marishane','140 Monthele Street','Ga-Marishane'],gamarishane:['Pick and Shovel Marishane','140 Monthele Street','Ga-Marishane'],mamone:['Mamone Supermarket','Mamone'],tisane:['Ga-Tisane','Tisane Motel'],gatisane:['Ga-Tisane','Tisane Motel']};

// ---------- FARE (Bolt minus 3%) ----------
function getSurge(ts){const s=sast(ts),h=s.h,d=s.dow;if(h>=22||h<5)return DB.prices.night;if((h>=6&&h<9)||(h>=16&&h<19))return 1.2;if(d===5&&h>=20)return 1.3;return 1;}
function audit(who,what){try{DB.audit.push({ts:Date.now(),who,what});if(DB.audit.length>2000)DB.audit.splice(0,DB.audit.length-2000);save();}catch(e){}}
function calcFare(km,type,shared,ts){
  const P=DB.prices;let priv=Math.max(P.min,P.base+km*P.km);
  if(type==='GROUP')priv*=P.group;if(type==='VIP')priv*=P.vip;if(type==='ZOOM')priv*=P.zoom;if(type==='PARCEL')priv*=0.85;
  let b=priv;if(shared)b=Math.max(P.sharedMin,priv/P.sharedDiv);
  const s=Math.min(getSurge(ts),P.busyCap);
  return{fare:Math.round(b*s),surge:s,base:P.base,perKm:P.km};
}

// ---------- MESSAGES (English / Sepedi) ----------
const M={
en:{
hi:()=>'Hi, welcome to Monthele Rides\n'+SLOGAN+'\nWhere are you? Type a place or area (e.g. Jane Furse, Marishane, Mamone, Tisane).\nType HELP for commands.',
where:t=>t+' Where are you?',
live:n=>n+'\nSend LIVE location (compulsory): tap + > Location > Share live location.',
liveReq:()=>'Live Location compulsory. Normal pin is not accepted for pickup.',
livePin:()=>'Send LIVE location, not pin',
liveOn:()=>'Live location ON.\nWhere would you like to go?',
drop:()=>'Where would you like to go?',
pax:()=>'1 Solo\n2 Group\n3 Parcel\n(Type STOP to add a stop)',
yes:()=>'1 or YES to book, OFFER amount to name your price, 2 or CANCEL to stop.',
searching:()=>'Searching for a driver. We keep trying for about 3 minutes. CANCEL to stop.',
cancelled:()=>'Cancelled. Type Hi',
notFound:t=>'Place not found: '+t,
similar:()=>'Similar places:',
thanks:n=>'Thanks '+n+'/5'},
nso:{
hi:()=>'Dumela, o amogetšwe go Monthele Rides\n'+SLOGAN+'\nO mo kae? Ngwala lefelo goba motse (mohlala: Jane Furse, Marishane, Mamone, Tisane).\nNgwala HELP go bona ditaelo.',
where:t=>t+' O mo kae?',
live:n=>n+'\nRomela LIVE location (e a hlokega): + > Location > Share live location.',
liveReq:()=>'Live Location e a hlokega. Pin ya tlwaelo ga e amogelwe.',
livePin:()=>'Romela LIVE location, e sego pin',
liveOn:()=>'Live location e butšwe.\nO yo ya kae?',
drop:()=>'O yo ya kae?',
pax:()=>'1 Motho a tee (Solo)\n2 Sehlopha (Group)\n3 Parcel\n(Ngwala STOP go oketša lefelo)',
yes:()=>'Ngwala 1 goba YES go netefatša, OFFER tlhwatlhwa go ikgethela theko, CANCEL go emiša.',
searching:()=>'Re nyaka mokgweri. Re leka metsotso e ka bago 3. CANCEL go emiša.',
cancelled:()=>'E khanseletšwe. Ngwala Hi',
notFound:t=>'Lefelo ga le a hwetšwa: '+t,
similar:()=>'Mafelo a go swana:',
thanks:n=>'Ke a leboga '+n+'/5'}};
function tx(u,k,...a){const l=(u&&u.lang==='nso'&&M.nso[k])?M.nso:M.en;return l[k](...a);}

// ---------- WHATSAPP SEND LAYER ----------
let sock=null,isConnected=false,gen=0,starting=false,registered=false,lastConnectedAt=Date.now(),lastRestartAt=0,attempts=0,restartTimer=null,pairTimer=null;
let logouts=0;let lastQR='',lastCode='',codeBusy=false,lastCodeAt=0;
const outbox=[];
function chunkText(t){const out=[];t=String(t);while(t.length>3500){let i=t.lastIndexOf('\n',3500);if(i<500)i=3500;out.push(t.slice(0,i));t=t.slice(i);}out.push(t);return out;}
let lastSendAt=0;
async function sendJid(jid,text){
  if(!jid||text===undefined||text===null||text==='')return false;
  for(const part of chunkText(text)){
    let ok=false;
    for(let a=0;a<2&&!ok;a++){
      try{if(!sock||!isConnected)throw new Error('offline');const gap=Date.now()-lastSendAt;if(gap<600)await sleep(600-gap+Math.floor(Math.random()*300));try{await sock.sendPresenceUpdate('composing',jid);await sleep(300+Math.floor(Math.random()*500));}catch(e){}await sock.sendMessage(jid,{text:part});lastSendAt=Date.now();ok=true;}
      catch(e){if(!isConnected){outbox.push({jid,text:part,ts:Date.now()});if(outbox.length>300)outbox.shift();return false;}await sleep(800);}
    }
    if(!ok)log('send failed',jid);
  }
  return true;
}
async function flushOutbox(){const items=outbox.splice(0,outbox.length);for(const o of items){if(Date.now()-o.ts>30*60000)continue;await sendJid(o.jid,o.text);await sleep(1000+Math.floor(Math.random()*1500));}}
async function notifyOwner(t){return sendJid(DB.ownerJid||OWNER+'@s.whatsapp.net',t);}
async function notifyPhone(p,t){return sendJid(jidFor(p),t);}

// ---------- TRIP ENGINE ----------
const timers={};
function clearT(id){if(timers[id]){clearTimeout(timers[id]);delete timers[id];}}
function activeTripOf(p){return Object.values(DB.trips).find(t=>(t.rider===p||t.driver===p)&&['WAITING','ACCEPTED','ARRIVED','ON_TRIP'].includes(t.status));}
function riderOpenTrips(p){return Object.values(DB.trips).filter(t=>t.rider===p&&['SCHEDULED','WAITING','ACCEPTED','ARRIVED','ON_TRIP','NO_DRIVER'].includes(t.status));}
function ratingText(d){return d.rCount?(Math.round(d.rSum/d.rCount*10)/10)+'/5':'new';}
function drvFree(d){return(d.blocked||d.suspended||!d.approved)?'OFFLINE':'ONLINE';}
function blockMsg(d){return 'BLOCKED. You owe '+R(debtOf(d))+'. Pay Payshap '+PAY_TO+' then send PAID amount. After owner CONFIRM PAYMENT of the full amount you can go ONLINE.';}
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
  if(!t.waitStart)t.waitStart=Date.now();
  t.offered=t.offered||[];const c=nearbyDrivers(t);
  if(!c.length){
    if(t.offered.length){t.offered=[];t.rounds=(t.rounds||0)+1;}else t.empty=(t.empty||0)+1;
    if((t.rounds||0)>=2||(t.empty||0)>=6){t.status='NO_DRIVER';t.current='';t.noDriverAt=Date.now();save();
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
  {const ru=getUser(t.rider);if(ru.contact)notifyPhone(normPhone(ru.contact),'Monthele Rides: '+label(t.rider)+' is on a trip.\n'+t.from+' to '+t.to+'\nDriver '+d.name+' '+d.car+' '+d.plate).catch(()=>{});}
  await sendJid(t.riderJid,'Driver '+d.name+' '+d.car+' '+d.plate+' ('+ratingText(d)+')\nCode '+t.code+(eta?'\nETA about '+eta+' min':'')+'\nShare trip: SHARE 07xxxxxxxx. SOS for help.');
}
async function cancelTrip(t,role,reason){
  clearT(t.id);const drv=t.driver?DB.drivers[t.driver]:null;reason=reason||'';
  if(t.status==='WAITING'&&t.current&&!t.driver){notifyPhone(t.current,'Trip #'+t.id+' was cancelled by the rider.').catch(()=>{});t.current='';}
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
  t.status='WAITING';t.waitStart=Date.now();t.offered=[];t.excluded=[];t.empty=0;t.rounds=0;save();
  await sendJid(t.riderJid,'Your scheduled ride #'+t.id+' is starting now. '+tx(u,'searching'));
  if(t.repeat){const id=String(DB.nextTripId++);const n=nextRunAt(t.runAt,t.repeat);
    DB.trips[id]={...JSON.parse(JSON.stringify(t)),id,code:String(Math.floor(1000+Math.random()*9000)),status:'SCHEDULED',runAt:n,driver:'',current:'',offered:[],excluded:[],history:[],noticed:false,empty:0,rounds:0,created:Date.now()};
    save();}
  await dispatch(t.id);
}

// ---------- WEEKLY PAYMENT WINDOW ----------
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
      await notifyPhone(p,head+'\nYou worked this week and owe '+R(debt)+' commission.\nPay Payshap '+PAY_TO+' then send: PAID '+debt+'\nPay between Friday and Sunday 23:59. If not paid in full you are BLOCKED Monday 00:01.');await sleep(400);}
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

// ---------- BOT STATE ----------
const clients={};
const seen=new Map();const flood=new Map();
function cleanName(t){return String(t||'').replace(/[\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().slice(0,60);}
function helpText(isOwner,isDrv,topic){
  topic=String(topic||'').toUpperCase();
  if(isOwner){
    const O={'1':'LIVE','2':'DRIVERS','3':'MONEY','4':'PRICING','5':'SAFETY','6':'SYSTEM'};topic=O[topic]||topic;
    if(topic==='LIVE')return 'OWNER 1 - LIVE\n1 Today summary\n2 Active trips\n3 Online drivers\n4 Top riders\n5 Places count\n0 Back\n\nExtra: TRIP id, WHO number, CANCELTRIP id reason';
    if(topic==='DRIVERS')return 'OWNER 2 - DRIVERS\n1 All drivers\n2 Waiting for approval\n3 Blocked or suspended\n4 How to approve / block\n0 Back\n\nExtra: APPROVE n, SUSPEND n, UNSUSPEND n, BLOCK n, UNBLOCK n';
    if(topic==='MONEY')return 'OWNER 3 - MONEY\n1 Who owes (debts)\n2 Week report\n3 Confirm a payment\n4 Record a payout\n5 Credit or adjust wallet\n0 Back';
    if(topic==='PRICING')return 'OWNER 4 - PRICING\n1 Show prices\n2 Promo codes\n3 Change a price\n0 Back';
    if(topic==='SAFETY')return 'OWNER 5 - SAFETY\n1 Complaints and reports\n2 Broadcast to everyone\n3 Message one number\n4 Block or unblock a rider\n0 Back';
    if(topic==='SYSTEM')return 'OWNER 6 - SYSTEM\n1 Status check\n2 Backup now\n3 Audit log\n4 Add real places (OpenStreetMap)\n5 Restart WhatsApp link\n0 Back';
    return 'OWNER MENU - '+SLOGAN+'\n1 Live and trips\n2 Drivers\n3 Money\n4 Pricing\n5 Safety and messages\n6 System and backup\n\nReply with a number. 0 = this menu.';
  }
  if(isDrv){
    if(topic==='RIDE'||topic==='BOOK')return 'BOOK A RIDE\nHi - book\nPRICE - estimate\nCANCEL or 9';
    if(topic==='MONEY')return 'MONEY\nEARNINGS - today and week\nWALLET - balance\nDEBT - what you owe\nPAID amount - after paying commission\nPAYOUT - request payout';
    if(topic==='TRIP')return 'DURING A TRIP\nACCEPT id / DECLINE id\nARRIVED\nSTART code\nDONE\nNOSHOW\nCANCEL reason\nSOS';
    return 'DRIVER MENU - '+SLOGAN+'\nONLINE - start work\nOFFLINE - stop work\nEARNINGS / WALLET\n\nHELP TRIP - trip steps\nHELP MONEY - payments\nHELP RIDE - book as rider\nSupport '+BOOKING_NUMBER;
  }
  if(topic==='TRIP')return 'DURING A TRIP\nCANCEL or 9\nSHARE 07xxxxxxxx\nWHEREIS - driver location\nSOS - emergency\nRECEIPT / HISTORY';
  if(topic==='MORE'||topic==='ACCOUNT')return 'MORE\nZOOM - cheaper\nVIP - premium\nSPLIT - shared seat\nREPEAT / FAV\nSCHEDULE 07:30 DAILY\nPOINTS / REFERRAL / PROMO code\nCONTACT 07xxxxxxxx\nSEPEDI / ENGLISH\nDRIVER - join as driver';
  return 'MONTHELE RIDES - '+SLOGAN+'\nHi - book a ride\nPRICE - check price\nTRIPS - my trips\nCANCEL or 9\n\nHELP TRIP - during a trip\nHELP MORE - extras\nSupport '+BOOKING_NUMBER;
}
function parseAmt(s){const v=parseFloat(String(s||'').replace(',','.').replace(/[^\d.]/g,''));return(isFinite(v)&&v>0&&v<100000)?round2(v):0;}
function resolveDriver(arg){const c=normPhone(arg);return DB.drivers[c]&&DB.drivers[c].name?c:'';}

// ---------- MESSAGE HANDLER ----------
async function handle(m){
  if(!m||!m.message||!m.key||m.key.fromMe)return;
  const from=m.key.remoteJid;if(!from||from.endsWith('@g.us')||from==='status@broadcast'||from.endsWith('@broadcast')||from.endsWith('@newsletter'))return;
  const id=m.key.id;if(id){if(seen.has(id))return;seen.set(id,1);if(seen.size>3000){const k=seen.keys().next().value;seen.delete(k);}}
  const ts=Number(m.messageTimestamp&&m.messageTimestamp.low!==undefined?m.messageTimestamp.low:m.messageTimestamp)||0;if(ts&&Date.now()/1000-ts>600)return;
  let altJ=m.key.remoteJidAlt||'';
  if(!altJ&&from.endsWith('@lid')){try{const lm=sock&&sock.signalRepository&&sock.signalRepository.lidMapping;if(lm&&lm.getPNForLID){const r=await lm.getPNForLID(from);if(r)altJ=String(r);}}catch(e){}}
  const phone=String(altJ||from).split('@')[0].split(':')[0];
  const msg=m.message.ephemeralMessage?.message||m.message.viewOnceMessage?.message||m.message;
  const user=getUser(phone);user.jid=from;{const alt=String(altJ||'').split('@')[0].split(':')[0];if(alt)user.pn=alt;if(m.pushName)user.name=cleanName(m.pushName);}const drv=findDriver(phone);if(drv)drv.jid=from;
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
  if(user.contact)notifyPhone(normPhone(user.contact),'SOS ALERT from '+label(phone)+' (Monthele Rides)'+(user.liveLink?'\nLast location: '+user.liveLink:'')+'\nPlease call them or 112.').catch(()=>{});
  s+=user.liveLink?'Last location: '+user.liveLink+'\n':'No live location yet.\n';s+='Live updates will follow.';
  user.sosUntil=Date.now()+30*60000;save();await notifyOwner(s);
  await reply('Call 112 now. Support '+BOOKING_NUMBER+'. The owner has your trip details'+(user.liveLink?' and last live location':'')+'. Keep live location ON.');
}

async function handleText(ctx){
  const {phone,user,drv,reply,isOwner,text,lower,upper,cmd,args,arg}=ctx;const c=clients[phone];
  if(c)c.ts=Date.now();
  if(upper==='MYID'){await reply('ID '+phone+' Owner '+(isOwner?'YES':'NO')+' Places '+PLACES.length);return;}
  if(upper==='IAMOWNER '+OWNER_CODE.toUpperCase()){DB.ownerId=phone;DB.ownerJid=ctx.from;save();await reply('Owner recognized. Type STATUS');return;}
  if(['SEPEDI','NSO'].includes(upper)||upper==='LANGUAGE SEPEDI'){user.lang='nso';await reply('Sepedi e kgethilwe. Ngwala Hi.');return;}
  if(['ENGLISH','LANGUAGE ENGLISH'].includes(upper)){user.lang='en';await reply('English selected. Type Hi.');return;}
  if(cmd==='CANCEL'){await doCancel(ctx);return;}
  // driver registration
  if(c&&c.step==='driver_name'){getDriver(phone).name=cleanName(text);c.step='driver_car';save();await reply('Car?');return;}
  if(c&&c.step==='driver_car'){getDriver(phone).car=cleanName(text);c.step='driver_plate';save();await reply('Plate?');return;}
  if(c&&c.step==='driver_plate'){getDriver(phone).plate=upper.slice(0,15);c.step='driver_area';save();await reply('Area?');return;}
  if(c&&c.step==='driver_area'){const d=getDriver(phone);d.area=cleanName(text);d.jid=ctx.from;delete clients[phone];save();await reply('Thank you. Wait for approval.\n\nDRIVER GUIDE\nONLINE = start work, then send your live location\nACCEPT id = take a trip\nARRIVED when you reach the rider\nSTART code = rider gives 4-digit code\nDONE = finish\nEARNINGS, WALLET, DEBT, SUPPORT anytime\nCommission is paid by Friday via Payshap '+PAY_TO+' then send PAID amount');
    await notifyOwner('New driver: '+d.name+' '+d.car+' '+d.plate+' '+d.area+'\nAPPROVE '+phone);return;}
  if(upper==='SOS'){await doSOS(ctx);return;}
  if(lower==='support'){await reply(BOOKING_NUMBER+' '+EMAIL);return;}
  if(cmd==='HELP'||cmd==='MENU'||cmd==='AMEHLO'){if(isOwner){const t=String(args[0]||'').toUpperCase();const mp={LIVE:'1',DRIVERS:'2',MONEY:'3',PRICING:'4',SAFETY:'5',SYSTEM:'6'};user.om=/^[1-6]$/.test(t)?t:(mp[t]||'M');user.omAt=Date.now();}await reply(helpText(isOwner,!!drv,args[0]));return;}
  if(c&&c.step==='pickup_live'){await reply(tx(user,'liveReq'));return;}
  if(text==='9'&&(clients[phone]||riderOpenTrips(phone).length)){await doCancel(ctx);return;}
  if(isOwner&&await ownerCmd(ctx))return;
  if(drv&&await driverCmd(ctx))return;
  if(await riderCmd(ctx))return;
  if(lower==='driver'){clients[phone]={step:'driver_name',ts:Date.now()};await reply('Full name?');return;}
  if(!clients[phone]&&user.ratingPending&&['1','2','3','4','5'].includes(text)){await rateDriver(ctx,Number(text));return;}
  if(clients[phone]){if(await flow(ctx))return;}
  if(!clients[phone]&&['hi','hello','hey','taxi','dumela','molo','start'].includes(lower)){
    const open=riderOpenTrips(phone)[0];if(open){await reply(tripLine(open)+'\n\nOne ride at a time. To book another, cancel this one first: send 9 or CANCEL.');return;}
    if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return;}
    clients[phone]={step:'pickup',ts:Date.now()};await reply(tx(user,'hi'));
    if(!user.guided){user.guided=true;save();await reply('HOW IT WORKS\n1 Type your pickup place\n2 Type where you are going\n3 See the price, reply YES\n4 Driver details come to you\n5 Give the driver the 4-digit code to start\nCancel anytime: 9 or CANCEL\nEmergency: SOS\nHelp: HELP');}
    return;}
  if(!clients[phone]){const open=riderOpenTrips(phone)[0];await reply(open?tripLine(open):(isOwner?'Owner: type HELP for your menu, or Hi to book a ride.':'Monthele Rides Type Hi'));}
}

async function resolveJid(n){try{if(!sock||!isConnected)return null;const r=await sock.onWhatsApp(n+'@s.whatsapp.net');if(r&&r[0]&&r[0].exists)return r[0].jid;}catch(e){log('onWhatsApp',e.message);}return null;}
function label(p){const u=DB.users[p]||{};return (u.name||'A rider')+(u.pn?' '+u.pn:'');}
function tripLine(t){
  const dv=t.driver&&DB.drivers[t.driver];
  return '#'+t.id+' '+t.status+' '+t.from+' to '+t.to+' '+R(t.price)+(t.runAt?' at '+pad(sast(t.runAt).h)+':'+pad(sast(t.runAt).mi)+' '+dayKey(t.runAt)+(t.repeat?' '+t.repeat:''):'')+(dv?'\nDriver '+dv.name+' '+dv.car+' '+dv.plate+' Code '+t.code:'')+'\nCANCEL '+t.id+' to cancel';
}

async function doCancel(ctx){
  const {phone,user,reply,args}=ctx;
  delete clients[phone];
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

// ---------- RIDER COMMANDS ----------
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
    if(upper!=='PRICE'){const ex=riderOpenTrips(phone)[0];if(ex){await reply(tripLine(ex)+'\n\nOne ride at a time. To book another, cancel this one first: send 9 or CANCEL.');return true;}}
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
    t.status='WAITING';t.waitStart=Date.now();t.offered=[];t.excluded=[];t.rounds=0;t.empty=0;t.noticed=false;save();await reply(tx(user,'searching'));await dispatch(t.id);return true;}
  if(cmd==='SHARE'){const t=activeTripOf(phone);const n=normPhone(args[0]);
    if(!t||t.rider!==phone){await reply('No active trip to share');return true;}
    if(!/^27\d{9}$/.test(n)||n===phone||n===user.pn){await reply('Use: SHARE 0821234567');return true;}
    const jid=await resolveJid(n);if(!jid){await reply('That number is not on WhatsApp');return true;}
    const dv=t.driver&&DB.drivers[t.driver];
    await sendJid(jid,'Trip shared by '+label(phone)+'\nMonthele Rides #'+t.id+' '+t.status+'\n'+t.from+' to '+t.to+'\n'+(dv?'Driver '+dv.name+' '+dv.car+' '+dv.plate+'\n':'')+(user.liveLink?'Rider location: '+user.liveLink:''));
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

// ---------- BOOKING FLOW ----------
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
  await reply('R'+fare+' '+c.pickup+' to '+c.dropoff+(c.stops&&c.stops.length?' +'+c.stops.length+' stop':'')+' '+km+'km ~'+mins+'min'+(v.surge>1?' (busy x'+v.surge+')':'')+note+'\n'+km+'km x R'+v.perKm+' + R'+v.base+(c.shared?' (shared seat)':'')+'\nPay cash or Payshap to driver. Drivers online: '+online+'\n'+(c.estimate?'PRICE only. CANCEL to close.':tx(user,'yes')));
  return true;
}
async function book(ctx,pay){
  const {phone,user,reply,from}=ctx;const c=clients[phone];
  {const ex=riderOpenTrips(phone)[0];if(ex&&!(c&&c.estimate)){delete clients[phone];await reply(tripLine(ex)+'\n\nOne ride at a time. To book another, cancel this one first: send 9 or CANCEL.');return;}}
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

// ---------- DRIVER COMMANDS ----------
async function driverCmd(ctx){
  const {phone,drv:d,reply,text,upper,cmd,args,arg}=ctx;
  switch(cmd){
  case 'ONLINE':{const w=canWork(d);if(w){await reply(w);return true;}d.status='ONLINE';save();await reply('ONLINE. Send your live location so nearest-driver dispatch can find you.');return true;}
  case 'OFFLINE':{if(d.status==='BUSY'){await reply('You have an active trip. Finish with DONE first.');return true;}d.status='OFFLINE';save();await reply('OFFLINE');return true;}
  case 'WALLET':await reply('Wallet '+WAL(d.wallet)+(d.wallet<0?' (you owe '+R(debtOf(d))+')':'')+'\nWeekly payment window Friday to Sunday 23:59. Payout '+PAYOUT_DAY);return true;
  case 'DEBT':{await reply('You owe '+R(debtOf(d))+(d.blocked?'\nYou are BLOCKED.':'')+'\nPay Payshap '+PAY_TO+' (reference '+phone+') then send: PAID amount\nDeadline Sunday 23:59, otherwise blocked Monday 00:01.');return true;}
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
    t.status='COMPLETED';t.doneAt=Date.now();const o=round2(t.price*DB.prices.commission);t.commission=o;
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

// ---------- OWNER COMMANDS ----------
const OM={
 '1':['dash','active','onlinedrivers','riders','PLACES'],
 '2':['drivers','pending','blocked',{t:'APPROVE 0821234567\nSUSPEND 0821234567\nUNSUSPEND 0821234567\nBLOCK 0821234567\nUNBLOCK 0821234567\n(use the driver number)'}],
 '3':['DEBTS','WEEKLY',{t:'After a driver pays you:\nCONFIRM PAYMENT 0821234567 150'},{t:'After you pay a driver out:\nPAYOUTDONE 0821234567 500'},{t:'CREDIT 0821234567 100  (add)\nADJUST 0821234567 -50 reason  (add or remove)'}],
 '4':['prices','PROMOS',{t:'PRICE BASE 20\nPRICE KM 6.25\nPRICE MIN 50\nPRICE SHARED 35\nPRICE NIGHT 1.2\nPRICE CAP 1.3\nPRICE COMMISSION 15\nPROMOADD CODE value\nPROMODEL CODE'}],
 '5':['REPORTS',{t:'BROADCAST DRIVERS your message\nBROADCAST RIDERS your message\nBROADCAST ALL your message'},{t:'MSG 0821234567 your message'},{t:'BLOCKRIDER 0821234567\nUNBLOCKRIDER 0821234567'}],
 '6':['status','backup','audit','GROWPLACES','restartbot']
};
async function runOwner(ctx,line){const a=line.trim().split(/\s+/);return ownerCmd({...ctx,text:line,lower:line.toLowerCase(),upper:line.toUpperCase(),cmd:a[0].toUpperCase(),args:a.slice(1),arg:a.slice(1).join(' ')});}
async function ownerMenuKey(ctx){
  const {phone,reply,user}=ctx;const d=String(ctx.lower).trim();
  if(!/^\d$/.test(d)||clients[phone]||user.ratingPending)return false;
  let st=user.om;if(!st||Date.now()-(user.omAt||0)>30*60000)st='M';
  user.omAt=Date.now();
  if(st==='M'){if(/^[1-6]$/.test(d)){user.om=d;await reply(helpText(true,false,d));}else{user.om='M';await reply(helpText(true,false,''));}return true;}
  if(d==='0'){user.om='M';await reply(helpText(true,false,''));return true;}
  const act=(OM[st]||[])[Number(d)-1];
  if(!act){await reply(helpText(true,false,st));return true;}
  if(typeof act==='object'){await reply(act.t);return true;}
  await runOwner(ctx,act);return true;
}
async function ownerCmd(ctx){
  const {phone,reply,lower,upper,cmd,args,arg}=ctx;
  if(await ownerMenuKey(ctx))return true;
  if(lower==='pending'){const a=Object.entries(DB.drivers).filter(([p,d])=>d.name&&!d.approved);await reply('WAITING FOR APPROVAL '+a.length+'\n'+(a.map(([p,d])=>d.name+' '+d.car+' '+d.plate+'\nAPPROVE '+p).join('\n\n')||'None'));return true;}
  if(lower==='blocked'){const a=Object.entries(DB.drivers).filter(([p,d])=>d.name&&(d.blocked||d.suspended));await reply('BLOCKED OR SUSPENDED '+a.length+'\n'+(a.map(([p,d])=>d.name+' '+p+(d.blocked?' BLOCKED '+R(debtOf(d)):'')+(d.suspended?' SUSPENDED':'')).join('\n')||'None'));return true;}
  if(cmd==='GROWPLACES'){await reply('Downloading real places from OpenStreetMap. This can take a few minutes.');
    const isos=args.length?args.map(a=>a.toUpperCase()):['ZA-LP','ZA-GT'];
    growPlaces(isos).then(r=>reply(r.busy?'Already running':('Places: found '+r.found+', added '+r.added+', total '+r.total+(r.found?'':'\nDownload failed, try again later')))).catch(e=>reply('Failed: '+e.message));return true;}
  if(lower==='riders'){const r=Object.entries(DB.users).filter(([p,u])=>u.trips>0||u.lastMsg);const top=r.sort((a,b)=>(b[1].trips||0)-(a[1].trips||0)).slice(0,10);
    await reply('RIDERS '+Object.keys(DB.users).length+'\n'+(top.map(([p,u])=>(u.name||'-')+' '+(u.pn||p)+' trips '+(u.trips||0)+(u.blocked?' BLOCKED':'')).join('\n')||'None'));return true;}
  if(lower==='active'||lower==='live'){const a=Object.values(DB.trips).filter(t=>['WAITING','ACCEPTED','ARRIVED','ON_TRIP','NO_DRIVER'].includes(t.status));
    await reply('ACTIVE '+a.length+'\n'+(a.slice(0,15).map(t=>'#'+t.id+' '+t.status+' '+t.from+'>'+t.to+' R'+t.price).join('\n')||'None'));return true;}
  if(lower==='onlinedrivers'){const a=Object.entries(DB.drivers).filter(([p,d])=>d.name&&['ONLINE','BUSY'].includes(d.status));
    await reply('ONLINE '+a.length+'\n'+(a.map(([p,d])=>d.name+' '+p+' '+d.status).join('\n')||'None'));return true;}
  if(cmd==='CANCELTRIP'){const t=DB.trips[args[0]];if(!t||!['WAITING','ACCEPTED','ARRIVED','ON_TRIP','SCHEDULED','NO_DRIVER'].includes(t.status)){await reply('Use: CANCELTRIP id reason');return true;}
    const why=args.slice(1).join(' ')||'Cancelled by Monthele';if(t.driver)await notifyPhone(t.driver,'Trip #'+t.id+' cancelled by Monthele. '+why);
    await cancelTrip(t,'owner',why);audit(phone,'CANCELTRIP '+t.id+' '+why);await reply('Trip #'+t.id+' cancelled');return true;}
  if(cmd==='ADJUST'){const c=resolveDriver(args[0]);const v=parseFloat(String(args[1]||'').replace(',','.'));if(!c||!isFinite(v)||v===0||Math.abs(v)>100000){await reply('Use: ADJUST 0821234567 -50 reason (negative reduces wallet)');return true;}
    const d=getDriver(c);d.wallet=round2((d.wallet||0)+v);pushLedger({type:'ADJUST',driver:c,amount:v,note:args.slice(2).join(' ')});audit(phone,'ADJUST '+c+' '+v+' '+args.slice(2).join(' '));save();
    await reply('Wallet '+d.name+' '+WAL(d.wallet));await notifyPhone(c,'Wallet adjusted '+WAL(v)+'. Wallet '+WAL(d.wallet));return true;}
  if(cmd==='MSG'){const n=normPhone(args[0]);const txt=args.slice(1).join(' ');if(!/^27\d{9}$/.test(n)||!txt){await reply('Use: MSG 0821234567 your message');return true;}
    const jid=await resolveJid(n);if(!jid){await reply('Not on WhatsApp');return true;}await sendJid(jid,'Monthele Rides: '+txt);audit(phone,'MSG '+n);await reply('Sent');return true;}
  if(lower==='audit'){const a=DB.audit.slice(-12).reverse();await reply('AUDIT\n'+(a.map(x=>dayKey(x.ts)+' '+pad(sast(x.ts).h)+':'+pad(sast(x.ts).mi)+' '+x.what).join('\n')||'Empty'));return true;}
  if(lower==='restartbot'){await reply('Restarting WhatsApp connection');lastRestartAt=Date.now();scheduleStart(1500);return true;}
  if(cmd==='PRICE'&&args.length){
    const P=DB.prices,map={BASE:'base',KM:'km',MIN:'min',SHARED:'sharedMin',NIGHT:'night',COMMISSION:'commission',GROUP:'group',VIP:'vip',ZOOM:'zoom',CAP:'busyCap'};
    const k=map[(args[0]||'').toUpperCase()];const v=parseFloat(String(args[1]||'').replace(',','.'));
    if(!k||!isFinite(v)||v<=0){await reply('Use: PRICE BASE 20 | KM 6.25 | MIN 50 | SHARED 35 | NIGHT 1.2 | CAP 1.3 | COMMISSION 15 | GROUP 1.22 | VIP 1.55 | ZOOM 0.8');return true;}
    const nv=k==='commission'?(v>1?v/100:v):v;if(k==='commission'&&nv>0.4){await reply('Commission too high');return true;}
    const old=P[k];P[k]=nv;audit(phone,'PRICE '+k+' '+old+' -> '+nv);save();
    await reply('PRICE '+k+' '+old+' -> '+nv+'\nNew bookings use it. Old bookings keep old price.\n16km private now R'+calcFare(16,'SOLO',false,Date.UTC(2026,0,5,10)).fare);return true;}
  if(lower==='price list'||lower==='prices'){const P=DB.prices;await reply('PRICES\nBase R'+P.base+' per km R'+P.km+' min R'+P.min+'\nShared min R'+P.sharedMin+' (private/'+P.sharedDiv+')\nNight x'+P.night+' cap x'+P.busyCap+'\nGroup x'+P.group+' VIP x'+P.vip+' ZOOM x'+P.zoom+'\nCommission '+Math.round(P.commission*100)+'%\nChange: PRICE BASE 20');return true;}
  if(lower==='backup'||lower==='status'){
    let ok=false;if(lower==='backup'){flush();backupLocal();authDirty=true;ok=await cloudPush(true);await authPush();}
    const ago=t=>t?Math.round((Date.now()-t)/60000)+' min ago':'never';
    await reply('STATUS\nWhatsApp '+(isConnected?'connected':'OFFLINE')+'\nSupabase '+(CLOUD?(cloudState.ok?'OK':'ERROR '+cloudState.err):'NOT SET')+'\nDB sync '+ago(cloudState.last)+'\nSession sync '+ago(cloudState.authLast)+'\nUsers '+Object.keys(DB.users).length+' Drivers '+Object.keys(DB.drivers).length+' Trips '+Object.keys(DB.trips).length+(lower==='backup'?'\nBackup '+(ok?'DONE':'FAILED'):''));return true;}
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
    audit(phone,cmd+' '+c);save();await reply(cmd+' '+d.name);await notifyPhone(c,cmd==='APPROVE'?'You are approved. Type ONLINE, then send your live location. Type HELP DRIVER for all commands.':cmd==='SUSPEND'?'Your account is suspended. Call '+BOOKING_NUMBER:'Suspension lifted.');return true;}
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
    const list=[...set].slice(0,100);await reply('Sending to '+list.length+' people...');
    (async()=>{let n=0;for(const p of list){if(await notifyPhone(p,'Monthele Rides: '+msg))n++;await sleep(4000+Math.floor(Math.random()*3000));}await notifyOwner('Broadcast done: '+n+'/'+list.length+' sent');})().catch(e=>log('broadcast',e.message));return true;}
  if(cmd==='TRIP'){const t=DB.trips[args[0]];if(!t){await reply('Trip not found');return true;}
    const dv=t.driver&&DB.drivers[t.driver];await reply('TRIP #'+t.id+' '+t.status+'\n'+t.from+' to '+t.to+' '+R(t.price)+' '+t.km+'km '+t.type+'\nRider '+t.rider+(dv?'\nDriver '+dv.name+' '+t.driver+' '+dv.plate:'')+'\nCode '+t.code+' Pay '+(t.pay||'CASH')+(t.cancelBy?'\nCancelled by '+t.cancelBy+' '+(t.cancelReason||''):''));return true;}
  if(upper==='RIDERS'){const us=Object.values(DB.users);await reply('RIDERS '+us.length+'\nWith trips '+us.filter(u=>u.trips>0).length+' Blocked '+us.filter(u=>u.blocked).length);return true;}
  if(cmd==='BLOCKRIDER'||cmd==='UNBLOCKRIDER'){const n=normPhone(args[0]);if(!DB.users[n]){await reply('Rider not found');return true;}
    const u=getUser(n);u.blocked=cmd==='BLOCKRIDER';if(!u.blocked){u.noShows=0;u.rSum=0;u.rCount=0;}save();await reply(cmd+' '+n+' done');return true;}
  return false;
}

// ---------- WHATSAPP CONNECTION ----------
function killSock(){const s=sock;sock=null;isConnected=false;if(!s)return;try{s.ev.removeAllListeners();}catch(e){}try{s.end(undefined);}catch(e){}try{s.ws&&s.ws.close();}catch(e){}}
function clearPair(){if(pairTimer){clearInterval(pairTimer);pairTimer=null;}}
function scheduleStart(ms){if(restartTimer)clearTimeout(restartTimer);restartTimer=setTimeout(()=>{restartTimer=null;startBot().catch(e=>log('startBot',e.message));},ms);}
async function refreshCode(s,state,g){
  if(codeBusy||g!==gen||state.creds.registered)return;if(lastCode&&Date.now()-lastCodeAt<60000)return;
  codeBusy=true;try{lastCode=await s.requestPairingCode(PAIR_NUMBER);lastCodeAt=Date.now();}catch(e){log('pair code',e.message);}finally{codeBusy=false;}
}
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
    await loadBaileys();restoreCredsIfBroken();
    const {state,saveCreds}=await useMultiFileAuthState(AUTH);
    let version;try{version=(typeof fetchLatestWaWebVersion==='function'?await fetchLatestWaWebVersion():await fetchLatestBaileysVersion()).version;log('WA version',version&&version.join('.'));}catch(e){try{version=(await fetchLatestBaileysVersion()).version;}catch(e2){log('version fetch failed, using default');}}
    if(myGen!==gen)return;
    const s=makeWASocket({...(version?{version}:{}),logger:pino({level:'silent'}),printQRInTerminal:false,auth:state,browser:(Browsers&&Browsers.macOS?Browsers.macOS('Chrome'):['Monthele Rides','Chrome','1.0']),syncFullHistory:false,markOnlineOnConnect:false,keepAliveIntervalMs:25000,connectTimeoutMs:60000,defaultQueryTimeoutMs:60000,retryRequestDelayMs:500,generateHighQualityLinkPreview:false,getMessage:async()=>undefined});
    sock=s;registered=!!state.creds.registered;
    s.ev.on('creds.update',async()=>{try{await saveCreds();authDirty=true;backupCreds();}catch(e){log('creds',e.message);}});
    pairTimer=setInterval(()=>{if(!isConnected)refreshCode(s,state,myGen);},25000);
    s.ev.on('connection.update',async u=>{
      try{
        if(myGen!==gen)return;const {connection,lastDisconnect,qr}=u;if(connection)log('wa',connection);
        if(qr){lastQR=qr;await refreshCode(s,state,myGen);}
        if(connection==='open'){isConnected=true;registered=true;lastQR='';lastCode='';lastConnectedAt=Date.now();attempts=0;logouts=0;clearPair();flushOutbox().catch(()=>{});setTimeout(()=>resumeTrips().catch(()=>{}),3000);}
        if(connection==='close'){
          isConnected=false;clearPair();const code=lastDisconnect&&lastDisconnect.error&&lastDisconnect.error.output&&lastDisconnect.error.output.statusCode;
          log('closed code',code);
          if(code===DisconnectReason.badSession||code===500){restoreCredsIfBroken();}
          if(code===DisconnectReason.loggedOut){logouts++;log('loggedOut #'+logouts);if(logouts>=3){try{fs.renameSync(AUTH,AUTH+'_old_'+Date.now());}catch(e){}registered=false;log('auth moved aside - re-pair at /qr');logouts=0;}scheduleStart(15000);}
          else{attempts++;let delay=Math.min(60000,2000*Math.pow(2,Math.min(attempts,5)))+Math.floor(Math.random()*1000);if(code===DisconnectReason.connectionReplaced)delay=Math.max(delay,30000);scheduleStart(delay);}
        }
      }catch(e){log('conn.update',e.message);}
    });
    s.ev.on('messages.upsert',({messages,type})=>{try{if(myGen!==gen||type!=='notify')return;for(const m of messages)enqueue(m);}catch(e){log('upsert',e.message);}});
  }catch(e){log('startBot error',e&&e.message);scheduleStart(5000);}
  finally{starting=false;}
}

// ---------- WEB SERVER / KEEP ALIVE ----------
const app=express();app.use(express.json());
app.get('/',(r,s)=>s.send('Monthele Rides LIVE places:'+PLACES.length));
app.get('/ping',(r,s)=>s.send('OK'));
app.get('/health',(r,s)=>s.json({ok:true,connected:isConnected,places:PLACES.length,uptime:process.uptime(),cloud:CLOUD?(cloudState.ok?'ok':'error'):'off'}));
app.get('/qr',async(r,s)=>{
  try{
    if(isConnected)return s.send('<h1>ALREADY LINKED</h1>');
    if(!lastQR&&!lastCode)return s.send('<h2>Generating...</h2><script>setTimeout(()=>location.reload(),4000)</script>');
    let h='';if(lastQR)try{h='<img src="'+await QRCode.toDataURL(lastQR)+'" style="width:300px"/>';}catch(e){}
    s.send(h+'<h1>'+(lastCode||'')+'</h1><script>setTimeout(()=>location.reload(),20000)</script>');
  }catch(e){s.status(500).send('error');}
});
app.use((err,r,s,n)=>{log('express',err&&err.message);try{s.status(500).send('error');}catch(e){}});
app.listen(PORT,()=>log('Monthele '+PORT));

setInterval(async()=>{try{if(process.env.RENDER_EXTERNAL_URL&&typeof fetch==='function'){await fetch(process.env.RENDER_EXTERNAL_URL+'/ping',{signal:AbortSignal.timeout(15000)});}}catch(e){}},240000);
setInterval(()=>{try{
  if(registered&&!isConnected&&!starting&&Date.now()-lastConnectedAt>120000&&Date.now()-lastRestartAt>120000){lastRestartAt=Date.now();log('watchdog: restarting WhatsApp');scheduleStart(500);}
}catch(e){log('watchdog',e.message);}},60000);
setInterval(()=>{try{
  log('heartbeat connected='+isConnected+' places='+PLACES.length+' uptime='+Math.round(process.uptime())+'s mem='+Math.round(process.memoryUsage().rss/1048576)+'MB');
  flush();backupLocal();authDirty=true;cloudPush(true);authPush();
}catch(e){}},600000);
setInterval(async()=>{
  try{
    const now=Date.now();
    for(const t of Object.values(DB.trips)){
      const lim=(t.status==='WAITING'?REQ_EXPIRE_MS-0:t.status==='NO_DRIVER'?NODRV_EXPIRE_MS:0);
      const base=t.status==='WAITING'?(t.waitStart||t.created):t.noDriverAt;
      if(lim&&base&&now-base>lim){const prev=t.current;clearT(t.id);t.status='CANCELLED';t.cancelledBy='system-expired';t.current='';save();
        try{await sendJid(t.riderJid,'Your ride request #'+t.id+' expired because no driver accepted in time. Type Hi to request again.');}catch(e){}
        if(prev){try{await notifyPhone(prev,'Trip #'+t.id+' expired.');}catch(e){}}
        try{await notifyOwner('Trip #'+t.id+' expired with no driver '+t.from+' to '+t.to);}catch(e){}continue;}
    }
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
setInterval(()=>{try{if(cloudDirty){cloudDirty=false;cloudPush(false);}authPush();}catch(e){}},20000);
let closing=false;
async function shutdown(){if(closing)return;closing=true;try{flush();}catch(e){}try{authDirty=true;await Promise.race([Promise.all([cloudPush(true),authPush()]),sleep(8000)]);}catch(e){}process.exit(0);}
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
(async()=>{try{await cloudRestore();}catch(e){log('restore',e.message);}startBot().catch(e=>log('start',e.message));
  setTimeout(()=>{if(!fs.existsSync(OSM_FILE)){growPlaces(['ZA-LP','ZA-GT']).then(r=>{log('auto grow',JSON.stringify(r));if(r&&r.added)notifyOwner('Places grown: +'+r.added+', total '+r.total).catch(()=>{});}).catch(e=>log('auto grow fail',e.message));}},90000);
})();
