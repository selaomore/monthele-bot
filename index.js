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
  DB.prices={base:20,km:6.25,min:50,sharedDiv:3,sharedMin:35,night:1.2,busyCap:1.3,commission:0.15,group:1.22,vip:1.55,zoom:0.8,haulBase:380,helper:80,parcelDoc:50,parcelSmall:70,parcelBig:100,hireHour:250,rescueJump:150,rescueFuel:100,rescueTyre:150,agentFee:5,studentPct:10,driveCar:150,offpeakPct:0,signupBonus:0,birthdayPts:50,cancelFee:0,stampEvery:10,stampCredit:30,discountSubsidy:100,dailyFee:50,stopFee:10,noshowMin:5,...(DB.prices||{})};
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
hi:()=>'Hi, welcome to Monthele Rides\n'+SLOGAN+'\nWhere are you? Type a place or area (e.g. Jane Furse, Marishane, Mamone, Tisane).\nType HELP for commands.\nMore: HAUL (bakkie), PARCEL, LONG, HIRE, RESCUE, QUOTE\nPrice check: PRICE Marishane to Polokwane',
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
hi:()=>'Dumela, o amogetšwe go Monthele Rides\n'+SLOGAN+'\nO mo kae? Ngwala lefelo goba motse (mohlala: Jane Furse, Marishane, Mamone, Tisane).\nNgwala HELP go bona ditaelo.\nTše dingwe: HAUL (bakkie), PARCEL, LONG (leeto le le telele)',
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
    if(t.svc&&t.svc!=='PARCEL'&&!(d.services||[]).includes(t.svc))continue;
    if(getUser(t.rider).womenOnly&&d.gender!=='F')continue;
    if((getUser(t.rider).needs||[]).includes('wheelchair access')&&!(d.badges||[]).includes('WHEELCHAIR'))continue;
    if((getUser(t.rider).blockedDrivers||[]).includes(p)||(d.blockedRiders||[]).includes(t.rider))continue;
    {const pv=getUser(t.rider).prefVillage;if(pv&&!String(d.area||'').toLowerCase().includes(pv))continue;}
    if(d.dest&&Date.now()-(d.destAt||0)<3*3600000&&!String(t.to||'').toLowerCase().includes(d.dest.toLowerCase()))continue;
    let dist=Infinity;if(d.loc&&Date.now()-d.loc.ts<20*60000&&t.pickupGPS)dist=haversine(d.loc,t.pickupGPS);
    out.push({p,d,dist});
  }
  const tb=featOn('TIERS');out.forEach(o=>{const pl=String(getUser(t.rider).prefLang||'');o.score=isFinite(o.dist)?o.dist-(tb?({GOLD:1,SILVER:0.5,BRONZE:0})[tierOf(o.d)]:0)-(pl&&String(o.d.langs||'').toLowerCase().includes(pl)?1:0):Infinity;});
  out.sort((a,b)=>a.score===b.score?(a.d.trips||0)-(b.d.trips||0):a.score-b.score);
  {const pd=getUser(t.rider).prefDriver;if(pd){const i=out.findIndex(x=>x.p===pd);if(i>0)out.unshift(out.splice(i,1)[0]);}}
  return out;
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
  const {p,d,dist}=c[0];t.offered.push(p);t.current=p;t.offerAt=Date.now();d.offers=(d.offers||0)+1;save();
  const away=isFinite(dist)?'\nPickup '+(Math.round(dist*13)/10)+'km from you':'';
  const extra=(t.stops&&t.stops.length?'\nStops: '+t.stops.join(', '):'')+(t.pax?'\nPassengers: '+t.pax:'')+(t.note?'\n'+(t.svc?'Job: ':'Parcel: ')+t.note:'')+(getUser(t.rider).verified?'\nRider ID verified':'')+(getUser(t.rider).quiet?'\nQuiet ride please (no chatting, low music)':'')+((getUser(t.rider).needs||[]).length?'\nRider needs: '+getUser(t.rider).needs.join(', '):'');
  await sendJid(d.jid||p+'@s.whatsapp.net','TRIP #'+id+' '+t.from+' to '+t.to+'\n'+((t.svc==='LONG'||(t.svc&&!t.price))?'Fare: agree with customer':R(t.price))+(t.svc?' '+(t.svc==='LONG'?'LONG DISTANCE':t.svc):' '+t.km+'km '+t.type)+(t.shared?' SPLIT':'')+'\nPay: '+(t.pay||'CASH')+extra+away+'\n'+(t.pickupLink||'')+'\nACCEPT '+id+' or DECLINE '+id+(t.svc==='HAUL'?' or COUNTER '+id+' amount':'')+' (60s)\nOr reply 1 = ACCEPT, 2 = DECLINE');
  timers[id]=setTimeout(()=>offerTimeout(id,p).catch(e=>log('offerTimeout',e.message)),OFFER_MS);
}
async function offerTimeout(id,p){const t=DB.trips[id];if(!t||t.status!=='WAITING'||t.current!==p)return;await notifyPhone(p,'Trip #'+id+' expired.');await dispatch(id);}
function etaMin(d,t){if(d.loc&&Date.now()-d.loc.ts<20*60000&&t.pickupGPS)return Math.max(2,Math.round(haversine(d.loc,t.pickupGPS)*1.3/35*60));return 0;}
async function acceptTrip(phone,d,id,reply){
  const t=DB.trips[id];
  if(!t||t.status!=='WAITING'||t.current!==phone){await reply('Not waiting');return;}
  d.accepts=(d.accepts||0)+1;
  clearT(id);t.status='ACCEPTED';t.driver=phone;t.acceptedAt=Date.now();d.status='BUSY';d.lastTrip=id;
  const eta=etaMin(d,t);t.eta=eta;save();
  await reply('ACCEPTED #'+id+' '+t.from+'\n'+(t.pickupLink||'')+'\nAsk rider for the 4-digit code. ARRIVED when there, then START code. ETA minutes: ETA 5\nReply 1 when you have arrived.');
  if(t.forPhone)notifyPhone(t.forPhone,'Monthele Rides: a ride was booked for you.\n'+t.from+' to '+t.to+'\nDriver '+d.name+' '+d.car+' '+d.plate+'\nGive the driver this 4-digit code to start: '+t.code+'\nSOS for emergency.').catch(()=>{});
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
    if(topic==='LIVE')return 'OWNER 1 - LIVE\n1 Today summary\n2 Active trips\n3 Online drivers\n4 Top riders\n5 Places count\n6 Open carpool seat posts\n7 Quote requests (funeral, clinic, etc)\n8 Demand report (busy times, places, price checks)\n9 Top drivers this month\n0 Back\n\nExtra: TRIP id, WHO number, CANCELTRIP id reason';
    if(topic==='DRIVERS')return 'OWNER 2 - DRIVERS\n1 All drivers\n2 Waiting for approval\n3 Blocked or suspended\n4 Approve, block, extra jobs, docs\n5 Riders waiting for ID check\n6 Staff shuttles and return loads\n7 Shuttle commands\n8 Driver profile, badges, reassign\n0 Back\n\nExtra: APPROVE n, SUSPEND n, UNSUSPEND n, BLOCK n, UNBLOCK n';
    if(topic==='MONEY')return 'OWNER 3 - MONEY\n1 Who owes (debts)\n2 Week report\n3 Confirm a payment\n4 Record a payout\n5 Credit or adjust wallet\n0 Back';
    if(topic==='PRICING')return 'OWNER 4 - PRICING\n1 Show prices\n2 Promo codes\n3 Change a price or driver plans\n4 Hotspot bonuses now active\n5 Promos and growth switches help\n0 Back';
    if(topic==='SAFETY')return 'OWNER 5 - SAFETY\n1 Complaints and reports\n2 Broadcast to everyone\n3 Message one number\n4 Block or unblock a rider\n5 Shop agents and what they earned\n6 Where new riders came from (ad tracking)\n7 Driver leaderboard this week\n8 Agent, quote and switch commands\n0 Back';
    if(topic==='SYSTEM')return 'OWNER 6 - SYSTEM\n1 Status check\n2 Backup now\n3 Audit log\n4 Add real places (OpenStreetMap)\n5 Restart WhatsApp link\n6 QR links for posters\n7 Export trips file (Excel)\n8 Features on/off\n9 Pause bookings help\n0 Back';
    return 'OWNER MENU - '+SLOGAN+'\n1 Live and trips\n2 Drivers\n3 Money\n4 Pricing\n5 Safety and messages\n6 System and backup\n\nReply with a number. 0 = this menu.';
  }
  if(isDrv){
    if(topic==='RIDE'||topic==='BOOK')return 'BOOK A RIDE\nHi - book\nPRICE - estimate\nCANCEL or 9';
    if(topic==='MONEY')return 'MONEY\nEARNINGS - today and week\nWALLET - balance\nDEBT - what you owe\nPAID amount - after paying commission\nPAYOUT - request payout';
    if(topic==='TRIP')return 'DURING A TRIP\nACCEPT id / DECLINE id\nARRIVED\nSTART code\nDONE\nNOSHOW\nCANCEL reason\nSOS';
    return 'DRIVER MENU - '+SLOGAN+'\nONLINE - start work\nOFFLINE - stop work\nEARNINGS / WALLET\nSERVICES HAUL PARCEL LONG HIRE RESCUE DRIVECAR - choose extra jobs\nPLAN - commission or daily fee\nPOST from, to, time, seats, price - sell seats\nMYPOSTS / BOARD id code / POSTDONE id / CLOSEPOST id\nCOUNTER id amount - haul price counter\nMYQR - your car QR link\nBUSY - where requests are now\nLEADERS - weekly top drivers\nTIER - your tier and streak\nRETURNLOAD from, to, time, price - sell empty space\nGOAL 800 - daily earnings goal\nCHAT message - message your rider\nSCORE - rating and acceptance\nNOMORE - never get last rider again\nEXPIRY LICENCE 2027-03-01 - document reminders\nSPEAKS Sepedi English / YEARS 5\nAPPEAL message - if suspended\nQUEST - bonus for trips today\nPROOF id - send a photo with this caption for delivery proof\nLOADDONE id / CLOSELOAD id\nGENDER F - women-only rides (owner confirms)\nDEST village - only trips going there\nFOUND id - lost item found\n\nHELP TRIP - trip steps\nHELP MONEY - payments\nHELP RIDE - book as rider\nSupport '+BOOKING_NUMBER;
  }
  if(topic==='TRIP')return 'DURING A TRIP\nCANCEL or 9\nSHARE 07xxxxxxxx\nWHEREIS - driver location\nSOS - emergency\nRECEIPT / HISTORY';
  if(topic==='MORE'||topic==='ACCOUNT')return 'MORE\nHAUL - bakkie/truck\nPARCEL - send a parcel\nLONG - long distance\nSEATS - cheap shared seats, SEAT id to book\nFOR 0821234567 - book for someone else\nTIP 20 - tip your driver\nHIRE - car and driver by the hour\nRESCUE - jumpstart, fuel, tyre help\nQUOTE - funeral, clinic, team, wedding, delivery\nPRICE Marishane to Polokwane - price check\nVILLAGE Marishane - drivers from your village\nFAVDRIVER - your preferred driver first\nQUIET ON - quiet ride\nALERTS - rank closed, strikes, roads\nREMIND 07:00 - daily usual-ride reminder\nCHECKIN / SPIN - daily points\nSTUDENT - student discount\nCATALOGUE - all services and prices\nDRIVECAR - a driver takes you home in your car\nNEEDS CHILDSEAT / ASSIST / PET\nCHAT message - message your driver\nTAG CLEAN / SAFE / FRIENDLY / MUSIC\nBLOCKDRIVER - never match last driver\nBIRTHDAY 15 03 - birthday gift\nEMERGENCY, ACCIDENT, FAQ\nTICKET number - check your complaint\nDRIVERLANG Sepedi - drivers who speak your language first\nSTAMPS - stamp card\nSUPPORT your message - a person replies\nCHANGE place - change destination mid-ride\nRETURNS - cheap bakkie return loads\nWOMEN ON - women drivers only\nLOST - lost an item\nVoice note - we reply and help you book\nCAR 0821234567 - check a driver\nVERIFY - verify your ID\nZOOM - cheaper\nVIP - premium\nSPLIT - shared seat\nREPEAT / FAV\nSCHEDULE 07:30 DAILY\nPOINTS / REFERRAL / PROMO code\nCONTACT 07xxxxxxxx\nSEPEDI / ENGLISH\nDRIVER - join as driver';
  return 'MONTHELE RIDES - '+SLOGAN+'\nHi - book a ride\nHAUL / PARCEL / LONG - other jobs\nPRICE - check price\nTRIPS - my trips\nCANCEL or 9\n\nHELP TRIP - during a trip\nHELP MORE - extras\nSupport '+BOOKING_NUMBER;
}
function parseAmt(s){const v=parseFloat(String(s||'').replace(',','.').replace(/[^\d.]/g,''));return(isFinite(v)&&v>0&&v<100000)?round2(v):0;}
function resolveDriver(arg){const c=normPhone(arg);return DB.drivers[c]&&DB.drivers[c].name?c:'';}

// ---------- MESSAGE HANDLER ----------


const DOC_BUCKET='driver-docs';let bucketOk=false;
async function docBucket(){if(bucketOk||!CLOUD)return;
  const r=await fetch(SB_URL+'/storage/v1/bucket',{method:'POST',headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,'Content-Type':'application/json'},body:JSON.stringify({id:DOC_BUCKET,name:DOC_BUCKET,public:false}),signal:AbortSignal.timeout(15000)});
  if(r.ok||r.status===409){bucketOk=true;return;}
  const t=await r.text().catch(()=>'');if(/exist/i.test(t)){bucketOk=true;return;}throw new Error('bucket HTTP '+r.status+' '+t.slice(0,120));}
async function docUpload(phone,key,buf){if(!CLOUD)return '';
  await docBucket();const p=phone+'/'+key+'-'+Date.now()+'.jpg';
  const r=await fetch(SB_URL+'/storage/v1/object/'+DOC_BUCKET+'/'+p,{method:'POST',headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,'Content-Type':'image/jpeg','x-upsert':'true'},body:buf,signal:AbortSignal.timeout(30000)});
  if(!r.ok){const t=await r.text().catch(()=>'');throw new Error('upload HTTP '+r.status+' '+t.slice(0,120));}
  return p;}
async function docLink(path){if(!CLOUD||!path)return '';
  const r=await fetch(SB_URL+'/storage/v1/object/sign/'+DOC_BUCKET+'/'+path,{method:'POST',headers:{apikey:SB_KEY,Authorization:'Bearer '+SB_KEY,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:3600}),signal:AbortSignal.timeout(15000)});
  if(!r.ok)return '';const j=await r.json().catch(()=>null);return j&&j.signedURL?SB_URL+'/storage/v1'+j.signedURL:'';}

// ---------- UPGRADE: plans, counters, carpool seats, rider verify ----------
function planCharge(d,t){
  if(d.plan==='DAILY'){const k=dayKey();if(d.feeDay===k)return 0;d.feeDay=k;return round2(DB.prices.dailyFee||50);}
  return round2(t.price*DB.prices.commission);
}
const FEATS=['RIDE','HAUL','PARCEL','LONG','HIRE','RESCUE','DRIVECAR','RETURNS','SHUTTLE','QUOTE','SEATS','VERIFY','OFFER','WOMEN','REMIND','LEADERS','RIDECHECK','CHAT','BIRTHDAY','STAMPS','QUEST','SELFIE','STREAK','CHECKIN','SPIN','STUDENT','TIERS','ABANDON'];
const DEFOFF=['STAMPS','BIRTHDAY','QUEST','SELFIE','STREAK','CHECKIN','SPIN','STUDENT','TIERS','ABANDON'];
function featOn(k){DB.on=DB.on||{};DB.off=DB.off||{};return DEFOFF.includes(k)?!!DB.on[k]:!DB.off[k];}
function closedMsg(kind,isOwner){
  if(isOwner)return '';
  if(DB.maint)return 'Bookings are paused for a short while. Please try again soon. Support '+BOOKING_NUMBER;
  if(!featOn(kind))return kind+' is not available right now. Support '+BOOKING_NUMBER;
  return '';
}
function csvCell(v){v=String(v===undefined||v===null?'':v).replace(/"/g,'""');return /[",\n]/.test(v)?'"'+v+'"':v;}
const QTYPES=['Funeral package (chairs, tent, people, return)','Clinic trip (pickup, wait, bring back)','Grant day trip (shared, driver waits)','Church or regular Sunday pickups','Team or group (15-seater)','Wedding convoy or matric dance car','Livestock haul (goat, sheep, cow)','Delivery (water, firewood, building material)','Minibus or bus hire (15, 22 or 60 seats)','Tow truck','Tour or game-drive vehicle','Farm bakkie with driver','Car wash pickup and return','Freight, truck load or something else'];
async function quoteFlow(ctx,c){
  const {phone,reply,text}=ctx;const t0=text.trim();c.ts=Date.now();
  if(c.step==='q_type'){const n=parseInt(t0);if(!(n>=1&&n<=qtypes().length)){await reply('Reply a number from 1 to '+qtypes().length);return;}c.qtype=qtypes()[n-1];c.step='q_when';await reply('When do you need it? Date and time.\nExample: Saturday 6am');return;}
  if(c.step==='q_when'){if(t0.length<2){await reply('Type the date and time');return;}c.when=t0.slice(0,80);c.step='q_details';await reply('Tell us the details: pickup village, where to, how many people or what to carry.\nAdd the best phone number to reach you.');return;}
  if(c.step==='q_details'){if(t0.length<8){await reply('Please give a little more detail');return;}
    DB.quotes=DB.quotes||{};DB.nextQuoteId=DB.nextQuoteId||1;const id=String(DB.nextQuoteId++);
    const q={id,rider:phone,jid:ctx.from,photos:c.photos||0,type:c.qtype,when:c.when,details:t0.slice(0,400),status:'OPEN',created:Date.now()};DB.quotes[id]=q;delete clients[phone];save();
    await reply('QUOTE REQUEST #'+id+' received.\n'+q.type+'\n'+q.when+'\nWe will WhatsApp you a price shortly.');
    await notifyOwner('NEW QUOTE REQUEST #'+id+(q.photos?' ('+q.photos+' photo(s) sent above)':'')+'\n'+q.type+'\nFrom '+(ctx.user.name||'')+' '+phone+'\nWhen: '+q.when+'\n'+q.details+'\n\nQUOTEREPLY '+id+' your price and message');return;}
}
function activeAlerts(){DB.alerts=(DB.alerts||[]).filter(a=>a.until>Date.now());return DB.alerts;}
function hsText(){const h=DB.hotspots||{};const l=Object.entries(h).filter(([k,x])=>x.until>Date.now());return l.length?'\nBONUS: '+l.map(([k,x])=>'R'+x.bonus+' extra per trip from '+k).join(', '):'';}
function badge(d){let x=((d.trips||0)>=50&&(d.rCount||0)>=10&&d.rSum/d.rCount>=4.8)?'\nTOP DRIVER':'';if((d.badges||[]).length)x+='\nBadges: '+d.badges.join(', ');if(d.years)x+='\nDriving '+d.years+' years';if(d.langs)x+='\nSpeaks: '+d.langs;const tg=Object.entries(d.tags||{}).sort((a,b)=>b[1]-a[1]).slice(0,2);if(tg.length)x+='\nRiders say: '+tg.map(([k,v])=>k.toLowerCase()+' ('+v+')').join(', ');return x;}
async function hotspotBonus(t,d,phone){
  if(t.svc)return;const now=Date.now();const st=sast(t.created||now),hh=st.h,dow=st.dow;let tot=0;const names=[];
  for(const [k,x] of Object.entries(DB.hotspots||{})){if(x.until<now)continue;
    const hit=k==='night'?(hh>=22||hh<5):k==='weekend'?(dow===0||dow===6):k==='peak'?((hh>=6&&hh<9)||(hh>=16&&hh<19)):k==='rain'?true:k==='long'?((t.km||0)>=15):String(t.from||'').toLowerCase().includes(k);
    if(hit){tot+=x.bonus;names.push(k);}}
  if(tot>0){d.wallet=round2((d.wallet||0)+tot);DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal-tot);pushLedger({type:'BONUS',driver:phone,trip:t.id,amount:tot,fare:0});
    notifyPhone(phone,'Bonus R'+tot+' added to your wallet ('+names.join(', ')+').').catch(()=>{});}
}
function tierOf(d){const n=d.trips||0,r=d.rCount?d.rSum/d.rCount:5;return n>=200&&r>=4.5?'GOLD':n>=50&&r>=4.0?'SILVER':'BRONZE';}
function leadersText(who){const wk=weekKey();const start=Date.parse(wk+'T00:00:00+02:00');const m={};
  Object.values(DB.trips).filter(t=>t.status==='COMPLETED'&&(t.doneAt||0)>=start&&t.driver).forEach(t=>{const e=m[t.driver]=m[t.driver]||{n:0,f:0};e.n++;e.f+=t.price||0;});
  const l=Object.entries(m).sort((a,b)=>b[1].n-a[1].n||b[1].f-a[1].f);
  if(!l.length)return 'No completed trips this week yet.';
  const me=l.findIndex(x=>x[0]===who);
  return 'LEADERBOARD THIS WEEK\n'+l.slice(0,5).map(([p,e],i)=>(i+1)+'. '+(DB.drivers[p]?DB.drivers[p].name:p)+' '+e.n+' trips').join('\n')+(me>=0?'\n\nYou are number '+(me+1)+' with '+l[me][1].n+' trips':'');}
async function streakCheck(d,phone){
  d.onlineSince=Date.now();d.restNudged=false;setTimeout(()=>waitlistPing().catch(()=>{}),90000);
  if(!featOn('STREAK'))return;const dk=dayKey();if(d.lastOnDay===dk)return;
  d.streak=d.lastOnDay===dayKey(Date.now()-86400000)?(d.streak||0)+1:1;d.lastOnDay=dk;
  const S=DB.streak||{days:5,bonus:50};
  if(S.days>0&&d.streak%S.days===0&&S.bonus>0){d.wallet=round2((d.wallet||0)+S.bonus);DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal-S.bonus);pushLedger({type:'BONUS',driver:phone,trip:'STREAK',amount:S.bonus,fare:0});
    notifyPhone(phone,'Streak bonus! '+d.streak+' days online in a row. R'+S.bonus+' added to your wallet.').catch(()=>{});}
  else if(S.days>0)notifyPhone(phone,'Streak: '+d.streak+' day(s) online in a row. Reach '+S.days+' for a bonus of R'+S.bonus+'.').catch(()=>{});
}
async function nudges(){
  await rideChecks();await extraNudges();await expiryNudges();
  const now=Date.now();const x=sast(now);const dk=dayKey(now);const mins=x.h*60+x.mi;
  if(featOn('REMIND')){let n=0;
    for(const [p,u] of Object.entries(DB.users)){if(!u.remindAt||u.lastRemind===dk||!u.jid||u.blocked)continue;
      const mm=/^(\d{2}):(\d{2})$/.exec(u.remindAt);if(!mm)continue;const tgt=Number(mm[1])*60+Number(mm[2]);
      if(mins>=tgt&&mins<tgt+20){if(riderOpenTrips(p).length||clients[p])continue;u.lastRemind=dk;n++;
        await sendJid(u.jid,'Your usual '+u.remindAt+' ride? Reply Hi to book'+(Object.keys(u.favs||{}).length?' or FAV '+Object.keys(u.favs)[0]:'')+'. REMIND OFF to stop.');if(n>=30)break;}}
    if(n)save();}
  if(featOn('ABANDON')){
    for(const [p,c] of Object.entries(clients)){if(c.nudged||c.step!=='confirm'||now-(c.ts||0)<8*60000||now-(c.ts||0)>60*60000)continue;
      const u=DB.users[p];if(!u||!u.jid)continue;c.nudged=true;await sendJid(u.jid,'You started booking a ride. Reply YES to finish, or CANCEL.');}}
}
async function shuttleDaily(){
  if(!featOn('SHUTTLE'))return;const now=Date.now(),x=sast(now),dk=dayKey(now);if(DB.shuttleDay===dk||x.h<3)return;DB.shuttleDay=dk;
  if(x.dow===0||x.dow===6){save();return;}
  for(const sh of Object.values(DB.shuttles||{})){if(!sh.active||!DB.drivers[sh.driver])continue;
    const id=String((posts(),DB.nextPostId++));DB.posts[id]={id,driver:sh.driver,from:sh.from,to:sh.to,when:sh.time+' today ('+sh.name+')',seats:sh.seats,left:sh.seats,price:sh.price,riders:[],status:'OPEN',created:now,shuttle:sh.name};
    await notifyPhone(sh.driver,'SHUTTLE '+sh.name+' is posted for today ('+sh.time+'), '+sh.seats+' seats at R'+sh.price+'. Riders book with SEAT '+id+'. Check them in with BOARD '+id+' code. Finish: POSTDONE '+id).catch(()=>{});}
  save();
}
setInterval(()=>{shuttleDaily().catch(e=>log('shuttle',e&&e.message));},60000);
setInterval(()=>{nudges().catch(e=>log('nudges',e&&e.message));},60000);
async function questCheck(d,phone){
  if(!featOn('QUEST'))return;const dk=dayKey();if(d.questDay!==dk){d.questDay=dk;d.questN=0;}d.questN++;
  const Q=DB.quest||{trips:10,bonus:100};
  if(d.questN===Q.trips){d.wallet=round2((d.wallet||0)+Q.bonus);DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal-Q.bonus);pushLedger({type:'BONUS',driver:phone,trip:'QUEST',amount:Q.bonus,fare:0});
    notifyPhone(phone,'Quest complete! '+Q.trips+' trips today. R'+Q.bonus+' added to your wallet.').catch(()=>{});}
  else if(d.questN<Q.trips)notifyPhone(phone,'Quest: '+d.questN+' of '+Q.trips+' trips today for a R'+Q.bonus+' bonus.').catch(()=>{});
}
async function rideChecks(){
  if(!featOn('RIDECHECK'))return;const now=Date.now();
  for(const t of Object.values(DB.trips)){
    if(t.status!=='ON_TRIP'||!t.startedAt||t.svc)continue;
    const exp=Math.max(15,(t.km||0)/35*60);
    if(!t.rc&&now-t.startedAt>(exp*2+10)*60000){t.rc=now;save();
      await sendJid(t.riderJid,'RideCheck: your trip is taking longer than expected. Are you OK? Reply 1 or OK. If you need help, send SOS.').catch(()=>{});
      await notifyOwner('RIDECHECK trip #'+t.id+' is long ('+Math.round((now-t.startedAt)/60000)+' min, expected about '+Math.round(exp)+').\nRider '+t.rider+' driver '+t.driver+'\n'+t.from+' to '+t.to);}
    else if(t.rc&&!t.rcOk&&!t.rc2&&now-t.rc>5*60000){t.rc2=true;save();
      await notifyOwner('NO REPLY to RideCheck, trip #'+t.id+'. Please call the rider '+t.rider+' and the driver '+t.driver+' now.');}
  }
}
async function waitlistPing(){
  const now=Date.now();let n=0;
  for(const t of Object.values(DB.trips)){if(t.status!=='NO_DRIVER'||t.pinged||!t.noDriverAt||now-t.noDriverAt>30*60000)continue;t.pinged=true;n++;
    await sendJid(t.riderJid,'A driver just came online. Reply RETRY to look again.').catch(()=>{});if(n>=5)break;}
  if(n)save();
}
async function extraNudges(){
  const now=Date.now();const x=sast(now);
  for(const [p,d] of Object.entries(DB.drivers)){if(d&&['ONLINE','BUSY'].includes(d.status)&&d.onlineSince&&!d.restNudged&&now-d.onlineSince>6*3600000){d.restNudged=true;notifyPhone(p,'You have been online for 6 hours. Please take a 15 minute break. Tired drivers are not safe. OFFLINE when you need to rest.').catch(()=>{});}}
  if(featOn('BIRTHDAY')&&x.h>=8){const md=pad(x.mo+1)+'-'+pad(x.d);let n=0;
    for(const [p,u] of Object.entries(DB.users)){if(u.bday!==md||u.bdayYear===x.y||!u.jid)continue;u.bdayYear=x.y;u.points=(u.points||0)+DB.prices.birthdayPts;n++;
      await sendJid(u.jid,'Happy birthday from Monthele Rides! We added '+DB.prices.birthdayPts+' points to your account. Type POINTS to use them.').catch(()=>{});if(n>=20)break;}
    if(n)save();}
}
const EMERGENCY_TXT='EMERGENCY NUMBERS (South Africa)\nPolice: 10111\nAmbulance: 10177\nAny cellphone: 112\nGBV help line (free, 24h): 0800 428 428\nIn the ride: send SOS and we alert the owner and your safety contact.';
function owesMsg(u){return 'You owe R'+u.owes+' for a late cancel or no-show. Pay it by Payshap to '+PAY_TO+' and send us the proof with SUPPORT. Then you can book again.';}
function applyFee(t,ru,d,dp){const fee=DB.prices.cancelFee||0;if(!(fee>0)||t.feeApplied)return;t.feeApplied=true;ru.owes=round2((ru.owes||0)+fee);
  d.wallet=round2((d.wallet||0)+fee);pushLedger({type:'FEE',driver:dp,trip:t.id,amount:fee,fare:0});
  notifyPhone(dp,'Late cancel / no-show fee: R'+fee+' added to your wallet for trip #'+t.id+'.').catch(()=>{});
  sendJid(t.riderJid,'A fee of R'+fee+' applies because the driver was already at your pickup. '+owesMsg(ru)).catch(()=>{});
  notifyOwner('FEE R'+fee+' on rider '+t.rider+' (trip #'+t.id+'). After they pay: CLEARFEE '+t.rider).catch(()=>{});}
function parseDate(x){let m=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(x);if(m)return m[1]+'-'+pad(+m[2])+'-'+pad(+m[3]);m=/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(x);if(m)return m[3]+'-'+pad(+m[2])+'-'+pad(+m[1]);return '';}
const EXP_KINDS=['LICENCE','PRDP','INSURANCE','ROADWORTHY','OPLICENCE'];
function daysLeft(dt){return Math.ceil((Date.parse(dt+'T00:00:00+02:00')-Date.now())/86400000);}
async function expiryNudges(){
  const now=Date.now(),x=sast(now),dk=dayKey(now);if(x.h<7)return;
  for(const [p,d] of Object.entries(DB.drivers)){if(!d||!d.exp||d.expDay===dk)continue;d.expDay=dk;d.expSent=d.expSent||{};
    for(const [k,dt] of Object.entries(d.exp)){const dl=daysLeft(dt);const th=[30,14,7,3,1,0].find(v=>dl<=v&&dl>=(v===0?0:v-1));
      if(dl<0&&!d.expSent[k+'X']){d.expSent[k+'X']=1;await notifyOwner('EXPIRED: '+d.name+' '+p+' '+k+' expired on '+dt+'. Consider SUSPEND '+p);await notifyPhone(p,'Your '+k+' expired on '+dt+'. Renew it and send EXPIRY '+k+' new-date. Until then you may not work.').catch(()=>{});}
      else if(th!==undefined&&dl>=0&&!d.expSent[k+th]){d.expSent[k+th]=1;await notifyPhone(p,'Reminder: your '+k+' expires on '+dt+' ('+dl+' day(s)). Renew it in time.').catch(()=>{});if(dl<=7)await notifyOwner('EXPIRING SOON: '+d.name+' '+p+' '+k+' on '+dt+' ('+dl+' days)');}}}
  save();
}
const RESERVED=['HI','HELLO','HELP','MENU','CANCEL','SOS','PRICE','CHECK','HAUL','PARCEL','LONG','HIRE','RESCUE','DRIVECAR','QUOTE','QUOTES','SEATS','SEAT','CAR','FOR','TIP','TAG','CHAT','FAQ','STATUS','ONLINE','OFFLINE','DONE','START','ACCEPT','DECLINE','POST','PLAN','YES','NO','OK','DRIVER','SUPPORT','TRIPS','FAV','SHARE','RETRY','RATE','POINTS','REFERRAL','PROMO','ZOOM','VIP','SPLIT','WOMEN','QUIET','NEEDS','CHANGE','LOST','REPORT','EMERGENCY','ACCIDENT','CATALOGUE','CATALOG','SHOP','STUDENT','VERIFY','REMIND','CHECKIN','SPIN','ALERTS','ALERT','RETURNS','STAMPS','BIRTHDAY','TICKET','TICKETS','SPEAKS','YEARS','GOAL','SCORE','TIER','LEADERS','BUSY','EXPIRY','EXPORT','BACKUP','FEATURE','MAINT','AGENT','AGENTS','WALLET','EARNINGS','DEBT','PAID','PAYOUT','ARRIVED','NOSHOW','SERVICES','SERVICE','BOARD','BLOCK','UNBLOCK','APPROVE','SUSPEND','BROADCAST','CREDIT','ADJUST','DOCS','PHOTOS','COUNTER','OFFER','HISTORY','RECEIPT','WHEREIS','CONTACT','SCHEDULE','REPEAT','SPEED'];
function qtypes(){return QTYPES.concat(DB.qtypeExtra||[]);}
function svName(svc){return SV.NAMES[svc]||(DB.custom&&DB.custom[svc]&&DB.custom[svc].name)||svc;}
const RM={title:'MONTHELE RIDES MENU',main:[['Book a ride','Hi'],['Other jobs (haul, parcel, hire...)',2],['My trips and receipts',3],['Safety and help',4],['Prices, points and offers',5],['More',6]],
 subs:{2:[['Haul (bakkie)','HAUL'],['Parcel','PARCEL'],['Long distance','LONG'],['Hourly hire','HIRE'],['Roadside help','RESCUE'],['Drive my car home','DRIVECAR'],['Quote (funeral, clinic, team...)','QUOTE'],['Cheap shared seats','SEATS'],['Cheap return loads','RETURNS']],
 3:[['My trips','TRIPS'],['Last receipt','RECEIPT'],['Repeat my last ride','REPEAT'],['Lost something','LOST'],['Complaint or report','REPORT']],
 4:[['Where is my driver','WHEREIS'],['Emergency numbers','EMERGENCY'],['My safety contact','CONTACT'],['Verify my ID','VERIFY'],['Women drivers only','WOMEN'],['Quiet ride','QUIET'],['Special needs','NEEDS']],
 5:[['Price check','PRICE'],['All services and prices','CATALOGUE'],['My points','POINTS'],['Daily spin','SPIN'],['Daily check-in','CHECKIN'],['Stamp card','STAMPS'],['Student discount','STUDENT']],
 6:[['Questions (FAQ)','FAQ'],['Service alerts','ALERTS'],['Daily ride reminder','REMIND'],['Driver language','DRIVERLANG'],['Join as a driver','DRIVER'],['Talk to a person','SUPPORT']]}};
const DM={title:'DRIVER MENU',main:[['Go ONLINE','ONLINE'],['Go OFFLINE','OFFLINE'],['Money (earnings, wallet, payout)',3],['Trip steps',4],['Bonuses and extra jobs',5],['My profile and documents',6]],
 subs:{3:[['Earnings','EARNINGS'],['Wallet','WALLET'],['What I owe','DEBT'],['Request payout','PAYOUT'],['My plan','PLAN'],['Daily goal','GOAL']],
 4:[['I have arrived','ARRIVED'],['Trip finished','DONE'],['Rider no-show','NOSHOW'],['Trip help','HELP TRIP']],
 5:[['Where is it busy','BUSY'],['Quest bonus','QUEST'],['Leaderboard','LEADERS'],['My extra jobs','SERVICES'],['Sell seats (POST)','POST'],['My seat posts','MYPOSTS'],['Return load','RETURNLOAD'],['Heading home filter','DEST']],
 6:[['My score','SCORE'],['My tier','TIER'],['Send my photos again','PHOTOS'],['Document expiry dates','EXPIRY'],['My car QR link','MYQR'],['Languages I speak','SPEAKS']]}};
function menuText(M,st){const list=st==='M'?M.main:M.subs[st];const title=st==='M'?M.title:M.main[Number(st)-1][0].toUpperCase();
  return title+'\n'+list.map((x,i)=>(i+1)+' '+x[0]).join('\n')+'\n0 '+(st==='M'?'Close':'Back')+'\n\nReply with a number.'+(st==='M'?'\nHELP ALL = every command':'');}
async function runLine(ctx,line){const a=line.trim().split(/\s+/);return handleText({...ctx,text:line,lower:line.toLowerCase(),upper:line.toUpperCase(),cmd:a[0].toUpperCase(),args:a.slice(1),arg:a.slice(1).join(' '),fromMenu:true});}
async function numMenuKey(ctx){
  const {phone,user,reply,text}=ctx;
  if(!/^\d$/.test(text)||clients[phone]||user.ratingPending||!user.nmK||Date.now()-(user.nmAt||0)>10*60000)return false;
  const M=user.nmK==='D'?DM:RM;const st=user.nmS||'M';user.nmAt=Date.now();const d=Number(text);
  if(d===0){if(st==='M'){user.nmK='';await reply('Menu closed. Type HELP any time.');}else{user.nmS='M';await reply(menuText(M,'M'));}return true;}
  const list=st==='M'?M.main:M.subs[st];const it=list&&list[d-1];
  if(!it){await reply(menuText(M,st));return true;}
  if(typeof it[1]==='number'){user.nmS=String(it[1]);await reply(menuText(M,user.nmS));return true;}
  user.nmK='';await runLine(ctx,it[1]);return true;
}
function posts(){DB.posts=DB.posts||{};DB.nextPostId=DB.nextPostId||1;return DB.posts;}
async function counterTimeout(id){
  const t=DB.trips[id];if(!t||!t.counter||t.status!=='WAITING')return;
  const dp=t.counter.driver;t.counter=null;t.excluded=(t.excluded||[]).concat(dp);save();
  try{await notifyPhone(dp,'Your counter for trip #'+id+' expired.');}catch(e){}
  try{await sendJid(t.riderJid,'No answer from that driver. Looking for another driver.');}catch(e){}
  await dispatch(id);
}
async function riderPhoto(m,phone,from,user,reply){
  const c=clients[phone];const idx=c.idx||0;const key=['id','selfie'][idx];
  let buf=null;try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});}catch(e){log('rider dl',e&&e.message);}
  if(!buf||!buf.length){await reply('Could not read that photo. Please send it again.');return;}
  try{await sock.sendMessage(DB.ownerJid||OWNER+'@s.whatsapp.net',{image:buf,caption:'RIDER '+key.toUpperCase()+'\n'+(user.name||'')+' '+phone});}catch(e){await reply('Could not save that photo. Please send it again.');return;}
  try{await docUpload(phone,'rider-'+key,buf);}catch(e){log('rider upload',e&&e.message);}
  if(idx===0){c.idx=1;await reply('Received. Photo 2 of 2: send a clear selfie of your face.');return;}
  delete clients[phone];user.verifyPending=true;save();
  await reply('Thank you. We will check your photos and confirm shortly.');
  await notifyOwner('Rider verification: '+(user.name||'')+' '+phone+'\nCheck the 2 photos above, then VERIFYOK '+phone);
}
// ---------- DRIVER REGISTRATION PHOTOS ----------
const DOC_STEPS=[['face','a clear selfie of your face'],['car','your car with the number plate showing'],['licence','your driver licence'],['prdp','your PrDP (professional driving permit)'],['pcc','your police clearance certificate. If you do not have it yet, type NONE'],['oplic','your e-hailing operating licence. If you do not have it yet, type NONE']];
function docPrompt(i){return 'Photo '+(i+1)+' of '+DOC_STEPS.length+': send '+DOC_STEPS[i][1]+'.\nCANCEL to stop.';}
function docSummary(d){const x=d.docs||{};return DOC_STEPS.map(s=>s[0].toUpperCase()+(x[s[0]]&&x[s[0]].ok?' yes':(x[s[0]]&&x[s[0]].none?' none':' missing'))).join(', ');}
async function docFinish(phone,d,reply){
  delete clients[phone];d.docsDone=true;save();
  await reply('Thank you. Wait for approval.\n\nDRIVER GUIDE\nONLINE = start work, then send your live location\nACCEPT id = take a trip\nARRIVED when you reach the rider\nSTART code = rider gives 4-digit code\nDONE = finish\nEARNINGS, WALLET, DEBT, SUPPORT anytime\nCommission is paid by Friday via Payshap '+PAY_TO+' then send PAID amount');
  await notifyOwner('New driver: '+d.name+' '+d.car+' '+d.plate+' '+d.area+'\nDocs: '+docSummary(d)+'\nCheck the photos above, then APPROVE '+phone);
}
async function docPhoto(m,phone,from,reply){
  const c=clients[phone];const d=getDriver(phone);const i=c.docIdx||0;const key=DOC_STEPS[i][0];
  let buf=null;
  try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);
    buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});}catch(e){log('doc download',e&&e.message);}
  if(!buf||!buf.length){await reply('Could not read that photo. Please send it again.\n'+docPrompt(i));return;}
  try{await sock.sendMessage(DB.ownerJid||OWNER+'@s.whatsapp.net',{image:buf,caption:'DOC '+key.toUpperCase()+'\n'+(d.name||'')+' '+phone});}
  catch(e){log('doc forward',e&&e.message);await reply('Could not save that photo. Please send it again.');return;}
  let path='';try{path=await docUpload(phone,key,buf);}catch(e){log('doc upload',e&&e.message);}
  d.docs=d.docs||{};d.docs[key]={ok:true,ts:Date.now(),path};
  if(i+1>=DOC_STEPS.length)return docFinish(phone,d,reply);
  c.docIdx=i+1;c.step='driver_photo';save();await reply('Received. '+docPrompt(i+1));
}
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
  if(msg.imageMessage&&clients[phone]&&clients[phone].step==='driver_photo'){try{await docPhoto(m,phone,from,reply);}catch(e){log('docPhoto',e&&e.message);}save();return;}
  if(msg.imageMessage&&clients[phone]&&String(clients[phone].step).startsWith('q_')){
    try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);const buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});
      await sock.sendMessage(DB.ownerJid||OWNER+'@s.whatsapp.net',{image:buf,caption:'QUOTE PHOTO from '+(user.name||'')+' '+phone});clients[phone].photos=(clients[phone].photos||0)+1;save();await reply('Photo received. Send more photos, or continue typing.');}
    catch(e){log('quote photo',e&&e.message);await reply('Could not read that photo. Please try again.');}return;}
  if(msg.imageMessage&&drv){const pm=/^proof\s+(\d+)/i.exec(String(msg.imageMessage.caption||'').trim());
    if(pm){const t=DB.trips[pm[1]];if(!t||t.driver!==phone){await reply('Trip not found. Send the photo with the caption PROOF and the trip number.');return;}
      try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);const buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});
        await sock.sendMessage(t.riderJid,{image:buf,caption:'Proof of delivery, trip #'+t.id+' from your driver.'});
        try{await sock.sendMessage(DB.ownerJid||OWNER+'@s.whatsapp.net',{image:buf,caption:'PROOF trip #'+t.id+' driver '+(drv.name||phone)});}catch(e){}
        t.proof=Date.now();save();await reply('Proof sent to the rider.');}catch(e){log('proof',e&&e.message);await reply('Could not send the photo. Try again.');}return;}}
  if(msg.imageMessage&&clients[phone]&&clients[phone].step==='driver_selfie'&&drv){
    try{let buf=null;try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});}catch(e){}
      if(!buf||!buf.length){await reply('Could not read that photo. Please send it again.');return;}
      try{await sock.sendMessage(DB.ownerJid||OWNER+'@s.whatsapp.net',{image:buf,caption:'SELFIE '+(drv.name||'')+' '+phone});}catch(e){}
      try{await docUpload(phone,'selfie',buf);}catch(e){}
      drv.selfieDay=dayKey();delete clients[phone];await streakCheck(drv,phone);drv.status='ONLINE';save();await reply('Thank you. You are ONLINE. Send your live location so nearest-driver dispatch can find you.');}catch(e){log('selfie',e&&e.message);}return;}
  if(msg.audioMessage&&!isOwner){
    if(now-(user.lastVoice||0)<120000){await reply('We already got your voice note. Please wait a moment.');return;}user.lastVoice=now;
    try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);const buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});
      const oj=DB.ownerJid||OWNER+'@s.whatsapp.net';await sock.sendMessage(oj,{audio:buf,mimetype:'audio/ogg; codecs=opus',ptt:true});
      await sendJid(oj,'VOICE NOTE from '+(user.name||'')+' '+phone+'\nListen, then reply to them: MSG '+phone+' your message');
      await reply('Re amogetše voice note ya gago. We got your voice note. We will WhatsApp you shortly.\nTo book faster, type Hi.');}
    catch(e){log('voice',e&&e.message);await reply('We could not get your voice note. Please type Hi to book, or call '+BOOKING_NUMBER);}
    save();return;}
  if(msg.imageMessage&&clients[phone]&&clients[phone].step==='student_photo'){
    try{let buf=null;try{const b=await import('@whiskeysockets/baileys');const dl=b.downloadMediaMessage||(b.default&&b.default.downloadMediaMessage);buf=await dl(m,'buffer',{},{reuploadRequest:sock.updateMediaMessage});}catch(e){}
      if(!buf||!buf.length){await reply('Could not read that photo. Please send it again.');return;}
      try{await sock.sendMessage(DB.ownerJid||OWNER+'@s.whatsapp.net',{image:buf,caption:'STUDENT CARD '+(user.name||'')+' '+phone});}catch(e){await reply('Could not save the photo. Send it again.');return;}
      try{await docUpload(phone,'student',buf);}catch(e){}
      delete clients[phone];user.studentPending=true;save();await reply('Thank you. We will check your card and confirm.');
      await notifyOwner('Student discount request: '+(user.name||'')+' '+phone+'\nCheck the card photo above, then STUDENTOK '+phone);}catch(e){log('student',e&&e.message);}return;}
  if(msg.imageMessage&&clients[phone]&&clients[phone].step==='rider_photo'){try{await riderPhoto(m,phone,from,user,reply);}catch(e){log('riderPhoto',e&&e.message);}save();return;}
  let text=String(msg.conversation||msg.extendedTextMessage?.text||msg.imageMessage?.caption||'').trim().slice(0,500);
  {const sm=/^(hi|ride|book)\s+#(\w{2,14})$/i.exec(text);if(sm){const tag=sm[2].toLowerCase();if(!user.source&&!(user.trips>0)){user.source=tag;DB.sources=DB.sources||{};DB.sources[tag]=(DB.sources[tag]||0)+1;}text='Hi';}}
  {const am=/^(hi|ride|book)\s+(a\d{4})$/i.exec(text);if(am){const code=am[2].toUpperCase();if(DB.agents&&DB.agents[code]&&DB.agents[code].phone!==phone&&!user.agent&&!(user.trips>0))user.agent=code;text='Hi';}}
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
  if(c&&c.step==='driver_area'){const d=getDriver(phone);d.area=cleanName(text);d.jid=ctx.from;d.docs=d.docs||{};c.step='driver_photo';c.docIdx=0;save();await reply('Now we need photos so you can be approved.\n'+docPrompt(0));return;}
  if(c&&c.step==='driver_photo'){const i=c.docIdx||0;const d=getDriver(phone);
    if(['oplic','pcc'].includes(DOC_STEPS[i][0])&&upper==='NONE'){d.docs=d.docs||{};d.docs[DOC_STEPS[i][0]]={none:true};if(i+1>=DOC_STEPS.length){await docFinish(phone,d,reply);return;}c.docIdx=i+1;save();await reply('OK. '+docPrompt(i+1));return;}
    await reply('Please send the photo, not text.\n'+docPrompt(i));return;}
  if(c&&String(c.step).startsWith('q_')){await quoteFlow(ctx,c);return;}
  if(c&&c.step==='student_photo'){await reply('Please send a photo of your student card. CANCEL to stop.');return;}
  if(c&&c.step==='driver_selfie'){await reply('Please send your selfie photo. CANCEL to stop.');return;}
  if(c&&c.step==='lost_desc'){const t=DB.trips[c.tid];delete clients[phone];if(!t){await reply('Trip not found.');return;}
    t.lost=text.slice(0,200);save();await reply('We told the driver and the owner. We will WhatsApp you once there is news.');
    if(t.driver)await notifyPhone(t.driver,'LOST ITEM, trip #'+t.id+': '+t.lost+'\nIf you find it, send FOUND '+t.id).catch(()=>{});
    await notifyOwner('LOST ITEM trip #'+t.id+' rider '+t.rider+' driver '+(t.driver||'none')+'\n'+t.lost);return;}
  if(c&&c.step==='rider_photo'){await reply('Please send the photo, not text. CANCEL to stop.');return;}
  if(upper==='PHOTOS'&&drv){clients[phone]={step:'driver_photo',docIdx:0,ts:Date.now()};await reply('Send your photos again.\n'+docPrompt(0));return;}
  if(upper==='SOS'){await doSOS(ctx);return;}
  if(cmd==='CHAT'&&args.length){
    if(!featOn('CHAT')){await reply('Chat is not available right now.');return;}
    const tr=Object.values(DB.trips).find(x=>(x.rider===phone||x.driver===phone)&&['ACCEPTED','ARRIVED','ON_TRIP'].includes(x.status));
    if(!tr){await reply('CHAT works during a ride. You can message the driver or rider here without sharing numbers.');return;}
    {const tn=Date.now();if(tn-(user.lastChat||0)<2000)return;user.lastChat=tn;}
    const toDriver=tr.rider===phone;const dv=DB.drivers[tr.driver]||{};
    const jid=toDriver?(dv.jid||jidFor(tr.driver)):tr.riderJid;
    await sendJid(jid,(toDriver?'RIDER: ':'DRIVER '+(dv.name||'')+': ')+arg.slice(0,200)+'\n(Reply with CHAT your message)');await reply('Sent.');return;}
  if(upper==='EMERGENCY'){await reply(EMERGENCY_TXT);return;}
  if(upper==='ACCIDENT'){await doSOS(ctx);await reply('We alerted the owner. If anyone is hurt call 10177 or 112 now. Police 10111. Stay safe and do not move injured people.');await notifyOwner('ACCIDENT reported by '+phone+'. Call them now.');return;}
  if(upper==='FAQ'||upper==='FAQS'){await reply(DB.faq||('MONTHELE RIDES FAQ\nHow do I book? Type Hi.\nHow do I pay? Cash or Payshap to the driver.\nIs my ride safe? You get the driver name, car, plate and a 4-digit code. Share your trip with SHARE. SOS for emergencies.\nCan I cancel? Yes, send 9 or CANCEL.\nLost something? Send LOST.\nNeed a human? SUPPORT then your message, or call '+BOOKING_NUMBER));return;}
  if((cmd==='SUPPORT'||cmd==='APPEAL')&&args.length){await notifyOwner(cmd+' from '+(user.name||'')+' '+phone+(drv?' (driver)':'')+':\n'+arg.slice(0,400)+'\nReply: MSG '+phone+' your message');await reply('We got your message. A person will reply on WhatsApp.');return;}
  if(lower==='support'){await reply(BOOKING_NUMBER+' '+EMAIL);return;}
  if((cmd==='HELP'||cmd==='MENU'||cmd==='AMEHLO')&&!isOwner&&!args[0]&&!ctx.fromMenu){user.nmK=drv?'D':'R';user.nmS='M';user.nmAt=Date.now();await reply(menuText(user.nmK==='D'?DM:RM,'M'));return;}
  if(cmd==='HELP'||cmd==='MENU'||cmd==='AMEHLO'){if(isOwner){const t=String(args[0]||'').toUpperCase();const mp={LIVE:'1',DRIVERS:'2',MONEY:'3',PRICING:'4',SAFETY:'5',SYSTEM:'6'};user.om=/^[1-6]$/.test(t)?t:(mp[t]||'M');user.omAt=Date.now();}await reply(helpText(isOwner,!!drv,args[0]));return;}
  if(c&&c.step==='pickup_live'){await reply(tx(user,'liveReq'));return;}
  if(text==='9'&&(clients[phone]||riderOpenTrips(phone).length)){await doCancel(ctx);return;}
  if(drv&&!c&&!ctx.fromMenu&&/^[12]$/.test(text)){const to=Object.values(DB.trips).find(x=>x.status==='WAITING'&&x.current===phone&&!x.counter);if(to){await runLine(ctx,(text==='1'?'ACCEPT ':'DECLINE ')+to.id);return;}}
  if(drv&&!c&&!ctx.fromMenu&&text==='1'){const tt=Object.values(DB.trips).find(x=>x.driver===phone&&['ACCEPTED','ON_TRIP'].includes(x.status));if(tt){await runLine(ctx,tt.status==='ACCEPTED'?'ARRIVED':'DONE');return;}}
  if(!isOwner&&!ctx.fromMenu&&await numMenuKey(ctx))return;
  if(isOwner&&await ownerCmd(ctx))return;
  if(drv&&await driverCmd(ctx))return;
  if(await riderCmd(ctx))return;
  if(lower==='driver'){clients[phone]={step:'driver_name',ts:Date.now()};await reply('Full name?');return;}
  if(!clients[phone]&&user.ratingPending&&['1','2','3','4','5'].includes(text)){await rateDriver(ctx,Number(text));return;}
  if(clients[phone]){if(await flow(ctx))return;}
  if(!clients[phone]&&['hi','hello','hey','taxi','dumela','molo','start','ride','book'].includes(lower)){
    {const cm=closedMsg('RIDE',isOwner);if(cm){await reply(cm);return;}}
    const open=riderOpenTrips(phone)[0];if(open){await reply(tripLine(open)+'\n\nOne ride at a time. To book another, cancel this one first: send 9 or CANCEL.');return;}
    if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return;}
    if(user.owes>0&&!isOwner){await reply(owesMsg(user));return;}
    clients[phone]={step:'pickup',ts:Date.now()};await reply(tx(user,'hi'));
    {const al=activeAlerts().map(a=>a.text);if(DB.flash&&DB.flash.until>Date.now())al.push('R'+DB.flash.amt+' OFF your ride, ends in '+Math.max(1,Math.round((DB.flash.until-Date.now())/60000))+' minutes!');if(al.length)await reply('NOTICE: '+al.join('\n'));}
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
  if(role==='rider'&&t.status==='ARRIVED'&&t.driver&&DB.drivers[t.driver])applyFee(t,user,DB.drivers[t.driver],t.driver);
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
  const lowerT=String(ctx.lower||'');const free=!clients[phone];
  {const ct=Object.values(DB.trips).find(x=>x.rider===phone&&x.status==='WAITING'&&x.counter);
   if(ct&&!clients[phone]&&['yes','y','ja','ee','no','1','2'].includes(lowerT)){
     clearT(ct.id);const dp=ct.counter.driver,dd=DB.drivers[dp],amt=ct.counter.amount;ct.counter=null;
     if(lowerT==='no'||lowerT==='2'||!dd||dd.status!=='ONLINE'){ct.excluded=(ct.excluded||[]).concat(dp);save();await reply('Okay, looking for another driver.');await dispatch(ct.id);return true;}
     ct.price=amt;ct.current=dp;save();await acceptTrip(dp,dd,ct.id,m=>notifyPhone(dp,m));return true;}}
  if(free&&upper==='LOST'){const t=DB.trips[user.lastTrip];if(!t||t.rider!==phone){await reply('No recent trip found. Support '+BOOKING_NUMBER);return true;}
    clients[phone]={step:'lost_desc',tid:t.id,ts:Date.now()};await reply('What did you leave in the car (trip #'+t.id+')? Describe it in one message. CANCEL to stop.');return true;}
  if(free&&cmd==='WOMEN'){const a=String(args[0]||'').toUpperCase();
    if(DB.off&&DB.off.WOMEN){await reply('Women-only rides are not available right now.');return true;}
    if(a!=='ON'&&a!=='OFF'){await reply('WOMEN ON = only approved women drivers are offered your rides\nWOMEN OFF = any driver\nNow: '+(user.womenOnly?'ON':'OFF'));return true;}
    user.womenOnly=a==='ON';save();await reply(user.womenOnly?'Women-only is ON. Only approved women drivers get your rides. It may take longer to find one.':'Women-only is OFF.');return true;}
  if(free&&cmd==='FAVDRIVER'){const a=String(args[0]||'').toUpperCase();
    if(a==='OFF'){user.prefDriver='';save();await reply('Preferred driver removed.');return true;}
    let p='';if(a){p=normPhone(args[0]);}else{const t=DB.trips[user.lastTrip];if(t&&t.rider===phone&&t.driver&&t.status==='COMPLETED')p=t.driver;}
    const dd=DB.drivers[p];if(!dd||!dd.name||!dd.approved){await reply('Finish a ride first, then send FAVDRIVER. Or use FAVDRIVER 0821234567.'+(user.prefDriver?'\nNow: '+user.prefDriver:''));return true;}
    user.prefDriver=p;save();await reply(dd.name+' ('+dd.car+' '+dd.plate+') is your preferred driver. They get your ride requests first when they are online. FAVDRIVER OFF to clear.');return true;}
  if(free&&cmd==='QUIET'){const a=String(args[0]||'').toUpperCase();if(a!=='ON'&&a!=='OFF'){await reply('QUIET ON = tell drivers you want a quiet ride (no chatting, low music)\nQUIET OFF\nNow: '+(user.quiet?'ON':'OFF'));return true;}user.quiet=a==='ON';save();await reply('Quiet ride is '+a);return true;}
  if(free&&upper==='ALERTS'){const al=activeAlerts();await reply(al.length?'SERVICE ALERTS\n'+al.map(a=>a.text).join('\n'):'No alerts. Roads and ranks are normal.');return true;}
  if(free&&cmd==='REMIND'){const a=String(args[0]||'').toUpperCase();
    if(!featOn('REMIND')){await reply('Reminders are not available right now.');return true;}
    if(a==='OFF'){user.remindAt='';save();await reply('Reminder off.');return true;}
    const mm=/^(\d{1,2})(?:[:h.]?(\d{2}))?$/.exec(args[0]||'');if(!mm||Number(mm[1])>23){await reply('Use: REMIND 07:00 (we ask "Your usual ride?" each day at that time)\nREMIND OFF to stop.'+(user.remindAt?'\nNow: '+user.remindAt:''));return true;}
    user.remindAt=pad(Number(mm[1]))+':'+(mm[2]||'00');save();await reply('We will remind you every day at '+user.remindAt+'. Reply Hi when you want a ride. REMIND OFF to stop.');return true;}
  if(free&&upper==='CHECKIN'){{const cm=closedMsg('CHECKIN',ctx.isOwner);if(cm){await reply(cm);return true;}}
    const dk=dayKey();if(user.checkDay===dk){await reply('You already checked in today. Come back tomorrow! Points: '+(user.points||0));return true;}
    user.checkDay=dk;user.checkStreak=user.checkDay&&user.lastCheck===dayKey(Date.now()-86400000)?(user.checkStreak||0)+1:1;user.lastCheck=dk;
    const pts=2+Math.min(user.checkStreak,7);user.points=(user.points||0)+pts;save();await reply('Checked in! +'+pts+' points (day '+user.checkStreak+' in a row). Total '+user.points+'. Type POINTS to use them.');return true;}
  if(free&&upper==='SPIN'){{const cm=closedMsg('SPIN',ctx.isOwner);if(cm){await reply(cm);return true;}}
    const dk=dayKey();if(user.spinDay===dk){await reply('You already spun today. Come back tomorrow!');return true;}
    const wheel=[0,5,5,5,10,10,20,50];const pts=wheel[Math.floor(Math.random()*wheel.length)];user.spinDay=dk;user.points=(user.points||0)+pts;save();
    await reply(pts?'You won '+pts+' points! Total '+user.points+'. Type POINTS to use them.':'No luck today. Try again tomorrow!');return true;}
  if(free&&upper==='STUDENT'){{const cm=closedMsg('STUDENT',ctx.isOwner);if(cm){await reply(cm);return true;}}
    if(user.student){await reply('You already have the student discount ('+DB.prices.studentPct+'% off rides).');return true;}
    clients[phone]={step:'student_photo',ts:Date.now()};await reply('STUDENT DISCOUNT ('+DB.prices.studentPct+'% off rides)\nSend a clear photo of your student card. CANCEL to stop.');return true;}
  if(free&&(upper==='CATALOGUE'||upper==='CATALOG'||upper==='SHOP')){const P=DB.prices;
    await reply('MONTHELE RIDES - what we do\nRIDE: type Hi (price check: PRICE Marishane to Polokwane)\nHAUL bakkie: from R'+P.haulBase+' + R'+P.helper+' per helper\nPARCEL: R'+P.parcelDoc+' to R'+P.parcelBig+'+\nHIRE car and driver: R'+P.hireHour+' per hour\nROADSIDE: jumpstart R'+P.rescueJump+', fuel R'+P.rescueFuel+', tyre R'+P.rescueTyre+'\nSEATS: cheap shared seats (SEATS)\nLONG distance: fare agreed with driver\nQUOTE: funerals, clinic trips, teams, weddings, deliveries\n'+Object.entries(DB.custom||{}).map(([k,v])=>k+': '+v.name+(v.price?' R'+v.price:' (price agreed)')).join('\n')+(Object.keys(DB.custom||{}).length?'\n':'')+'HELP = all commands\nSupport '+BOOKING_NUMBER);return true;}
  if(free&&upper==='RETURNS'){const now=Date.now();const l=Object.values(DB.returns||{}).filter(r=>r.status==='OPEN'&&now-r.created<86400000);
    if(!featOn('RETURNS')){await reply('Return loads are not available right now.');return true;}
    await reply(l.length?'CHEAP RETURN LOADS (empty bakkie going back)\n'+l.slice(-8).map(r=>'#'+r.id+' '+r.from+' to '+r.to+' '+r.when+' R'+r.price+' '+(DB.drivers[r.driver]?DB.drivers[r.driver].name+' '+DB.drivers[r.driver].car:'')).join('\n')+'\nBook: BOOKLOAD id what you are moving':'No return loads posted now. Type HAUL for a bakkie.');return true;}
  if(free&&cmd==='BOOKLOAD'){const r=(DB.returns||{})[args[0]];const item=args.slice(1).join(' ').slice(0,150);
    if(!featOn('RETURNS')){await reply('Return loads are not available right now.');return true;}
    if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return true;}
    if(!r||r.status!=='OPEN'||Date.now()-r.created>86400000){await reply('That load is not available. Type RETURNS');return true;}
    if(r.driver===phone){await reply('That is your own post');return true;}
    if(item.length<3){await reply('Use: BOOKLOAD '+r.id+' fridge and bed');return true;}
    r.status='BOOKED';r.rider=phone;r.item=item;save();const dv=DB.drivers[r.driver]||{};
    await reply('LOAD BOOKED #'+r.id+'\n'+r.from+' to '+r.to+' '+r.when+'\n'+item+'\nPrice R'+r.price+', pay the driver\nDriver '+(dv.name||'')+' '+(dv.car||'')+' '+(dv.plate||'')+'\nThe driver will contact you on this number.');
    await notifyPhone(r.driver,'LOAD BOOKED #'+r.id+': '+label(phone)+' ('+phone+')\n'+item+'\nWhen done: LOADDONE '+r.id).catch(()=>{});return true;}
  if(free&&cmd==='BLOCKDRIVER'){const t=DB.trips[user.lastTrip];if(!t||t.rider!==phone||!t.driver){await reply('No recent driver to block.');return true;}
    user.blockedDrivers=user.blockedDrivers||[];if(!user.blockedDrivers.includes(t.driver))user.blockedDrivers.push(t.driver);save();await reply('Done. You will not be matched with that driver again.');await notifyOwner('Rider '+phone+' blocked driver '+t.driver+' (trip #'+t.id+')');return true;}
  if(free&&cmd==='TAG'){const K=['CLEAN','SAFE','FRIENDLY','MUSIC'];const a=String(args[0]||'').toUpperCase();const t=DB.trips[user.lastTrip];
    if(!K.includes(a)){await reply('After a ride, say what was good: TAG CLEAN, SAFE, FRIENDLY or MUSIC');return true;}
    if(!t||t.rider!==phone||t.status!=='COMPLETED'||!DB.drivers[t.driver]){await reply('You can tag after a completed ride.');return true;}
    if(t.tagged){await reply('You already tagged this ride. Thank you!');return true;}
    const dv=DB.drivers[t.driver];dv.tags=dv.tags||{};dv.tags[a]=(dv.tags[a]||0)+1;t.tagged=a;save();await reply('Thank you! The driver gets the '+a.toLowerCase()+' tag.');return true;}
  if(free&&cmd==='BIRTHDAY'){const mm=/^(\d{1,2})[\s\/-](\d{1,2})$/.exec(arg.trim());
    if(!mm||Number(mm[1])<1||Number(mm[1])>31||Number(mm[2])<1||Number(mm[2])>12){await reply('Use: BIRTHDAY 15 03 (day then month)'+(user.bday?'\nNow: '+user.bday:''));return true;}
    user.bday=pad(Number(mm[2]))+'-'+pad(Number(mm[1]));save();await reply('Saved. We will send you a birthday gift.');return true;}
  if(free&&cmd==='TICKET'){const c0=(DB.complaints||[]).find(x=>String(x.id)===String(args[0])&&x.phone===phone);await reply(c0?'TICKET #'+c0.id+' '+c0.status+'\n'+c0.msg+(c0.answer?'\nReply: '+c0.answer:''):'Use: TICKET number');return true;}
  if(free&&upper==='STAMPS'){if(!featOn('STAMPS')){await reply('Stamp card is not running now.');return true;}await reply('STAMP CARD: '+(user.stamps||0)+' of '+DB.prices.stampEvery+' rides. Full card = R'+DB.prices.stampCredit+' ride credit.');return true;}
  if(free&&cmd==='DRIVERLANG'){const a=arg.trim();if(!a){await reply('DRIVERLANG Sepedi = drivers who speak Sepedi are offered your ride first\nDRIVERLANG OFF\nNow: '+(user.prefLang||'off'));return true;}
    if(a.toUpperCase()==='OFF'){user.prefLang='';save();await reply('Language preference off.');return true;}user.prefLang=a.toLowerCase().replace(/[^a-z ]/g,'').slice(0,20);save();await reply('Drivers who speak '+user.prefLang+' are offered your rides first.');return true;}
  if(free&&cmd==='TIP'){const amt=parseAmt(args[0]);const t=DB.trips[user.lastTrip];
    if(!t||t.rider!==phone||t.status!=='COMPLETED'){await reply('You can tip after a completed trip.');return true;}
    if(t.tip){await reply('You already tipped this trip. Thank you!');return true;}
    if(!amt||amt>500){await reply('Use: TIP 20 (up to R500). Pay it to the driver in cash or Payshap.');return true;}
    t.tip=amt;save();await reply('Thank you! Please give R'+amt+' to the driver as a tip.');await notifyPhone(t.driver,'Tip of R'+amt+' from your last rider (trip #'+t.id+'). Tips are yours, no commission.').catch(()=>{});return true;}
  {const rt=Object.values(DB.trips).find(x=>x.rider===phone&&x.status==='ON_TRIP'&&x.rc&&!x.rcOk);
   if(rt&&!clients[phone]&&['ok','okay','yes','1','im ok',"i'm ok"].includes(lowerT)){rt.rcOk=true;save();await reply('Thank you. Stay safe. SOS any time.');await notifyOwner('RideCheck OK, trip #'+rt.id);return true;}}
  if(free&&cmd==='NEEDS'){const K={CHILDSEAT:'child seat',ASSIST:'assistance (elderly or disabled)',PET:'pet',WHEELCHAIR:'wheelchair access'};const a=args.map(x=>x.toUpperCase());
    if(!a.length){await reply('NEEDS CHILDSEAT, ASSIST, WHEELCHAIR or PET (you can send more than one)\nNEEDS NONE to clear\nNow: '+((user.needs||[]).join(', ')||'none')+'\nDrivers see this on your ride.');return true;}
    if(a[0]==='NONE'){user.needs=[];save();await reply('Cleared.');return true;}
    const l=a.filter(x=>K[x]).map(x=>K[x]);if(!l.length){await reply('Use: NEEDS CHILDSEAT, ASSIST, WHEELCHAIR or PET');return true;}user.needs=l;save();await reply('Saved: '+l.join(', ')+'. Drivers see it on your ride requests.');return true;}
  if(free&&cmd==='CHANGE'){const t=Object.values(DB.trips).find(x=>x.rider===phone&&['ACCEPTED','ARRIVED','ON_TRIP'].includes(x.status)&&!x.svc);
    if(!t){await reply('No ride in progress to change.');return true;}
    if(arg.trim().length<3){await reply('Use: CHANGE new place. Example: CHANGE Mamone clinic');return true;}
    t.toOld=t.toOld||t.to;t.to=arg.trim().slice(0,80);save();
    await reply('Destination changed to '+t.to+'. Agree any extra fare with the driver.');
    await notifyPhone(t.driver,'RIDER CHANGED DESTINATION, trip #'+t.id+'\nNow: '+t.to+' (was '+t.toOld+')\nAgree any extra fare with the rider.').catch(()=>{});
    await notifyOwner('Destination changed trip #'+t.id+': '+t.toOld+' to '+t.to);return true;}
  if(free&&cmd==='FOR'){const n=normPhone(args[0]||'');
    if((args[0]||'').toUpperCase()==='NONE'){user.forNext='';save();await reply('Next ride is for you.');return true;}
    if(!/^27\d{9}$/.test(n)){await reply('Use: FOR 0821234567 then type Hi.\nThat person gets the driver details and start code on WhatsApp.');return true;}
    user.forNext=n;save();await reply('Your next ride is for '+n+'. They will get the driver details and start code. Type Hi to book. FOR NONE to cancel.');return true;}
  if(free&&upper==='VERIFY'){{const cm=closedMsg('VERIFY',ctx.isOwner);if(cm){await reply(cm);return true;}}if(user.verified){await reply('You are already verified.');return true;}
    clients[phone]={step:'rider_photo',idx:0,ts:Date.now()};await reply('Rider verification (drivers trust verified riders).\nPhoto 1 of 2: send a photo of your ID or driver licence.\nCANCEL to stop.');return true;}
  if(free&&cmd==='CAR'){const n=normPhone(args[0]||'');const dd=DB.drivers[n];
    if(!dd||!dd.name||!dd.approved){await reply('Driver not found. Use: CAR 0821234567');return true;}
    const card='DRIVER CARD\n'+dd.name+'\n'+dd.car+' '+dd.plate+badge(dd)+'\nRating '+ratingText(dd)+'\nTrips '+(dd.trips||0)+((dd.suspended||dd.blocked)?'\nNOT ACTIVE. Do not board.':'')+'\nPay cash or Payshap to the driver. SOS for emergency.';
    let sent=false;const fp=dd.docs&&dd.docs.face&&dd.docs.face.path;
    if(fp){const u=await docLink(fp);if(u&&sock&&isConnected){try{await sock.sendMessage(ctx.from,{image:{url:u},caption:card});sent=true;}catch(e){}}}
    if(!sent)await reply(card);return true;}
  if(free&&upper==='SEATS'){const now=Date.now();const ps=Object.values(posts()).filter(p=>p.status==='OPEN'&&p.left>0&&now-p.created<86400000);
    await reply(ps.length?'SEATS AVAILABLE\n'+ps.slice(-8).map(p=>'#'+p.id+' '+p.from+' to '+p.to+' '+p.when+' R'+p.price+' ('+p.left+' left) '+(DB.drivers[p.driver]?DB.drivers[p.driver].name+' '+DB.drivers[p.driver].car:'')).join('\n')+'\nBook: SEAT id (or SEAT id 2)':'No seats posted now. Type Hi for a ride.');return true;}
  if(free&&cmd==='SEAT'){
    {const cm=closedMsg('SEATS',ctx.isOwner);if(cm){await reply(cm);return true;}}
    if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return true;}
    const p=posts()[args[0]];const n=Math.max(1,Math.min(3,parseInt(args[1])||1));
    if(!p||p.status!=='OPEN'||Date.now()-p.created>86400000){await reply('That post is not available. Type SEATS');return true;}
    if(p.driver===phone){await reply('That is your own post');return true;}
    if(p.riders.find(r=>r.rider===phone&&!r.cancelled)){await reply('You already have a seat on #'+p.id+'. UNSEAT '+p.id+' first.');return true;}
    if(p.left<n){await reply('Only '+p.left+' seat(s) left');return true;}
    const code=String(Math.floor(1000+Math.random()*9000));p.riders.push({rider:phone,n,code,boarded:false,cancelled:false});p.left-=n;save();
    const dv=DB.drivers[p.driver]||{};
    await reply('SEAT BOOKED #'+p.id+'\n'+p.from+' to '+p.to+' '+p.when+'\n'+n+' seat(s) x R'+p.price+' = R'+(n*p.price)+'\nDriver '+(dv.name||'')+' '+(dv.car||'')+' '+(dv.plate||'')+'\nYour code '+code+' (show it to the driver when you board)\nPay cash or Payshap to the driver.\nUNSEAT '+p.id+' to cancel');
    await notifyPhone(p.driver,'SEAT BOOKED #'+p.id+': '+label(phone)+' '+n+' seat(s). '+p.left+' left.\nWhen they board: BOARD '+p.id+' code');
    if(p.left===0)await notifyPhone(p.driver,'ALL '+p.seats+' SEATS BOOKED #'+p.id+'. You can leave when ready.').catch(()=>{});return true;}
  if(free&&upper==='MYSEATS'){const l=Object.values(posts()).filter(p=>p.status==='OPEN'&&p.riders.find(r=>r.rider===phone&&!r.cancelled));
    await reply(l.length?'YOUR SEATS\n'+l.map(p=>{const r=p.riders.find(x=>x.rider===phone&&!x.cancelled);return '#'+p.id+' '+p.from+' to '+p.to+' '+p.when+' '+r.n+' seat(s) code '+r.code;}).join('\n'):'No seats booked. Type SEATS');return true;}
  if(free&&cmd==='UNSEAT'){const p=posts()[args[0]];const r=p&&p.riders.find(x=>x.rider===phone&&!x.cancelled);
    if(!r||r.boarded){await reply('No seat to cancel');return true;}r.cancelled=true;p.left+=r.n;save();await reply('Seat cancelled.');await notifyPhone(p.driver,'Seat cancelled on #'+p.id+' by '+label(phone)+'. '+p.left+' left.');return true;}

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
  if(free&&DB.custom&&DB.custom[upper]){return svStart(ctx,upper);}
  if(!clients[phone]&&(upper==='HAUL'||upper==='PARCEL'||upper==='LONG'||upper==='LONGDISTANCE'||upper==='HIRE'||upper==='RESCUE'||upper==='DRIVECAR')){return svStart(ctx,upper==='HAUL'?'HAUL':upper==='PARCEL'?'PARCEL':upper==='HIRE'?'HIRE':upper==='RESCUE'?'RESCUE':upper==='DRIVECAR'?'DRIVECAR':'LONG');}
  if(free&&cmd==='QUOTE'){{const cm=closedMsg('QUOTE',ctx.isOwner);if(cm){await reply(cm);return true;}}
    clients[phone]={step:'q_type',ts:Date.now()};await reply('GET A QUOTE\n'+qtypes().map((x,i)=>(i+1)+' '+x).join('\n')+'\nReply with a number');return true;}
  if(free&&cmd==='ACCEPTQUOTE'){const q=(DB.quotes||{})[args[0]];if(!q||q.rider!==phone||q.status!=='QUOTED'){await reply('No quote to accept. Use: ACCEPTQUOTE number');return true;}
    q.status='ACCEPTED';save();await reply('Thank you. We will confirm the booking with you.');await notifyOwner('QUOTE #'+q.id+' ACCEPTED by '+phone+'\n'+q.type+' '+q.when);return true;}
  if(free&&cmd==='VILLAGE'){const a=arg.trim();
    if(!a){await reply('VILLAGE Marishane = only drivers from Marishane\nVILLAGE OFF = any driver\nNow: '+(user.prefVillage||'off'));return true;}
    if(a.toUpperCase()==='OFF'){user.prefVillage='';save();await reply('Any driver can take your rides.');return true;}
    user.prefVillage=cleanName(a).toLowerCase().slice(0,40);save();await reply('Only drivers from '+user.prefVillage+' (the area they gave us) will be offered your rides. It may take longer. VILLAGE OFF to clear.');return true;}
  if(free&&upper==='MYAGENT'){const e=Object.entries(DB.agents||{}).find(([k,a])=>a.phone===phone);
    if(!e){await reply('You are not an agent.');return true;}const a=e[1];
    await reply('AGENT '+a.name+' code '+e[0]+'\nRides booked by your customers: '+a.trips+'\nEarned R'+a.owed+' not yet paid, R'+a.paid+' paid\nYour link: https://wa.me/'+normPhone(BOOKING_NUMBER)+'?text='+encodeURIComponent('Hi '+e[0]));return true;}
  if(free&&(cmd==='PRICE'||cmd==='CHECK')&&args.length){
    let pr=arg.split(/\s+(?:to|-|>)\s+|\s*,\s*/i);if(pr.length<2){const w=arg.split(/\s+/);pr=w.length===2?w:[];}
    if(pr.length<2){await reply('Use: PRICE Marishane to Polokwane');return true;}
    let A=null,B=null;try{const REF={lat:-24.95,lon:29.85};const ra=searchPlaces(pr[0],REF),rb=searchPlaces(pr[1],REF);A=ra.kind==='found'?ra.place:null;B=rb.kind==='found'?rb.place:null;}catch(e){}
    if(!A||!B){await reply('We could not find '+(!A?pr[0]:pr[1])+'. Try the village name only, or type Hi to book step by step.');return true;}
    const km=Math.max(2,Math.round(haversine(A,B)*1.3*10)/10);
    if(km>250){await reply('That is far. Type LONG for long distance trips.');return true;}
    const now=Date.now();const f=ty=>calcFare(km,ty,false,now).fare;
    DB.searches=DB.searches||{};const key=A.name+' > '+B.name;DB.searches[key]=(DB.searches[key]||0)+1;save();
    await reply('PRICE '+A.name+' to '+B.name+'\nAbout '+km+' km\nPrivate ride R'+f('SOLO')+'\nShared seat R'+calcFare(km,'SOLO',true,now).fare+'\nZoom (cheaper) R'+f('ZOOM')+'\nBakkie haul from R'+DB.prices.haulBase+'\nPrices change at night and busy times.\nType Hi to book. Save this number: Monthele Rides.');return true;}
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
    DB.nextTicket=DB.nextTicket||1;const tk=DB.nextTicket++;DB.complaints.push({id:tk,status:'OPEN',phone,type:cmd,msg,trip:user.lastTrip,ts:Date.now()});if(DB.complaints.length>500)DB.complaints.shift();save();
    await notifyOwner('TICKET #'+tk+' '+cmd+' from '+phone+' (last trip #'+(user.lastTrip||'none')+'):\n'+msg+'\nRESOLVE '+tk+' your reply');
    await reply('Received. Ticket #'+tk+'. We will reply here. Check it with TICKET '+tk+'. Support '+BOOKING_NUMBER);return true;}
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
  if(st&&String(st).startsWith('sv_'))return svFlow(ctx);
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
  const v=calcFare(km,c.type||'SOLO',c.shared,c.sched?c.sched.runAt:undefined);let fare=v.fare+DB.prices.stopFee*(c.stops||[]).length;let note='';c.fullFare=fare;
  const code=user.promo;
  if(code&&PROMOS[code]!==undefined&&!(code==='FIRST'&&(user.trips>0||user.usedPromos.FIRST))){const pr=PROMOS[code];fare=pr<1?Math.round(fare*(1-pr)):Math.max(29,fare-pr);c.promoUsed=code;note+=' Promo '+code;}
  else c.promoUsed='';
  if(DB.flash&&DB.flash.until>Date.now()&&DB.flash.amt>0){fare=Math.max(29,fare-DB.flash.amt);note+=' Flash -R'+DB.flash.amt;}
  {const hh=sast(c.sched?c.sched.runAt:Date.now()).h;if(DB.prices.offpeakPct>0&&hh>=10&&hh<14){fare=Math.max(29,Math.round(fare*(1-DB.prices.offpeakPct/100)));note+=' Midday -'+DB.prices.offpeakPct+'%';}}
  if(user.student&&featOn('STUDENT')){fare=Math.max(29,Math.round(fare*(1-DB.prices.studentPct/100)));note+=' Student -'+DB.prices.studentPct+'%';}
  c.creditUsed=0;if(user.credit>0){const nf=Math.max(29,fare-user.credit);c.creditUsed=fare-nf;fare=nf;if(c.creditUsed>0)note+=' Credit -R'+c.creditUsed;}
  c.fare=fare;c.quoted=fare;c.km=km;c.surge=v.surge;c.step='confirm';
  const mins=Math.max(3,Math.round(km/40*60));
  const online=Object.values(DB.drivers).filter(x=>x.status==='ONLINE'&&x.approved&&!x.suspended&&!x.blocked).length;
  await reply('R'+fare+' '+c.pickup+' to '+c.dropoff+(c.stops&&c.stops.length?' +'+c.stops.length+' stop':'')+' '+km+'km ~'+mins+'min'+(v.surge>1?' (busy x'+v.surge+')':'')+note+'\n'+km+'km x R'+v.perKm+' + R'+v.base+(c.shared?' (shared seat)':'')+'\nPay cash or Payshap to driver. Drivers online: '+online+'\n'+(c.estimate?'PRICE only. CANCEL to close.':tx(user,'yes')));
  return true;
}

// ---------- EXTRA SERVICES: HAUL, PARCEL, LONG DISTANCE ----------
const RESN=['','Jumpstart','Fuel delivery','Tyre help'];
const SV={HAUL_BASE:380,HELPER:80,PARCEL:{'1':50,'2':70,'3':100},LD:['','Polokwane','Pretoria','Johannesburg','Other'],
 NAMES:{DRIVECAR:'DRIVE MY CAR',RESCUE:'ROADSIDE HELP',HIRE:'HOURLY HIRE',HAUL:'HAUL (bakkie/truck)',PARCEL:'PARCEL',LONG:'LONG DISTANCE'}};
Object.defineProperty(SV,'HAUL_BASE',{get(){return DB.prices.haulBase;}});
Object.defineProperty(SV,'HELPER',{get(){return DB.prices.helper;}});
Object.defineProperty(SV,'PARCEL',{get(){return {'1':DB.prices.parcelDoc,'2':DB.prices.parcelSmall,'3':DB.prices.parcelBig};}});

async function svStart(ctx,svc){
  const {phone,user,reply}=ctx;
  if(user.blocked){await reply('Your account is blocked. Support '+BOOKING_NUMBER);return true;}
  {const cm=closedMsg(svc,ctx.isOwner);if(cm){await reply(cm);return true;}}
  if(user.owes>0&&!ctx.isOwner){await reply(owesMsg(user));return true;}
  const ex=riderOpenTrips(phone)[0];if(ex){await reply(tripLine(ex)+'\n\nOne job at a time. To book another, cancel this one first: send 9 or CANCEL.');return true;}
  if(svc==='HAUL'){clients[phone]={step:'sv_haul_item',svc,ts:Date.now(),d:{}};await reply('HAUL (bakkie/truck)\nWhat are you moving?\nO rwalela eng? Example: Fridge and bed');return true;}
  if(DB.custom&&DB.custom[svc]){const cu=DB.custom[svc];clients[phone]={step:'sv_cu_where',svc,ts:Date.now(),d:{}};await reply(cu.name.toUpperCase()+(cu.price?' (R'+cu.price+')':' (price agreed with the driver)')+'\n'+(cu.desc||'')+'\nWhere are you, or where must the driver go? Village or place');return true;}
  if(svc==='DRIVECAR'){clients[phone]={step:'sv_dc_from',svc,ts:Date.now(),d:{}};await reply('DRIVE MY CAR (R'+DB.prices.driveCar+')\nHad a drink or too tired? A driver takes you home in YOUR car.\nWhere is your car now? Place or village');return true;}
  if(svc==='RESCUE'){const P=DB.prices;clients[phone]={step:'sv_res_type',svc,ts:Date.now(),d:{}};await reply('ROADSIDE HELP\n1 Jumpstart R'+P.rescueJump+'\n2 Fuel delivery R'+P.rescueFuel+' plus petrol\n3 Tyre help R'+P.rescueTyre+'\nReply 1, 2 or 3');return true;}
  if(svc==='HIRE'){clients[phone]={step:'sv_hire_pickup',svc,ts:Date.now(),d:{}};await reply('HOURLY HIRE (R'+DB.prices.hireHour+' per hour)\nA car and driver for shopping, funeral, wedding, clinic rounds.\nPickup where? Village or place');return true;}
  if(svc==='PARCEL'){clients[phone]={step:'sv_parcel_type',svc,ts:Date.now(),d:{}};await reply('PARCEL\n1 Documents R'+SV.PARCEL['1']+'\n2 Small box or groceries R'+SV.PARCEL['2']+'\n3 Big or heavy R'+SV.PARCEL['3']+'+\nReply 1, 2 or 3');return true;}
  clients[phone]={step:'sv_ld_dest',svc:'LONG',ts:Date.now(),d:{}};await reply('LONG DISTANCE\n1 Polokwane\n2 Pretoria\n3 Johannesburg\n4 Other\nReply with a number');return true;
}
async function svFlow(ctx){
  const {phone,user,reply,text,lower}=ctx;const c=clients[phone];const d=c.d;const t0=text.trim();c.ts=Date.now();
  const need=(n)=>t0.length<n;
  switch(c.step){
  case 'sv_haul_item':if(need(3)){await reply('Tell us what you are moving');return true;}d.item=t0.slice(0,150);c.step='sv_pickup';await reply('Pickup where? Village or place\nRe go tšee kae?');return true;
  case 'sv_pickup':if(need(3)){await reply('Type the pickup village or place');return true;}d.pickup=t0.slice(0,100);c.step='sv_drop';await reply('Drop-off where? Village or place\nRe go iše kae?');return true;
  case 'sv_drop':if(need(3)){await reply('Type the drop-off village or place');return true;}d.dropoff=t0.slice(0,100);c.step='sv_helpers';await reply('Helpers to load?\n0 No\n1 One helper +R'+SV.HELPER+'\n2 Two helpers +R'+(2*SV.HELPER));return true;
  case 'sv_helpers':{const n=parseInt(t0);if(![0,1,2].includes(n)){await reply('Reply 0, 1 or 2');return true;}d.helpers=n;c.step='sv_when';await reply('When?\n1 Now\n2 Today later\n3 Tomorrow');return true;}
  case 'sv_when':{const n=parseInt(t0);if(![1,2,3].includes(n)){await reply('Reply 1, 2 or 3');return true;}d.when=['','Now','Today later','Tomorrow'][n];
    d.price=SV.HAUL_BASE+d.helpers*SV.HELPER;c.step='sv_confirm';
    await reply('HAUL\n'+d.item+'\n'+d.pickup+' to '+d.dropoff+'\nHelpers '+d.helpers+', '+d.when+'\nPrice '+R(d.price)+'\nPay cash or Payshap to the driver.\nYES to book. Or OFFER 300 to name your own price (driver may counter). CANCEL to stop');return true;}
  case 'sv_cu_where':if(need(3)){await reply('Type the village or place');return true;}d.pickup=t0.slice(0,120);c.step='sv_cu_what';await reply('Tell us what you need and when. Add the best phone number.');return true;
  case 'sv_cu_what':{if(need(4)){await reply('Please give a little more detail');return true;}const cu=DB.custom&&DB.custom[c.svc];d.what=t0.slice(0,200);d.price=cu?cu.price:0;c.step='sv_confirm';
    await reply((cu?cu.name.toUpperCase():'JOB')+'\n'+d.pickup+'\n'+d.what+'\n'+(d.price?'Price '+R(d.price):'Price agreed with the driver')+'\nPay cash or Payshap to the driver.\nYES to book, CANCEL to stop');return true;}
  case 'sv_dc_from':if(need(3)){await reply('Type where your car is');return true;}d.pickup=t0.slice(0,100);c.step='sv_dc_to';await reply('Where must the driver take you and the car? Village or place');return true;
  case 'sv_dc_to':if(need(3)){await reply('Type where to');return true;}d.dropoff=t0.slice(0,100);c.step='sv_dc_what';await reply('Car make, colour and plate, and when?\nExample: White Polo CA 123 456, now');return true;
  case 'sv_dc_what':if(need(4)){await reply('Send car details and when');return true;}d.what=t0.slice(0,120);d.price=DB.prices.driveCar;c.step='sv_confirm';
    await reply('DRIVE MY CAR\n'+d.pickup+' to '+d.dropoff+'\n'+d.what+'\nPrice '+R(d.price)+' (longer distances agreed with the driver)\nPay cash or Payshap to the driver.\nOnly give your keys to the driver whose name and car we send you.\nYES to book, CANCEL to stop');return true;
  case 'sv_res_type':{const n=parseInt(t0);const P=DB.prices;const pr={1:P.rescueJump,2:P.rescueFuel,3:P.rescueTyre}[n];if(!pr){await reply('Reply 1, 2 or 3');return true;}d.rtype=n;d.price=pr;c.step='sv_res_where';await reply('Where are you stuck? Village, road or landmark.');return true;}
  case 'sv_res_where':if(need(3)){await reply('Type where you are');return true;}d.pickup=t0.slice(0,120);c.step='sv_res_note';await reply('Car, plate and what happened?\nExample: White Polo, CA 123 456, battery dead');return true;
  case 'sv_res_note':if(need(4)){await reply('Tell us the car and the problem');return true;}d.what=t0.slice(0,150);c.step='sv_confirm';
    await reply('ROADSIDE HELP\n'+RESN[d.rtype]+'\n'+d.pickup+'\n'+d.what+'\nPrice '+R(d.price)+(d.rtype===2?' plus the petrol cost, paid to the driver':'')+'\nPay cash or Payshap to the driver.\nYES to book, CANCEL to stop');return true;
  case 'sv_hire_pickup':if(need(3)){await reply('Type the pickup village or place');return true;}d.pickup=t0.slice(0,100);c.step='sv_hire_hours';await reply('How many hours? Reply 1 to 10');return true;
  case 'sv_hire_hours':{const n=parseInt(t0);if(!(n>=1&&n<=10)){await reply('Reply a number from 1 to 10');return true;}d.hours=n;c.step='sv_hire_what';await reply('What is it for, and when?\nExample: Funeral, Saturday 6am');return true;}
  case 'sv_hire_what':if(need(3)){await reply('Tell us what it is for and when');return true;}d.what=t0.slice(0,120);d.price=d.hours*DB.prices.hireHour;c.step='sv_confirm';
    await reply('HOURLY HIRE\n'+d.pickup+'\n'+d.hours+' hour(s): '+d.what+'\nPrice '+R(d.price)+' (extra hours agreed with the driver)\nPay cash or Payshap to the driver.\nYES to book, CANCEL to stop');return true;
  case 'sv_parcel_type':if(!SV.PARCEL[t0]){await reply('Reply 1, 2 or 3');return true;}d.ptype=t0;d.price=SV.PARCEL[t0];c.step='sv_parcel_from';await reply('Sender: name, village, phone\nExample: Thabo, Marishane, 0821234567');return true;
  case 'sv_parcel_from':if(need(6)){await reply('Send name, village and phone');return true;}d.pickup=t0.slice(0,120);c.step='sv_parcel_to';await reply('Receiver: name, village, phone');return true;
  case 'sv_parcel_to':if(need(6)){await reply('Send name, village and phone');return true;}d.dropoff=t0.slice(0,120);c.step='sv_confirm';
    await reply('PARCEL\nFrom: '+d.pickup+'\nTo: '+d.dropoff+'\nPrice '+R(d.price)+(d.ptype==='3'?' (big items may cost more, driver confirms)':'')+'\nYES to book, CANCEL to stop');return true;
  case 'sv_ld_dest':{const n=parseInt(t0);const x=SV.LD[n];if(!x){await reply('Reply 1, 2, 3 or 4');return true;}d.dest=x;c.step=n===4?'sv_ld_other':'sv_ld_date';await reply(n===4?'Which town or city?':'Date and time?\nExample: Tomorrow 5am');return true;}
  case 'sv_ld_other':if(need(3)){await reply('Type the town or city');return true;}d.dest=t0.slice(0,60);c.step='sv_ld_date';await reply('Date and time?\nExample: Tomorrow 5am');return true;
  case 'sv_ld_date':if(need(2)){await reply('Date and time? Example: Tomorrow 5am');return true;}d.date=t0.slice(0,60);c.step='sv_ld_seats';await reply('How many seats? Example: 1');return true;
  case 'sv_ld_seats':{const n=parseInt(t0);if(!(n>=1&&n<=10)){await reply('Reply a number from 1 to 10');return true;}d.seats=n;c.step='sv_ld_name';await reply('Passenger full name, phone and pickup village');return true;}
  case 'sv_ld_name':if(need(6)){await reply('Send full name, phone and pickup village');return true;}d.name=t0.slice(0,120);c.step='sv_confirm';
    await reply('LONG DISTANCE\n'+d.dest+', '+d.date+', '+d.seats+' seat(s)\n'+d.name+'\nFare is agreed with and paid to the driver.\nYES to book, CANCEL to stop');return true;
  case 'sv_confirm':{
    const mo=/^OFFER\s+R?(\d{2,5})$/i.exec(t0);
    if(mo&&c.svc==='HAUL'&&DB.off&&DB.off.OFFER){await reply('Offers are off. Reply YES to book at the listed price.');return true;}
    if(mo&&c.svc==='HAUL'){const v=Number(mo[1]),base=SV.HAUL_BASE+d.helpers*SV.HELPER,min=Math.round(base*0.6),max=base*2;if(v<min||v>max){await reply('Offer between R'+min+' and R'+max);return true;}d.price=v;await reply('Your offer R'+v+'. YES to book or CANCEL. A driver may counter.');return true;}
    if(/^(yes|y|ja|ee|1)$/.test(lower))return svBook(ctx);
    if(lower==='no'||lower==='2'){delete clients[phone];await reply('Cancelled. Type Hi');return true;}
    await reply('YES to book or CANCEL');return true;}
  }
  return false;
}
async function svBook(ctx){
  const {phone,user,reply,from}=ctx;const c=clients[phone];const d=c.d,svc=c.svc;
  const ex=riderOpenTrips(phone)[0];if(ex){delete clients[phone];await reply(tripLine(ex)+'\n\nOne job at a time. To book another, cancel this one first: send 9 or CANCEL.');return true;}
  const id=String(DB.nextTripId++),code=String(Math.floor(1000+Math.random()*9000));
  let note='',fromTxt=d.pickup||'',toTxt=d.dropoff||'',price=d.price||0;
  if(svc==='HAUL')note=d.item+' | helpers '+d.helpers+' | '+d.when;
  if(DB.custom&&DB.custom[svc]){toTxt=DB.custom[svc].name;note=d.what;price=d.price||0;}
  if(svc==='DRIVECAR'){note='Car: '+d.what;}
  if(svc==='RESCUE'){toTxt='Roadside help';note=RESN[d.rtype]+' | '+d.what;}
  if(svc==='HIRE'){toTxt='Hire '+d.hours+'h';note=d.hours+' hour(s) | '+d.what;}
  if(svc==='PARCEL')note='Parcel type '+d.ptype+' | receiver '+d.dropoff;
  if(svc==='LONG'){fromTxt=d.name;toTxt=d.dest;price=0;note=d.dest+' | '+d.date+' | '+d.seats+' seat(s) | '+d.name;}
  const t={id,rider:phone,riderJid:from,driver:'',current:'',from:fromTxt,to:toTxt,pickupLink:'',stops:[],price,status:'WAITING',code,type:svc,svc,shared:false,km:0,pax:d.seats||0,note:note.slice(0,250),pay:'CASH',offered:[],excluded:[],created:Date.now(),waitStart:Date.now()};
  DB.trips[id]=t;user.trips=(user.trips||0)+1;user.lastTrip=id;delete clients[phone];save();
  await reply('Booked '+svName(svc)+' #'+id+(price?' R'+price:'')+' Code '+code+'\nRe tla go romela driver details. Keep your phone on.\nCANCEL to stop.');
  try{await notifyOwner('NEW '+svName(svc)+' #'+id+'\n'+t.from+' to '+t.to+'\n'+t.note+(price?'\nPrice '+R(price)+' Commission '+R(price*DB.prices.commission):''));}catch(e){}
  await dispatch(id);return true;
}
async function book(ctx,pay){
  const {phone,user,reply,from}=ctx;const c=clients[phone];
  {const ex=riderOpenTrips(phone)[0];if(ex&&!(c&&c.estimate)){delete clients[phone];await reply(tripLine(ex)+'\n\nOne ride at a time. To book another, cancel this one first: send 9 or CANCEL.');return;}}
  const id=String(DB.nextTripId++),code=String(Math.floor(1000+Math.random()*9000));
  const sched=c.sched&&c.sched.runAt?c.sched:null;
  const t={id,rider:phone,riderJid:from,driver:'',current:'',from:c.pickup,to:c.dropoff,pickupLink:c.pickupLink||'',pickupGPS:c.pickupGPS,dropGPS:c.dropoffGPS,stops:(c.stops||[]).map(s=>s.name),price:c.fare,fullFare:c.fullFare||c.fare,status:sched?'SCHEDULED':'WAITING',code,type:c.type||'SOLO',shared:!!c.shared,km:c.km,pax:c.pax||0,note:c.note||'',pay,offered:[],excluded:[],created:Date.now()};
  if(sched){t.runAt=sched.runAt;t.repeat=sched.repeat||'';}
  if(user.forNext){t.forPhone=user.forNext;user.forNext='';}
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
  case 'ONLINE':{const w=canWork(d);if(w){await reply(w);return true;}
    if(DB.on&&DB.on.SELFIE&&d.selfieDay!==dayKey()){clients[phone]={step:'driver_selfie',ts:Date.now()};await reply('Safety check: send a clear selfie photo of your face to go online today.\nCANCEL to stop.');return true;}
    await streakCheck(d,phone);d.status='ONLINE';save();await reply('ONLINE. Send your live location so nearest-driver dispatch can find you.');return true;}
  case 'SERVICES':{const ok=['HAUL','PARCEL','LONG','HIRE','RESCUE','DRIVECAR'].concat(Object.keys(DB.custom||{}));const a=args.map(x=>x.toUpperCase()).filter(x=>ok.includes(x));
    if(args.length&&a.length){d.services=a;save();}
    await reply('Your extra jobs: '+((d.services||[]).join(', ')||'none (rides and parcels only)')+'\nSet them: SERVICES HAUL PARCEL LONG HIRE RESCUE DRIVECAR\nClear: SERVICES NONE');if(args[0]&&args[0].toUpperCase()==='NONE'){d.services=[];save();}return true;}
  case 'RETURNLOAD':{const w=canWork(d);if(w){await reply(w);return true;}
    const x=arg.split(',').map(v=>v.trim());if(x.length<4){await reply('Heading back empty? Sell the space cheaply.\nUse: RETURNLOAD from, to, time, price\nExample: RETURNLOAD Polokwane, Marishane, 3pm today, 200');return true;}
    const price=parseAmt(x[3]);if(!price||price>2000){await reply('Price up to R2000');return true;}
    DB.returns=DB.returns||{};if(Object.values(DB.returns).filter(r=>r.driver===phone&&r.status==='OPEN').length>=3){await reply('Maximum 3 open return loads. CLOSELOAD id first.');return true;}
    DB.nextRetId=DB.nextRetId||1;const id=String(DB.nextRetId++);DB.returns[id]={id,driver:phone,from:x[0].slice(0,50),to:x[1].slice(0,50),when:x[2].slice(0,40),price,status:'OPEN',created:Date.now()};save();
    await reply('POSTED return load #'+id+'\n'+x[0]+' to '+x[1]+' '+x[2]+' R'+price+'\nRiders see it with RETURNS. After the job: LOADDONE '+id+'. Cancel: CLOSELOAD '+id);return true;}
  case 'LOADDONE':{const r=(DB.returns||{})[args[0]];if(!r||r.driver!==phone||r.status!=='BOOKED'){await reply('Use: LOADDONE id (only after someone booked)');return true;}
    const o=planCharge(d,{price:r.price});d.wallet=round2((d.wallet||0)-o);d.trips=(d.trips||0)+1;r.status='DONE';
    DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal+o);pushLedger({type:'COMMISSION',driver:phone,trip:'L'+r.id,amount:o,fare:r.price});
    const w=getWeek(weekKey(),phone);w.trips++;w.fare=round2(w.fare+r.price);w.commission=round2(w.commission+o);w.net=round2(w.net+r.price-o);
    save();await reply('DONE load #'+r.id+' '+R(r.price)+'. Commission/fee '+R(o)+' deducted. Wallet '+WAL(d.wallet));return true;}
  case 'CLOSELOAD':{const r=(DB.returns||{})[args[0]];if(!r||r.driver!==phone||!['OPEN','BOOKED'].includes(r.status)){await reply('Use: CLOSELOAD id');return true;}
    if(r.status==='BOOKED'&&r.rider)await notifyPhone(r.rider,'Return load #'+r.id+' was cancelled by the driver. Type HAUL or RETURNS for another.').catch(()=>{});r.status='CLOSED';save();await reply('Closed.');return true;}
  case 'EXPIRY':{const k=String(args[0]||'').toUpperCase();const dt=parseDate(args[1]||'');d.exp=d.exp||{};
    if(!EXP_KINDS.includes(k)||!dt){await reply('Use: EXPIRY LICENCE 2027-03-01\nTypes: '+EXP_KINDS.join(', ')+'\nWe remind you 30, 14, 7, 3 and 1 days before.\nYours: '+(Object.entries(d.exp).map(([a,b])=>a+' '+b).join(', ')||'none saved'));return true;}
    d.exp[k]=dt;d.expSent={};d.expDay='';save();await reply(k+' expiry saved: '+dt+' ('+daysLeft(dt)+' days left).');return true;}
  case 'SPEAKS':{const l=arg.replace(/[^A-Za-z ,]/g,'').trim().slice(0,60);if(!l){await reply('Use: SPEAKS Sepedi English Zulu'+(d.langs?'\nNow: '+d.langs:''));return true;}d.langs=l;save();await reply('Saved. Riders see the languages you speak.');return true;}
  case 'YEARS':{const y=parseInt(args[0]);if(!(y>=0&&y<=60)){await reply('Use: YEARS 5 (years of driving experience)');return true;}d.years=y;save();await reply('Saved: '+y+' years driving.');return true;}
  case 'NOMORE':{const t=DB.trips[d.lastTrip];if(!t||!t.rider){await reply('No recent rider to block.');return true;}d.blockedRiders=d.blockedRiders||[];if(!d.blockedRiders.includes(t.rider))d.blockedRiders.push(t.rider);save();await reply('Done. You will not be offered that rider again.');await notifyOwner('Driver '+d.name+' blocked rider '+t.rider+' (trip #'+t.id+')');return true;}
  case 'SCORE':{const o=d.offers||0,a=d.accepts||0;await reply('YOUR SCORE\nTier '+tierOf(d)+'\nRating '+ratingText(d)+'\nTrips '+(d.trips||0)+'\nAcceptance '+(o?Math.round(a/o*100)+'% ('+a+' of '+o+' offers)':'no offers yet')+(badge(d)||'')+'\nTip: accept quickly and keep your rating above 4.5 for Gold.');return true;}
  case 'GOAL':{const amt=parseAmt(args[0]);if(amt&&amt<=20000){d.goal=amt;save();}
    if(!d.goal){await reply('Set a daily goal: GOAL 800');return true;}
    const dk=dayKey();const tt=Object.values(DB.trips).filter(t=>t.driver===phone&&t.status==='COMPLETED'&&t.doneAt&&dayKey(t.doneAt)===dk);
    const got=tt.reduce((a,t)=>a+(t.price||0),0);const rec=Object.values(DB.trips).filter(t=>t.driver===phone&&t.status==='COMPLETED'&&t.price).slice(-20);
    const avg=rec.length?rec.reduce((a,t)=>a+t.price,0)/rec.length:DB.prices.min;const left=Math.max(0,d.goal-got);
    await reply('GOAL R'+d.goal+'\nToday R'+Math.round(got)+' ('+tt.length+' trips)\n'+(left>0?'Still R'+Math.round(left)+' to go, about '+Math.ceil(left/avg)+' more trips at your average R'+Math.round(avg):'Goal reached! Well done.')+'\nChange: GOAL 900');return true;}
  case 'QUEST':{if(!featOn('QUEST')){await reply('No quest running now.');return true;}const Q=DB.quest||{trips:10,bonus:100};if(d.questDay!==dayKey()){d.questDay=dayKey();d.questN=0;}
    await reply('QUEST: do '+Q.trips+' trips today and get R'+Q.bonus+'.\nYou have done '+(d.questN||0)+' today.');return true;}
  case 'LEADERS':{if(!featOn('LEADERS')){await reply('Leaderboard is not available right now.');return true;}await reply(leadersText(phone));return true;}
  case 'TIER':{const t=tierOf(d);await reply('YOUR TIER: '+t+'\nTrips '+(d.trips||0)+', rating '+ratingText(d)+'\nSILVER: 50 trips and rating 4.0+\nGOLD: 200 trips and rating 4.5+\n'+(featOn('TIERS')?'Higher tiers are offered trips first.':'Tier perks start soon.')+(featOn('STREAK')?'\nStreak: '+(d.streak||0)+' day(s) online in a row.':''));return true;}
  case 'BUSY':{const since=Date.now()-3*3600000;const m={};
    Object.values(DB.trips).filter(t=>(t.created||0)>since&&!t.svc&&t.from).forEach(t=>{m[t.from]=(m[t.from]||0)+1;});
    const l=Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,6);
    await reply(l.length?'BUSY NOW (last 3 hours)\n'+l.map(([k,v])=>k+': '+v+' request(s)').join('\n')+'\nGo ONLINE near these places.'+hsText():'Quiet right now. Stay ONLINE and send your live location.'+hsText());return true;}
  case 'GENDER':{const g=String(args[0]||'').toUpperCase();if(!['F','M'].includes(g)){await reply('Use GENDER F or GENDER M (for women-only rides). Now: '+(d.gender||'not set'));return true;}
    if(g==='M'){d.gender='M';d.genderPending='';save();await reply('Saved.');return true;}
    d.genderPending='F';save();await reply('Sent to the owner to confirm.');await notifyOwner('Driver '+d.name+' asks to be listed as a woman driver (women-only rides).\nCheck the face photo with DOCS '+phone+'\nGENDEROK '+phone);return true;}
  case 'DEST':{const a=arg.trim();if(!a){await reply('Heading home? DEST Marishane = only trips going to Marishane for 3 hours\nDEST OFF = all trips\nNow: '+(d.dest&&Date.now()-(d.destAt||0)<3*3600000?d.dest:'off'));return true;}
    if(a.toUpperCase()==='OFF'){d.dest='';save();await reply('Destination filter off.');return true;}
    d.dest=cleanName(a).slice(0,40);d.destAt=Date.now();save();await reply('You only get trips going to '+d.dest+' for 3 hours. DEST OFF to clear.');return true;}
  case 'FOUND':{const t=DB.trips[args[0]];if(!t||t.driver!==phone||!t.lost){await reply('Use: FOUND trip-number');return true;}
    await notifyPhone(t.rider,'Good news: driver '+d.name+' found your item. Contact the driver: '+phone+'\nTrip #'+t.id).catch(()=>{});await notifyOwner('FOUND item trip #'+t.id+' by '+d.name);await reply('Rider told. Thank you.');return true;}
  case 'COUNTER':{const id=args[0];const amt=parseAmt(args[1]);const t=DB.trips[id];
    if(!t||t.svc!=='HAUL'||t.status!=='WAITING'||t.current!==phone){await reply('Not available');return true;}
    if(!amt||amt<t.price||amt>t.price*2){await reply('Counter between R'+t.price+' and R'+(t.price*2));return true;}
    clearT(id);t.counter={driver:phone,amount:amt,ts:Date.now()};save();
    timers[id]=setTimeout(()=>counterTimeout(id).catch(e=>log('counter',e.message)),180000);
    await reply('Counter R'+amt+' sent to the rider. Wait up to 3 minutes.');
    await sendJid(t.riderJid,'Driver '+d.name+' '+d.car+' '+d.plate+' (rating '+ratingText(d)+') counters R'+amt+' (you offered R'+t.price+').\nReply 1 = YES, accept, or 2 = NO, find another driver.');return true;}
  case 'PLAN':{const a=String(args[0]||'').toUpperCase();const fee=DB.prices.dailyFee||50;
    if(!a){await reply('YOUR PLAN: '+(d.plan==='DAILY'?'DAILY':'COMMISSION')+'\nCOMMISSION: '+Math.round(DB.prices.commission*100)+'% of each fare\nDAILY: R'+fee+' on each day you do a trip, then 0% commission\nBetter for busy days. Change: PLAN DAILY or PLAN COMM (once a week)');return true;}
    if(!['DAILY','COMM'].includes(a)){await reply('Use PLAN DAILY or PLAN COMM');return true;}
    if(Date.now()-(d.planAt||0)<7*86400000){await reply('You can change plan once a week.');return true;}
    d.plan=a==='DAILY'?'DAILY':'COMM';d.planAt=Date.now();save();await reply('Plan set: '+(d.plan==='DAILY'?'DAILY R'+fee+' a day':'COMMISSION '+Math.round(DB.prices.commission*100)+'%'));return true;}
  case 'MYQR':{await reply('Put this link on a QR sticker in your car. Riders scan it to see your photo, car and rating:\nhttps://wa.me/'+normPhone(BOOKING_NUMBER)+'?text='+encodeURIComponent('CAR '+phone));return true;}
  case 'POST':{const w=canWork(d);if(w){await reply(w);return true;}{const cm=closedMsg('SEATS',ctx.isOwner);if(cm){await reply(cm);return true;}}
    const x=arg.split(',').map(v=>v.trim());
    if(x.length<5){await reply('Use: POST from, to, time, seats, price\nExample: POST Marishane, Jane Furse, 7am tomorrow, 3, 30');return true;}
    const seats=parseInt(x[3]),price=parseAmt(x[4]);
    if(!(seats>=1&&seats<=10)||!price||price>500){await reply('Seats 1 to 10 and price up to R500');return true;}
    posts();if(Object.values(DB.posts).filter(p=>p.driver===phone&&p.status==='OPEN').length>=3){await reply('Maximum 3 open posts. CLOSEPOST id first.');return true;}
    const id=String(DB.nextPostId++);DB.posts[id]={id,driver:phone,from:x[0].slice(0,50),to:x[1].slice(0,50),when:x[2].slice(0,40),seats,left:seats,price,riders:[],status:'OPEN',created:Date.now()};save();
    await reply('POSTED #'+id+'\n'+x[0]+' to '+x[1]+' '+x[2]+'\n'+seats+' seats at R'+price+'\nRiders book with SEAT '+id+'. When you reach: POSTDONE '+id+'. Cancel: CLOSEPOST '+id);return true;}
  case 'MYPOSTS':{const l=Object.values(posts()).filter(p=>p.driver===phone&&p.status==='OPEN');
    await reply(l.length?'YOUR POSTS\n'+l.map(p=>'#'+p.id+' '+p.from+' to '+p.to+' '+p.when+' R'+p.price+' sold '+(p.seats-p.left)+'/'+p.seats).join('\n'):'No open posts. Use POST from, to, time, seats, price');return true;}
  case 'BOARD':{const p=posts()[args[0]];if(!p||p.driver!==phone){await reply('Use: BOARD id code');return true;}
    const r=p.riders.find(x=>!x.cancelled&&x.code===args[1]);if(!r){await reply('Wrong code');return true;}
    r.boarded=true;save();await reply('Boarded: '+label(r.rider)+' '+r.n+' seat(s)');return true;}
  case 'POSTDONE':{const p=posts()[args[0]];if(!p||p.driver!==phone||p.status!=='OPEN'){await reply('Use: POSTDONE id');return true;}
    const sold=p.riders.filter(r=>!r.cancelled&&r.boarded).reduce((a,r)=>a+r.n,0);const fare=sold*p.price;p.status='DONE';
    if(sold>0){const o=planCharge(d,{price:fare});d.wallet=round2((d.wallet||0)-o);d.trips=(d.trips||0)+1;
      DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal+o);pushLedger({type:'COMMISSION',driver:phone,trip:'P'+p.id,amount:o,fare});
      const w=getWeek(weekKey(),phone);w.trips++;w.fare=round2(w.fare+fare);w.commission=round2(w.commission+o);w.net=round2(w.net+fare-o);
      save();await reply('DONE #'+p.id+' '+sold+' boarded, '+R(fare)+'. Commission/fee '+R(o)+' deducted. Wallet '+WAL(d.wallet));}
    else{save();await reply('Post #'+p.id+' closed. Nobody boarded, no charge.');}
    for(const r of p.riders.filter(x=>!x.cancelled&&x.boarded))await notifyPhone(r.rider,'Trip #'+p.id+' complete. Thank you for riding with Monthele Rides.').catch(()=>{});return true;}
  case 'CLOSEPOST':{const p=posts()[args[0]];if(!p||p.driver!==phone||p.status!=='OPEN'){await reply('Use: CLOSEPOST id');return true;}
    p.status='CLOSED';save();for(const r of p.riders.filter(x=>!x.cancelled))await notifyPhone(r.rider,'Post #'+p.id+' ('+p.from+' to '+p.to+') was cancelled by the driver. Type SEATS for others.').catch(()=>{});await reply('Post closed.');return true;}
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
    t.status='ON_TRIP';t.startedAt=Date.now();save();await reply('STARTED. Reply 1 (or DONE) when the trip is finished.');
    await sendJid(t.riderJid,'Trip started. Share it: SHARE 07xxxxxxxx. SOS for help.');return true;}
  case 'DONE':{const t=Object.values(DB.trips).find(x=>x.driver===phone&&x.status==='ON_TRIP');if(!t){await reply('No trip');return true;}
    t.status='COMPLETED';t.doneAt=Date.now();const o=planCharge(d,t);t.commission=o;
    d.wallet=round2((d.wallet||0)-o);d.trips++;d.status=drvFree(d);d.lastTrip=t.id;
    DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal+o);pushLedger({type:'COMMISSION',driver:phone,trip:t.id,amount:o,fare:t.price});await hotspotBonus(t,d,phone);await questCheck(d,phone);
    {const disc=Math.max(0,(t.fullFare||t.price)-t.price);const pct=Math.min(100,DB.prices.discountSubsidy||0);if(disc>0&&pct>0){const sub=round2(disc*pct/100);d.wallet=round2((d.wallet||0)+sub);DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal-sub);pushLedger({type:'BONUS',driver:phone,trip:t.id,amount:sub,fare:0});t.subsidy=sub;notifyPhone(phone,'Discount cover: R'+sub+' added to your wallet for trip #'+t.id+' (the rider had a discount).').catch(()=>{});}}
    const w=getWeek(weekKey(),phone);w.trips++;w.fare=round2(w.fare+t.price);w.commission=round2(w.commission+o);w.net=round2(w.net+t.price-o);
    const ru=getUser(t.rider);ru.ratingPending=true;ru.ratingTrip=t.id;ru.points=(ru.points||0)+10;
    if(featOn('STAMPS')){ru.stamps=(ru.stamps||0)+1;if(ru.stamps>=DB.prices.stampEvery){ru.stamps=0;ru.credit=(ru.credit||0)+DB.prices.stampCredit;sendJid(t.riderJid,'Stamp card full! R'+DB.prices.stampCredit+' ride credit added. It is used on your next ride.').catch(()=>{});}}
    if(ru.agent&&DB.agents&&DB.agents[ru.agent]&&(ru.agentTrips||0)<10&&!t.svc){ru.agentTrips=(ru.agentTrips||0)+1;const ag=DB.agents[ru.agent];ag.trips++;ag.owed=round2(ag.owed+DB.prices.agentFee);}
    if(ru.referredBy&&!ru.refPaid){ru.refPaid=true;ru.points+=50;const rf=getUser(ru.referredBy);rf.points=(rf.points||0)+50;await notifyPhone(ru.referredBy,'Referral bonus: +50 points. Type POINTS');}
    save();
    await reply('DONE '+R(t.price)+' collected. Commission '+R(o)+' deducted. Wallet '+WAL(d.wallet)+'\nRate rider: RATE 1-5');
    await sendJid(t.riderJid,'DONE '+R(t.price)+'. Pay cash or Payshap to driver. Rate 1-5');return true;}
  case 'NOSHOW':{const t=Object.values(DB.trips).find(x=>x.driver===phone&&x.status==='ARRIVED');if(!t){await reply('Send ARRIVED first');return true;}
    const left=DB.prices.noshowMin*60000-(Date.now()-t.arrivedAt);if(left>0){await reply('Wait '+Math.ceil(left/60000)+' more minute(s) before NOSHOW');return true;}
    t.status='NO_SHOW';d.status=drvFree(d);const ru=getUser(t.rider);ru.noShows=(ru.noShows||0)+1;applyFee(t,ru,d,phone);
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
 '1':['dash','active','onlinedrivers','riders','PLACES','POSTS','QUOTES','DEMAND','TOPDRIVERS'],
 '2':['drivers','pending','blocked',{t:'GENDEROK 0821234567 (confirm a woman driver)\nVERIFYOK 0821234567 (approve a rider ID)\nDOCS 0821234567 (see which photos a driver sent)\n\nSERVICE 0821234567 HAUL PARCEL LONG HIRE RESCUE DRIVECAR\n(gives a driver haul, parcel, long-distance or hourly hire jobs; NONE to clear)\n\nAPPROVE 0821234567\nSUSPEND 0821234567\nUNSUSPEND 0821234567\nBLOCK 0821234567\nUNBLOCK 0821234567\n(use the driver number)'},'VERIFYLIST','SHUTTLES',{t:'SHUTTLEADD name, from, to, time, price, seats, driver number\nExample: SHUTTLEADD Hospital staff, Marishane, Jane Furse Hospital, 06:30, 25, 14, 0821234567\nSHUTTLES / SHUTTLEDEL 1 / SHUTTLEPAUSE 1\nRETURNLOADS (cheap empty-bakkie loads)\nFEATURE SHUTTLE ON'},{t:'DRIVERINFO 0821234567 (full profile, score, docs)\nBADGE 0821234567 VETTED (INSPECTED INSURED TRAINED ASSIST)\nREASSIGN 12 (move a trip to another driver)\nFAQSET text (what riders see with FAQ)\nEXPIRING (licences and permits ending soon)\nNEWSERVICE KEYWORD, Name, price, text (add any new service, no coding)\nSERVICELIST / DELSERVICE KEYWORD\nQTYPEADD Film crew transport (new QUOTE type)\nHOTSPOT 20 night 7d (night, weekend, peak, rain, long bonuses)\nTICKETS / RESOLVE 3 reply\nCLEARFEE 0821234567 (after a rider pays a fee)\nPRICE CANCELFEE 20 | PRICE DISCOUNTSUBSIDY 100\nPRICE SIGNUPBONUS 50 (new driver bonus)\nPRICE OFFPEAKPCT 10 (10:00-14:00 discount)\nFEATURE BIRTHDAY ON'}],
 '3':['DEBTS','WEEKLY',{t:'After a driver pays you:\nCONFIRM PAYMENT 0821234567 150'},{t:'After you pay a driver out:\nPAYOUTDONE 0821234567 500'},{t:'CREDIT 0821234567 100  (add)\nADJUST 0821234567 -50 reason  (add or remove)'}],
 '4':['prices','PROMOS',{t:'PRICE BASE 20\nPRICE KM 6.25\nPRICE MIN 50\nPRICE SHARED 35\nPRICE NIGHT 1.2\nPRICE CAP 1.3\nPRICE COMMISSION 15\nPRICE HAULBASE 380\nPRICE HELPER 80\nPRICE PARCELDOC 50\nPRICE PARCELSMALL 70\nPRICE PARCELBIG 100\nPRICE HIREHOUR 250\nPRICE DRIVECAR 150\nPRICE RESCUEJUMP 150\nPRICE RESCUEFUEL 100\nPRICE RESCUETYRE 150\nPRICE AGENTFEE 5\nPRICE STUDENTPCT 10\nPRICE DAILYFEE 50\nPRICE STOPFEE 10\nPRICE NOSHOWMIN 5\nPRICE SHAREDDIV 3\nPRICE GROUP 1.22 / VIP 1.55 / ZOOM 0.8\n\nHOTSPOT 20 Jane Furse (bonus per ride, 24h)\nHOTSPOT OFF\nPROMOADD CODE value\nPROMODEL CODE\n\nDAILYFEE 50 (flat daily fee for DAILY plan)\nPLAN 0821234567 DAILY or COMM'},'HOTSPOTS',{t:'FLASH 10 120 (R10 off all rides for 120 minutes)\nFLASH OFF\nSTREAK 5 50 (driver bonus for 5 days online in a row)\nHOTSPOT 20 Jane Furse\nSTUDENTOK 0821234567\nPRICE STUDENTPCT 10\nQUEST 10 100 (R100 for 10 trips in a day)\n\nGrowth switches (start OFF): FEATURE SPIN ON, CHECKIN, STREAK, STUDENT, TIERS, ABANDON, SELFIE'}],
 '5':['REPORTS',{t:'BROADCAST DRIVERS your message\nBROADCAST RIDERS your message\nBROADCAST ALL your message'},{t:'MSG 0821234567 your message'},{t:'BLOCKRIDER 0821234567\nUNBLOCKRIDER 0821234567'},'AGENTS','SOURCES','LEADERS',{t:'AGENT 0821234567 Shop name (shop booking agent)\nAGENTPAID 0821234567 25\nQUOTEREPLY 1 price and message\nQUOTEDONE 1\nALERT text (rank closed, strike, road closed)\nALERT OFF\nMAINT ON / OFF\nFEATURE name ON / OFF\nEXPORT'}],
 '6':['status','backup','audit','GROWPLACES','restartbot','QR','EXPORT','FEATURE',{t:'MAINT ON = pause all new bookings\nMAINT OFF = open again\nFEATURE HAUL OFF / ON\nNames: RIDE HAUL PARCEL LONG HIRE RESCUE QUOTE SEATS VERIFY OFFER WOMEN SELFIE'}]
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
  if(cmd==='MAINT'){const a=String(args[0]||'').toUpperCase();if(a!=='ON'&&a!=='OFF'){await reply('Bookings are '+(DB.maint?'PAUSED':'OPEN')+'.\nMAINT ON = pause all new bookings\nMAINT OFF = open again\n(trips already running continue)');return true;}DB.maint=a==='ON';audit(phone,'MAINT '+a);save();await reply('Bookings '+(DB.maint?'PAUSED. Riders see a pause message.':'OPEN'));return true;}
  if(cmd==='FEATURE'){DB.off=DB.off||{};DB.on=DB.on||{};
    const k=String(args[0]||'').toUpperCase(),a=String(args[1]||'').toUpperCase();
    if(!FEATS.includes(k)||!['ON','OFF'].includes(a)){await reply('FEATURES (ON = riders and drivers can use it)\n'+FEATS.map(x=>x+' '+(featOn(x)?'ON':'OFF')).join('\n')+'\n\nUse: FEATURE HAUL OFF  or  FEATURE SPIN ON\nSwitch on the growth ones (SPIN, CHECKIN, STREAK, STUDENT, TIERS, ABANDON, SELFIE) when you are ready.');return true;}
    if(DEFOFF.includes(k)){if(a==='ON')DB.on[k]=true;else delete DB.on[k];}else{if(a==='OFF')DB.off[k]=true;else delete DB.off[k];}
    audit(phone,'FEATURE '+k+' '+a);save();await reply(k+' is now '+a);return true;}
  if(cmd==='EXPORT'){const rows=Object.values(DB.trips).sort((a,b)=>(a.created||0)-(b.created||0));
    const head=['id','date','service','status','rider','driver','from','to','price','commission','tip'];
    const csv=[head.join(',')].concat(rows.map(t=>[t.id,dayKey(t.created),t.svc||'RIDE',t.status,t.rider,t.driver,t.from,t.to,t.price,t.commission||0,t.tip||0].map(csvCell).join(','))).join('\n');
    try{await sock.sendMessage(ctx.from,{document:Buffer.from('\ufeff'+csv,'utf8'),mimetype:'text/csv',fileName:'monthele-trips-'+dayKey()+'.csv'});await reply('Trips file sent: '+rows.length+' trips. Open it in Excel or Google Sheets.');}catch(e){log('export',e&&e.message);await reply('Could not send the file. Try again.');}return true;}
  if(upper==='POSTS'){const l=Object.values(posts()).filter(p=>p.status==='OPEN'&&Date.now()-p.created<86400000);
    await reply(l.length?'OPEN SEAT POSTS\n'+l.map(p=>'#'+p.id+' '+(DB.drivers[p.driver]?DB.drivers[p.driver].name:p.driver)+' '+p.from+' to '+p.to+' '+p.when+' R'+p.price+' sold '+(p.seats-p.left)+'/'+p.seats).join('\n'):'No open seat posts.');return true;}
  if(upper==='VERIFYLIST'){const l=Object.entries(DB.users).filter(([p,u])=>u.verifyPending&&!u.verified);
    await reply(l.length?'RIDERS WAITING FOR ID CHECK\n'+l.map(([p,u])=>(u.name||'')+' '+p+'\nVERIFYOK '+p).join('\n'):'No riders waiting.');return true;}
  if(cmd==='HOTSPOT'){const a=String(args[0]||'').toUpperCase();DB.hotspots=DB.hotspots||{};
    if(a==='OFF'){const k=args.slice(1).join(' ').toLowerCase();if(k)delete DB.hotspots[k];else DB.hotspots={};save();await reply(k?'Hotspot '+k+' removed':'All hotspots removed');return true;}
    const amt=parseAmt(args[0]);const dm=/^(\d{1,3})([hd])$/i.exec(args[args.length-1]||'');const dur=dm?Number(dm[1])*(dm[2].toLowerCase()==='d'?86400000:3600000):86400000;const place=args.slice(1,dm?args.length-1:args.length).join(' ').toLowerCase().slice(0,40);
    if(!amt||amt>200||!place){await reply('Use: HOTSPOT 20 Jane Furse (R20 extra per ride starting there, for 24 hours)\nSpecial words: night, weekend, peak, rain, long (rides of 15 km or more). Add a time: HOTSPOT 20 night 7d  or  HOTSPOT 15 rain 6h\nHOTSPOT OFF Jane Furse | HOTSPOT OFF = all\nHOTSPOTS = list');return true;}
    DB.hotspots[place]={bonus:amt,until:Date.now()+dur};audit(phone,'HOTSPOT '+place+' '+amt);save();await reply('Hotspot set: R'+amt+' extra per ride ('+place+') for '+(dm?dm[1]+(dm[2].toLowerCase()==='d'?' day(s)':' hour(s)'):'24 hours')+'.\nThe bonus comes out of your earnings. Tell drivers: BROADCAST DRIVERS ...');return true;}
  if(upper==='HOTSPOTS'){const l=Object.entries(DB.hotspots||{}).filter(([k,x])=>x.until>Date.now());await reply(l.length?'HOTSPOTS\n'+l.map(([k,x])=>k+' R'+x.bonus+' until '+dayKey(x.until)+' '+pad(sast(x.until).h)+':'+pad(sast(x.until).mi)).join('\n'):'No active hotspots. Use HOTSPOT 20 Jane Furse');return true;}
  if(cmd==='ALERT'){const a=arg.trim();DB.alerts=DB.alerts||[];
    if(!a){await reply('SERVICE ALERTS\n'+(activeAlerts().map((x,i)=>(i+1)+'. '+x.text).join('\n')||'none')+'\n\nALERT Rank closed today = add (lasts 24h, riders see it on Hi and ALERTS)\nALERT OFF = clear all');return true;}
    if(a.toUpperCase()==='OFF'){DB.alerts=[];save();await reply('Alerts cleared');return true;}
    DB.alerts.push({text:a.slice(0,200),until:Date.now()+86400000});save();await reply('Alert added for 24 hours. To tell everyone now: BROADCAST ALL '+a.slice(0,60));return true;}
  if(cmd==='SHUTTLEADD'){const x=arg.split(',').map(v=>v.trim());
    const dp=resolveDriver(x[6]||'');const price=parseAmt(x[4]),seats=parseInt(x[5]);
    if(x.length<7||!/^\d{1,2}[:h]\d{2}$/.test(x[3])||!price||!(seats>=1&&seats<=30)||!dp){await reply('Use: SHUTTLEADD name, from, to, time, price, seats, driver number\nExample: SHUTTLEADD Hospital staff, Marishane, Jane Furse Hospital, 06:30, 25, 14, 0821234567\n(Posts seats every weekday morning. Riders book with SEAT. Switch: FEATURE SHUTTLE)');return true;}
    DB.shuttles=DB.shuttles||{};DB.nextShuttleId=DB.nextShuttleId||1;const id=String(DB.nextShuttleId++);
    DB.shuttles[id]={id,name:x[0].slice(0,40),from:x[1].slice(0,50),to:x[2].slice(0,50),time:x[3].replace('h',':'),price,seats,driver:dp,active:true};save();
    await reply('SHUTTLE #'+id+' added: '+x[0]+', '+x[1]+' to '+x[2]+' at '+x[3]+', R'+price+', '+seats+' seats, driver '+DB.drivers[dp].name+'\nIt posts every Monday to Friday after 03:00.'+(featOn('SHUTTLE')?'':'\nFEATURE SHUTTLE is OFF. Turn on: FEATURE SHUTTLE ON'));return true;}
  if(upper==='SHUTTLES'){const l=Object.values(DB.shuttles||{});await reply(l.length?'SHUTTLES\n'+l.map(h=>'#'+h.id+' '+(h.active?'':'(paused) ')+h.name+': '+h.from+' to '+h.to+' '+h.time+' R'+h.price+' '+h.seats+' seats, '+(DB.drivers[h.driver]?DB.drivers[h.driver].name:h.driver)).join('\n')+'\n\nSHUTTLEDEL id | SHUTTLEPAUSE id':'No shuttles yet. SHUTTLEADD name, from, to, time, price, seats, driver number');return true;}
  if(cmd==='SHUTTLEDEL'||cmd==='SHUTTLEPAUSE'){const h=(DB.shuttles||{})[args[0]];if(!h){await reply('Use: '+cmd+' 1');return true;}
    if(cmd==='SHUTTLEDEL'){delete DB.shuttles[args[0]];await reply('Shuttle removed.');}else{h.active=!h.active;await reply('Shuttle '+(h.active?'resumed':'paused'));}save();return true;}
  if(upper==='RETURNLOADS'){const l=Object.values(DB.returns||{}).filter(r=>['OPEN','BOOKED'].includes(r.status));await reply(l.length?'RETURN LOADS\n'+l.map(r=>'#'+r.id+' '+r.status+' '+r.from+' to '+r.to+' '+r.when+' R'+r.price).join('\n'):'No return loads.');return true;}
  if(cmd==='NEWSERVICE'){const x=arg.split(',').map(v=>v.trim());const k=(x[0]||'').toUpperCase();const nm=x[1]||'';const pr=(x[2]===undefined||x[2]==='')?0:parseAmt(x[2]);
    if(!/^[A-Z0-9]{4,12}$/.test(k)||RESERVED.includes(k)||!nm||(x[2]&&x[2]!=='0'&&!pr)){await reply('Add a brand new service with no coding.\nUse: NEWSERVICE KEYWORD, Display name, price, description\nExample: NEWSERVICE TOWTRUCK, Tow truck, 0, We tow your car\nKeyword: 4 to 12 letters or numbers, one word, not a command. Price 0 = agreed with the driver.\nThen give drivers the job: SERVICE 0821234567 TOWTRUCK (or they send SERVICES TOWTRUCK).');return true;}
    DB.custom=DB.custom||{};if(!DB.custom[k]&&Object.keys(DB.custom).length>=30){await reply('Maximum 30 custom services.');return true;}
    DB.custom[k]={name:nm.slice(0,40),price:pr,desc:x.slice(3).join(', ').slice(0,120)};audit(phone,'NEWSERVICE '+k);save();
    await reply('Service added: '+k+' = '+nm+(pr?' R'+pr:' (price agreed)')+'\nRiders send '+k+' to book it, and it shows in CATALOGUE.\nDrivers need: SERVICES '+k);return true;}
  if(cmd==='DELSERVICE'){const k=String(args[0]||'').toUpperCase();if(!DB.custom||!DB.custom[k]){await reply('Use: DELSERVICE KEYWORD');return true;}delete DB.custom[k];audit(phone,'DELSERVICE '+k);save();await reply(k+' removed.');return true;}
  if(upper==='SERVICELIST'){const l=Object.entries(DB.custom||{});await reply(l.length?'YOUR CUSTOM SERVICES\n'+l.map(([k,v])=>k+': '+v.name+(v.price?' R'+v.price:' (price agreed)')+(v.desc?' - '+v.desc:'')).join('\n')+'\n\nNEWSERVICE / DELSERVICE KEYWORD':'No custom services yet.\nNEWSERVICE TOWTRUCK, Tow truck, 0, We tow your car');return true;}
  if(cmd==='QTYPEADD'){const a=arg.trim().slice(0,60);if(a.length<4){await reply('Use: QTYPEADD Name of a quote type\nExample: QTYPEADD Film crew transport\nNow '+qtypes().length+' types. QTYPEDEL number removes one you added.');return true;}DB.qtypeExtra=DB.qtypeExtra||[];if(qtypes().length>=30){await reply('Maximum 30 types.');return true;}DB.qtypeExtra.push(a);save();await reply('Quote type '+qtypes().length+' added: '+a);return true;}
  if(cmd==='QTYPEDEL'){const n=parseInt(args[0])-QTYPES.length-1;if(!(n>=0&&n<(DB.qtypeExtra||[]).length)){await reply('Use: QTYPEDEL number (only types you added, number from the QUOTE list)');return true;}const r=DB.qtypeExtra.splice(n,1);save();await reply('Removed: '+r[0]);return true;}
  if(cmd==='CLEARFEE'){const n=normPhone(args[0]||'');if(!DB.users[n]){await reply('Use: CLEARFEE 0821234567');return true;}getUser(n).owes=0;save();await reply('Fee cleared for '+n);await notifyPhone(n,'Thank you. Your fee is cleared. You can book again.').catch(()=>{});return true;}
  if(upper==='TICKETS'){const l=(DB.complaints||[]).filter(x=>x.id&&x.status==='OPEN').slice(-10);await reply(l.length?'OPEN TICKETS\n'+l.map(x=>'#'+x.id+' '+x.type+' '+x.phone+'\n'+x.msg).join('\n\n')+'\n\nRESOLVE id your reply':'No open tickets.');return true;}
  if(cmd==='RESOLVE'){const c0=(DB.complaints||[]).find(x=>String(x.id)===String(args[0]));const txt=args.slice(1).join(' ');if(!c0||txt.length<2){await reply('Use: RESOLVE 3 your reply to the person');return true;}c0.status='DONE';c0.answer=txt.slice(0,300);save();await notifyPhone(c0.phone,'Ticket #'+c0.id+' answer: '+c0.answer).catch(()=>{});await reply('Ticket #'+c0.id+' closed and the person was told.');return true;}
  if(upper==='EXPIRING'){const out=[];for(const [p,d] of Object.entries(DB.drivers)){if(!d||!d.exp)continue;for(const [k,dt] of Object.entries(d.exp)){const dl=daysLeft(dt);if(dl<=30)out.push([dl,d.name+' '+p+' '+k+' '+dt+(dl<0?' EXPIRED':' ('+dl+' days)')]);}}
    out.sort((a,b)=>a[0]-b[0]);await reply(out.length?'DOCUMENTS EXPIRING (30 days)\n'+out.map(x=>x[1]).join('\n'):'Nothing expiring in 30 days. (Drivers add dates with EXPIRY LICENCE 2027-03-01)');return true;}
  if(cmd==='DRIVERINFO'){const n=resolveDriver(args[0]||'');if(!n){await reply('Use: DRIVERINFO 0821234567');return true;}const dd=DB.drivers[n];const o=dd.offers||0,a=dd.accepts||0;
    await reply('DRIVER '+dd.name+' '+n+'\n'+dd.car+' '+dd.plate+' ('+(dd.area||'')+')\nStatus '+dd.status+(dd.approved?'':' NOT APPROVED')+(dd.suspended?' SUSPENDED':'')+'\nTier '+tierOf(dd)+' rating '+ratingText(dd)+' trips '+(dd.trips||0)+'\nAcceptance '+(o?Math.round(a/o*100)+'% ('+a+'/'+o+')':'n/a')+'\nWallet '+WAL(dd.wallet||0)+' plan '+(dd.plan==='DAILY'?'DAILY':'COMM')+'\nServices '+((dd.services||[]).join(', ')||'none')+' gender '+(dd.gender||'?')+'\nDocs '+docSummary(dd)+'\nExpiry '+(Object.entries(dd.exp||{}).map(([a,b])=>a+' '+b).join(', ')||'none saved')+badge(dd));return true;}
  if(cmd==='BADGE'){const n=resolveDriver(args[0]||'');const K=['VETTED','INSPECTED','INSURED','TRAINED','ASSIST','WHEELCHAIR','CHILDSEAT','AIRCON','FIRSTAID'];const b=String(args[1]||'').toUpperCase();
    if(!n||!K.includes(b)){await reply('Use: BADGE 0821234567 VETTED\nBadges: '+K.join(', ')+'\nSend the same command again to remove it.');return true;}
    const dd=DB.drivers[n];dd.badges=dd.badges||[];const i=dd.badges.indexOf(b);if(i>=0)dd.badges.splice(i,1);else dd.badges.push(b);save();await reply(dd.name+' badges: '+(dd.badges.join(', ')||'none'));return true;}
  if(cmd==='REASSIGN'){const t=DB.trips[args[0]];if(!t||!['ACCEPTED','ARRIVED'].includes(t.status)){await reply('Use: REASSIGN trip-number (only before the trip starts)');return true;}
    const old=t.driver;const od=DB.drivers[old];t.excluded=(t.excluded||[]).concat(old);t.status='WAITING';t.driver='';t.current='';t.offered=[];t.noticed=false;if(od)od.status=drvFree(od);save();
    await notifyPhone(old,'Trip #'+t.id+' was taken off you by the owner.').catch(()=>{});await sendJid(t.riderJid,'We are finding you another driver for trip #'+t.id+'. Sorry for the change.').catch(()=>{});
    await reply('Trip #'+t.id+' reassigned. Finding a new driver.');await dispatch(t.id);return true;}
  if(cmd==='FAQSET'){const a=arg.trim();if(a.toUpperCase()==='OFF'){DB.faq='';save();await reply('FAQ reset to default.');return true;}if(a.length<10){await reply('Use: FAQSET your full FAQ text (riders get it with FAQ)\nFAQSET OFF = default');return true;}DB.faq=a.slice(0,1200);save();await reply('FAQ saved.');return true;}
  if(cmd==='QUEST'){const tr=parseInt(args[0]),b=parseAmt(args[1]);
    if(!(tr>=2&&tr<=50)||!b||b>1000){const Q=DB.quest||{trips:10,bonus:100};await reply('QUEST is '+(featOn('QUEST')?'ON':'OFF')+': R'+Q.bonus+' for '+Q.trips+' trips in one day.\nUse: QUEST 10 100 (trips, rand)\nTurn on: FEATURE QUEST ON');return true;}
    DB.quest={trips:tr,bonus:b};audit(phone,'QUEST '+tr+' '+b);save();await reply('Quest set: R'+b+' for '+tr+' trips a day. FEATURE QUEST ON to start.');return true;}
  if(upper==='LEADERS'){await reply(leadersText(''));return true;}
  if(cmd==='STREAK'){const dd=parseInt(args[0]),b=parseAmt(args[1]);
    if(!(dd>=2&&dd<=30)||!b||b>500){const S=DB.streak||{days:5,bonus:50};await reply('STREAK bonus is '+(featOn('STREAK')?'ON':'OFF')+': R'+S.bonus+' for every '+S.days+' days online in a row.\nUse: STREAK 5 50 (days, rand)\nTurn on: FEATURE STREAK ON');return true;}
    DB.streak={days:dd,bonus:b};audit(phone,'STREAK '+dd+' '+b);save();await reply('Streak set: R'+b+' every '+dd+' days. FEATURE STREAK ON to start.');return true;}
  if(cmd==='FLASH'){const a=String(args[0]||'').toUpperCase();
    if(a==='OFF'){DB.flash=null;save();await reply('Flash promo ended.');return true;}
    const amt=parseAmt(args[0]),mins=parseInt(args[1])||60;if(!amt||amt>100||mins<5||mins>1440){await reply('Use: FLASH 10 120 (R10 off every ride for 120 minutes)\nFLASH OFF'+(DB.flash&&DB.flash.until>Date.now()?'\nActive: R'+DB.flash.amt+' off':''));return true;}
    DB.flash={amt,until:Date.now()+mins*60000};audit(phone,'FLASH '+amt+' '+mins);save();await reply('Flash promo: R'+amt+' off for '+mins+' minutes. Riders see it when they send Hi.\nTell everyone: BROADCAST RIDERS R'+amt+' off rides for the next '+mins+' minutes!');return true;}
  if(upper==='SOURCES'){const m={};Object.entries(DB.users).forEach(([p,u])=>{if(!u.source)return;const e=m[u.source]=m[u.source]||{u:0,t:0};e.u++;});
    Object.values(DB.trips).filter(t=>t.status==='COMPLETED').forEach(t=>{const u=DB.users[t.rider];if(u&&u.source&&m[u.source])m[u.source].t++;});
    const l=Object.entries(m).sort((a,b)=>b[1].u-a[1].u);
    await reply(l.length?'WHERE USERS CAME FROM\n'+l.map(([k,e])=>'#'+k+': '+e.u+' new riders, '+e.t+' completed rides').join('\n')+'\n\nMake a link with: Hi #FB1  (any tag, e.g. #radio, #poster1)':'No tracked sources yet.\nUse links like https://wa.me/'+normPhone(BOOKING_NUMBER)+'?text='+encodeURIComponent('Hi #FB1')+' in Facebook ads and posters.');return true;}
  if(cmd==='STUDENTOK'){const n=normPhone(args[0]||'');if(!DB.users[n]){await reply('Use: STUDENTOK 0821234567');return true;}const u=getUser(n);u.student=true;u.studentPending=false;save();await reply('Student discount on for '+n);await notifyPhone(n,'Your student discount is active: '+DB.prices.studentPct+'% off rides.').catch(()=>{});return true;}
  if(upper==='QUOTES'){const l=Object.values(DB.quotes||{}).filter(q=>['OPEN','QUOTED','ACCEPTED'].includes(q.status)).slice(-10);
    await reply(l.length?'QUOTE REQUESTS\n'+l.map(q=>'#'+q.id+' '+q.status+' '+q.type+'\n'+q.rider+' '+q.when+'\n'+q.details).join('\n\n')+'\n\nQUOTEREPLY id text | QUOTEDONE id':'No open quote requests.');return true;}
  if(cmd==='QUOTEREPLY'){const q=(DB.quotes||{})[args[0]];const txt=args.slice(1).join(' ');if(!q||txt.length<3){await reply('Use: QUOTEREPLY 1 Funeral Saturday: R1800 for bakkie and two cars');return true;}
    q.status='QUOTED';q.reply=txt;save();await sendJid(q.jid,'MONTHELE RIDES QUOTE #'+q.id+'\n'+q.type+', '+q.when+'\n'+txt+'\n\nTo accept send: ACCEPTQUOTE '+q.id);await reply('Quote sent.');return true;}
  if(cmd==='QUOTEDONE'){const q=(DB.quotes||{})[args[0]];if(!q){await reply('Use: QUOTEDONE 1');return true;}q.status='DONE';save();await reply('Quote #'+q.id+' closed.');return true;}
  if(upper==='DEMAND'){const since=Date.now()-7*86400000;const L=Object.values(DB.trips).filter(t=>(t.created||0)>since);
    const top=(list,f,n)=>{const m={};list.forEach(t=>{const k=f(t);if(k)m[k]=(m[k]||0)+1;});return Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,n).map(([k,v])=>k+' '+v).join('\n')||'none';};
    const nd=L.filter(t=>t.status==='NO_DRIVER'||t.noDriverAt);const cx=L.filter(t=>/CANCEL/.test(t.status)).length,done=L.filter(t=>t.status==='COMPLETED').length;
    const se=Object.entries(DB.searches||{}).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([k,v])=>k+' '+v).join('\n')||'none';
    await reply('DEMAND LAST 7 DAYS\nRequests '+L.length+', done '+done+', cancelled '+cx+', no driver '+nd.length+'\nBusiest hours: '+top(L,t=>sast(t.created).h+':00',3).replace(/\n/g,', ')+'\nServices: '+top(L,t=>t.svc||'RIDE',8).replace(/\n/g,', ')+'\n\nTOP PICKUPS\n'+top(L,t=>t.svc?'':t.from,8)+'\n\nTOP DESTINATIONS\n'+top(L,t=>t.svc?'':t.to,8)+'\n\nNO DRIVER (need more drivers)\n'+top(nd,t=>t.from,5)+'\n\nPRICE CHECKS\n'+se);return true;}
  if(upper==='TOPDRIVERS'){const x=sast();const start=Date.UTC(x.y,x.mo,1,-2);const m={};
    Object.values(DB.trips).filter(t=>t.status==='COMPLETED'&&(t.doneAt||0)>=start&&t.driver).forEach(t=>{const e=m[t.driver]=m[t.driver]||{n:0,f:0};e.n++;e.f+=t.price||0;});
    const l=Object.entries(m).sort((a,b)=>b[1].n-a[1].n).slice(0,10);
    await reply(l.length?'TOP DRIVERS THIS MONTH\n'+l.map(([p,e],i)=>(i+1)+'. '+(DB.drivers[p]?DB.drivers[p].name:p)+' '+e.n+' trips R'+Math.round(e.f)+' rating '+(DB.drivers[p]?ratingText(DB.drivers[p]):'')).join('\n')+'\n\nTip: reward the top driver with airtime and post it to riders (BROADCAST RIDERS).':'No completed trips this month yet.');return true;}
  if(cmd==='AGENT'){const n=normPhone(args[0]||'');if(!/^27\d{9}$/.test(n)){await reply('Use: AGENT 0821234567 Shop name\n(Shops that book for customers earn R'+DB.prices.agentFee+' per ride)');return true;}
    const code='A'+n.slice(-4);DB.agents=DB.agents||{};if(DB.agents[code]&&DB.agents[code].phone!==n){await reply('Code clash. Use another number.');return true;}
    DB.agents[code]=DB.agents[code]||{phone:n,name:cleanName(args.slice(1).join(' ')||'Shop'),trips:0,owed:0,paid:0};save();
    const link='https://wa.me/'+normPhone(BOOKING_NUMBER)+'?text='+encodeURIComponent('Hi '+code);
    await reply('AGENT '+DB.agents[code].name+' code '+code+'\nPoster link (make a QR): '+link);await notifyPhone(n,'You are now a Monthele Rides agent. Customers who book with your link earn you R'+DB.prices.agentFee+' per ride (their first 10 rides). Send MYAGENT for your stats.').catch(()=>{});return true;}
  if(upper==='AGENTS'){const l=Object.entries(DB.agents||{});await reply(l.length?'AGENTS\n'+l.map(([k,a])=>k+' '+a.name+' '+a.phone+'\nRides '+a.trips+' owed R'+a.owed+' paid R'+a.paid).join('\n')+'\n\nAGENTPAID 0821234567 amount':'No agents yet. Use: AGENT 0821234567 Shop name');return true;}
  if(cmd==='AGENTPAID'){const n=normPhone(args[0]||'');const e=Object.entries(DB.agents||{}).find(([k,a])=>a.phone===n);const amt=parseAmt(args[1]);if(!e||!amt){await reply('Use: AGENTPAID 0821234567 25');return true;}
    e[1].owed=round2(Math.max(0,e[1].owed-amt));e[1].paid=round2(e[1].paid+amt);audit(phone,'AGENTPAID '+n+' '+amt);save();await reply('Recorded R'+amt+' paid to '+e[1].name+'. Still owed R'+e[1].owed);return true;}
  if(cmd==='GENDEROK'){const n=resolveDriver(args[0]||'');if(!n||!DB.drivers[n].genderPending){await reply('Use: GENDEROK 0821234567 (driver must have asked)');return true;}DB.drivers[n].gender=DB.drivers[n].genderPending;DB.drivers[n].genderPending='';save();await reply('Confirmed '+DB.drivers[n].name+' as woman driver.');await notifyPhone(n,'You are now listed for women-only rides.').catch(()=>{});return true;}
  if(cmd==='VERIFYOK'){const n=normPhone(args[0]||'');if(!DB.users[n]){await reply('Use: VERIFYOK 0821234567');return true;}const u=getUser(n);u.verified=true;u.verifyPending=false;save();await reply('Verified '+n);await notifyPhone(n,'You are verified. Drivers will see "Rider ID verified".').catch(()=>{});return true;}
  if(cmd==='DAILYFEE'){const a=parseAmt(args[0]);if(!a||a>500){await reply('Use: DAILYFEE 50 (now R'+(DB.prices.dailyFee||50)+')');return true;}DB.prices.dailyFee=a;save();await reply('Daily fee R'+a);return true;}
  if(cmd==='PLAN'&&args[0]&&/^\d{9,}$/.test(args[0].replace(/\D/g,''))&&args[1]){const n=resolveDriver(args[0]);if(!n){await reply('Driver not found');return true;}const a=args[1].toUpperCase()==='DAILY'?'DAILY':'COMM';DB.drivers[n].plan=a;DB.drivers[n].planAt=Date.now();save();await reply(DB.drivers[n].name+' plan '+a);return true;}
  if(upper==='QR'){const n=normPhone(BOOKING_NUMBER);const L=t=>'https://wa.me/'+n+'?text='+encodeURIComponent(t);
    await reply('QR LINKS (put each in any QR generator)\nRide: '+L('Hi')+'\nHaul: '+L('HAUL')+'\nParcel: '+L('PARCEL')+'\nLong distance: '+L('LONG')+'\nSeats: '+L('SEATS')+'\nAd or poster with tracking: '+L('Hi #FB1')+'  (change FB1 to any tag, see SOURCES)'+'\nDriver join: '+L('DRIVER'));return true;}
  if(cmd==='DOCS'){const n=resolveDriver(args[0]||'');if(!n){await reply('Use: DOCS 0821234567');return true;}const dd=DB.drivers[n];let out='DOCS '+dd.name+'\n'+docSummary(dd);for(const k of DOC_STEPS.map(x=>x[0])){const x=(dd.docs||{})[k];if(x&&x.path){const u=await docLink(x.path);if(u)out+='\n'+k.toUpperCase()+': '+u;}}await reply(out+'\n(Links work for 1 hour. Photos are also in this chat.)');return true;}
  if(cmd==='SERVICE'){const n=normPhone(args[0]);const dv=DB.drivers[n];if(!dv){await reply('Use: SERVICE 0821234567 HAUL PARCEL LONG (or NONE)');return true;}
    dv.services=args.slice(1).map(x=>x.toUpperCase()).filter(x=>['HAUL','PARCEL','LONG','HIRE','RESCUE','DRIVECAR'].concat(Object.keys(DB.custom||{})).includes(x));save();await reply(dv.name+' extra jobs: '+(dv.services.join(', ')||'none'));return true;}
  if(lower==='pending'){const a=Object.entries(DB.drivers).filter(([p,d])=>d.name&&!d.approved);await reply('WAITING FOR APPROVAL '+a.length+'\n'+(a.map(([p,d])=>d.name+' '+d.car+' '+d.plate+'\nDocs: '+docSummary(d)+'\nAPPROVE '+p).join('\n\n')||'None'));return true;}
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
  if(cmd==='PRICE'){if(!args.length)args.push('?');
    const P=DB.prices,map={BASE:'base',KM:'km',MIN:'min',SHARED:'sharedMin',SHAREDDIV:'sharedDiv',NIGHT:'night',COMMISSION:'commission',GROUP:'group',VIP:'vip',ZOOM:'zoom',CAP:'busyCap',HAULBASE:'haulBase',HELPER:'helper',PARCELDOC:'parcelDoc',PARCELSMALL:'parcelSmall',PARCELBIG:'parcelBig',HIREHOUR:'hireHour',RESCUEJUMP:'rescueJump',RESCUEFUEL:'rescueFuel',RESCUETYRE:'rescueTyre',AGENTFEE:'agentFee',STUDENTPCT:'studentPct',DRIVECAR:'driveCar',OFFPEAKPCT:'offpeakPct',SIGNUPBONUS:'signupBonus',BIRTHDAYPTS:'birthdayPts',CANCELFEE:'cancelFee',STAMPEVERY:'stampEvery',STAMPCREDIT:'stampCredit',DISCOUNTSUBSIDY:'discountSubsidy',DAILYFEE:'dailyFee',STOPFEE:'stopFee',NOSHOWMIN:'noshowMin'};
    const k=map[(args[0]||'').toUpperCase()];const v=parseFloat(String(args[1]||'').replace(',','.'));
    const zeroOk=['dailyFee','stopFee','commission','offpeakPct','signupBonus','cancelFee','discountSubsidy'].includes(k);if(!k||!isFinite(v)||v<0||(v===0&&!zeroOk)||v>100000){await reply('Use PRICE then a name and number:\nRIDES: BASE 20 | KM 6.25 | MIN 50 | SHARED 35 | SHAREDDIV 3 | NIGHT 1.2 | CAP 1.3 | GROUP 1.22 | VIP 1.55 | ZOOM 0.8 | STOPFEE 10\nHAUL: HAULBASE 380 | HELPER 80\nPARCEL: PARCELDOC 50 | PARCELSMALL 70 | PARCELBIG 100\nHIRE: HIREHOUR 250 | DRIVE MY CAR: DRIVECAR 150\nROADSIDE: RESCUEJUMP 150 | RESCUEFUEL 100 | RESCUETYRE 150\nAGENT: AGENTFEE 5\nFEES: CANCELFEE 20 (rider no-show or late cancel) | DISCOUNTSUBSIDY 100 (% of discounts you cover for drivers) | STAMPEVERY 10 | STAMPCREDIT 30\nMIDDAY DISCOUNT %: OFFPEAKPCT 10 (10:00-14:00) | DRIVER SIGN-UP BONUS: SIGNUPBONUS 50 | BIRTHDAYPTS 50\nSTUDENT discount %: STUDENTPCT 10\nMONEY: COMMISSION 15 | DAILYFEE 50 | NOSHOWMIN 5');return true;}
    const nv=k==='commission'?(v>1?v/100:v):v;if(k==='commission'&&nv>0.4){await reply('Commission too high');return true;}
    const old=P[k];P[k]=nv;audit(phone,'PRICE '+k+' '+old+' -> '+nv);save();
    await reply('PRICE '+k+' '+old+' -> '+nv+'\nNew bookings use it. Old bookings keep old price.\n16km private now R'+calcFare(16,'SOLO',false,Date.UTC(2026,0,5,10)).fare);return true;}
  if(lower==='price list'||lower==='prices'){const P=DB.prices;await reply('PRICES\nRIDES\nBase R'+P.base+' per km R'+P.km+' min R'+P.min+'\nShared min R'+P.sharedMin+' (private/'+P.sharedDiv+')\nNight x'+P.night+' cap x'+P.busyCap+'\nGroup x'+P.group+' VIP x'+P.vip+' ZOOM x'+P.zoom+'\nExtra stop R'+P.stopFee+'  No-show wait '+P.noshowMin+' min\n\nHAUL base R'+P.haulBase+' + R'+P.helper+' per helper\nPARCEL docs R'+P.parcelDoc+' small R'+P.parcelSmall+' big R'+P.parcelBig+'\nHIRE R'+P.hireHour+' per hour\nDRIVE MY CAR R'+P.driveCar+'\nROADSIDE jumpstart R'+P.rescueJump+' fuel R'+P.rescueFuel+' tyre R'+P.rescueTyre+'\nAgent fee R'+P.agentFee+' per ride\n\nCommission '+Math.round(P.commission*100)+'%  Daily plan R'+P.dailyFee+'\n\nChange any: PRICE NAME number (send PRICE to see names)');return true;}
  if(lower==='backup'||lower==='status'){
    let ok=false;if(lower==='backup'){flush();backupLocal();authDirty=true;ok=await cloudPush(true);await authPush();}
    const ago=t=>t?Math.round((Date.now()-t)/60000)+' min ago':'never';
    await reply('STATUS\nWhatsApp '+(isConnected?'connected':'OFFLINE')+'\nSupabase '+(CLOUD?(cloudState.ok?'OK':'ERROR '+cloudState.err):'NOT SET')+'\nDB sync '+ago(cloudState.last)+'\nSession sync '+ago(cloudState.authLast)+'\nUsers '+Object.keys(DB.users).length+' Drivers '+Object.keys(DB.drivers).length+' Trips '+Object.keys(DB.trips).length+(lower==='backup'?'\nBackup '+(ok?'DONE':'FAILED'):''));return true;}
  if(lower==='drivers'){let s='DRIVERS\n';for(const [p,d] of Object.entries(DB.drivers)){if(!d.name)continue;s+=(d.approved?'Approved ':'Pending ')+d.name+' '+p+' '+d.status+' '+WAL(d.wallet)+(d.blocked?' BLOCKED':'')+(d.suspended?' SUSPENDED':'')+'\n';}await reply(s);return true;}
  if(lower==='dash'){
    const tr=Object.values(DB.trips),today=dayKey();const done=tr.filter(t=>t.status==='COMPLETED');const td=done.filter(t=>t.doneAt&&dayKey(t.doneAt)===today);
    const ds=Object.values(DB.drivers).filter(d=>d.name);const owed=ds.reduce((a,d)=>a+debtOf(d),0);
    await reply('DASH\nTrips '+tr.length+' Active '+tr.filter(t=>['WAITING','ACCEPTED','ARRIVED','ON_TRIP'].includes(t.status)).length+' Scheduled '+tr.filter(t=>t.status==='SCHEDULED').length+'\nDone today '+td.length+' ('+R(td.reduce((a,t)=>a+t.price,0))+')\nYour income R'+round2(DB.ledger.ownerTotal)+' Received '+R(DB.ledger.received)+' Owed to you '+R(owed)+'\nDrivers '+ds.length+' Online '+ds.filter(d=>d.status==='ONLINE').length+' Busy '+ds.filter(d=>d.status==='BUSY').length+' Blocked '+ds.filter(d=>d.blocked).length+'\nRiders '+Object.keys(DB.users).length+' Places '+PLACES.length);return true;}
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
    if(cmd==='APPROVE'){d.approved=true;d.suspended=false;if(!d.bonusPaid&&DB.prices.signupBonus>0){d.bonusPaid=true;d.wallet=round2((d.wallet||0)+DB.prices.signupBonus);DB.ledger.ownerTotal=round2(DB.ledger.ownerTotal-DB.prices.signupBonus);pushLedger({type:'BONUS',driver:c,trip:'SIGNUP',amount:DB.prices.signupBonus,fare:0});}}else if(cmd==='SUSPEND'){d.suspended=true;d.status='OFFLINE';}else d.suspended=false;
    audit(phone,cmd+' '+c);save();await reply(cmd+' '+d.name+(cmd==='APPROVE'?'\nDocs: '+docSummary(d):''));await notifyPhone(c,cmd==='APPROVE'?'You are approved. Type ONLINE, then send your live location. Type HELP DRIVER for all commands.':cmd==='SUSPEND'?'Your account is suspended. Call '+BOOKING_NUMBER:'Suspension lifted.');return true;}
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
    s.ev.on('call',async calls=>{try{if(myGen!==gen)return;global.__callSeen=global.__callSeen||new Map();
      for(const cl of (calls||[])){if(cl.status!=='offer'||cl.isGroup)continue;const jid=cl.chatId||cl.from;const last=global.__callSeen.get(jid)||0;
        try{await s.rejectCall(cl.id,cl.from);}catch(e){}
        if(Date.now()-last<600000)continue;global.__callSeen.set(jid,Date.now());
        const ph=String(jid).split('@')[0].split(':')[0];
        await sendJid(jid,'Monthele Rides: we saw your call. We work on WhatsApp, so you only need a little data.\nReply Hi to book a ride.\nPRICE Marishane to Polokwane = price check\nSupport '+BOOKING_NUMBER);
        await notifyOwner('MISSED CALL from '+ph+(String(jid).endsWith('@lid')?' (hidden number)':'')+'. They were sent a WhatsApp welcome. You can call back if needed.');}
    }catch(e){log('call',e&&e.message);}});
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
