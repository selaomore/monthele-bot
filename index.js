// MONTHELE RIDES v6.0 FINAL
// Solo Group Parcel VIP Split Zoom + Counter Share Report Lost Note Return Stop Access Points Ref
const express=require('express');const QRCode=require('qrcode');
const {default:makeWASocket,useMultiFileAuthState,DisconnectReason,fetchLatestBaileysVersion}=require('@whiskeysockets/baileys');
const pino=require('pino');const fs=require('fs');const path=require('path');
const app=express();app.use(express.json());const PORT=process.env.PORT||3000;
let lastQR='',lastCode='',isConnected=false,sock=null,isStarting=false;
const PAIR_NUMBER='27650279030',OWNER='27799688463',BOOKING_NUMBER='0650279030';
const EMAIL='selaomore@gmail.com',PAYSHAP='0799688463',EMERGENCY='112',SLOGAN='Stay The Course';
const PAYOUT_DAY='Friday 18:00',COMMISSION=0.20,AUTH='auth_both',DB_PATH=path.join(__dirname,'db.json');
const PROMOS={'MONTHELE10':0.10,'FIRST':15,'SAVER20':0.20};
app.get('/',(r,s)=>s.send('✅ Monthele Rides LIVE - 0650279030'));
app.get('/health',(r,s)=>s.json({status:'ok',connected:isConnected}));
app.get('/qr',async(r,s)=>{if(isConnected)return s.send('<h1>✅ ALREADY LINKED - Bot is LIVE!</h1><p>Send Hi to 0650279030</p>');if(!lastQR&&!lastCode)return s.send('<h2>Generating QR + Code...</h2><script>setTimeout(()=>location.reload(),4000)</script>');let h='';if(lastQR){try{h=`<h2>OPTION 1: SCAN QR</h2><img src="${await QRCode.toDataURL(lastQR)}" style="width:300px;height:300px"/>`;}catch{}}s.send(`${h}<hr><h2>OPTION 2: PAIRING CODE</h2><h1 style="font-size:55px;letter-spacing:6px">${lastCode||'...'}</h1><p>0650279030</p><script>setTimeout(()=>location.reload(),20000)</script>`);});
app.listen(PORT,()=>console.log('🚕 Monthele on '+PORT));
function getSurge(){const h=new Date().getHours(),d=new Date().getDay();if((h>=6&&h<9)||(h>=16&&h<19))return 1.2;if(d===5&&h>=20)return 1.3;if(h>=22||h<5)return 1.15;return 1;}
function calcFare(km,type,opts={}){let b=Math.max(20,20+km*9);if(type==='GROUP')b*=1.3;if(type==='VIP')b*=1.8;if(type==='ZOOM')b*=0.6;if(type==='PARCEL')b*=0.8;if(opts.shared)b*=0.6;const s=getSurge();b*=s;return{fare:Math.round(b),surge:s};}
let PLACES=[];try{const p=path.join(__dirname,'places.csv');if(fs.existsSync(p))for(const l of fs.readFileSync(p,'utf8').split('\n').slice(1)){const a=l.split(',');if(a.length>=3&&!isNaN(parseFloat(a[1])))PLACES.push({name:a[0].trim(),lat:parseFloat(a[1]),lon:parseFloat(a[2])});}}catch(e){}
function findPlace(t){if(!t)return null;const s=t.toLowerCase().trim();return PLACES.find(x=>x.name.toLowerCase()===s)||PLACES.find(x=>x.name.toLowerCase().includes(s)||s.includes(x.name.toLowerCase()))||null;}
function haversine(a,b){const R=6371,dLat=(b.lat-a.lat)*Math.PI/180,dLon=(b.lon-a.lon)*Math.PI/180,x=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(x));}
let DB={users:{},drivers:{},trips:{},ledger:{ownerTotal:0},nextTripId:1000};
try{if(fs.existsSync(DB_PATH))DB={...DB,...JSON.parse(fs.readFileSync(DB_PATH,'utf8'))};}catch(e){}
function save(){try{fs.writeFileSync(DB_PATH,JSON.stringify(DB,null,2));}catch(e){}}
function getUser(p){if(!DB.users[p])DB.users[p]={trips:0,points:0,ratingPending:false,lastMsg:0,lastTrip:'',lastFrom:'',lastTo:''};return DB.users[p];}
function getDriver(p){if(!DB.drivers[p])DB.drivers[p]={name:'',plate:'',car:'',area:'',status:'OFFLINE',wallet:0,trips:0,approved:false,suspended:false,jid:''};return DB.drivers[p];}
let clients={};
async function startBot(){if(isStarting)return;isStarting=true;try{
const {state,saveCreds}=await useMultiFileAuthState(AUTH);const {version}=await fetchLatestBaileysVersion();
sock=makeWASocket({version,logger:pino({level:'silent'}),printQRInTerminal:false,auth:state,browser:['Monthele Rides','Chrome','1.0'],syncFullHistory:false});
sock.ev.on('creds.update',saveCreds);
const timer=setInterval(async()=>{if(isConnected){clearInterval(timer);return;}try{if(sock&&!state.creds.registered)lastCode=await sock.requestPairingCode(PAIR_NUMBER);}catch(e){}},25000);
sock.ev.on('connection.update',async u=>{const{connection,lastDisconnect,qr}=u;console.log('Connection:',connection);
if(qr){lastQR=qr;try{if(!state.creds.registered)lastCode=await sock.requestPairingCode(PAIR_NUMBER);}catch(e){}}
if(connection==='open'){isConnected=true;lastQR='';lastCode='';clearInterval(timer);console.log('=== ✅ CONNECTED ===');isStarting=false;}
if(connection==='close'){isConnected=false;const c=lastDisconnect?.error?.output?.statusCode;console.log('Closed:',c);isStarting=false;clearInterval(timer);if(c===DisconnectReason.loggedOut)try{fs.rmSync(AUTH,{recursive:true,force:true});}catch{}setTimeout(startBot,5000);}});
sock.ev.on('messages.upsert',async({messages,type})=>{if(type!=='notify')return;
for(const m of messages){try{
if(!m.message||m.key.fromMe)continue;const from=m.key.remoteJid;if(!from||from.endsWith('@g.us')||from==='status@broadcast')continue;
if(!from.endsWith('@s.whatsapp.net')&&!from.endsWith('@lid'))continue;
const phone=(m.key.remoteJidAlt||from).split('@')[0];
const msg=m.message.ephemeralMessage?.message||m.message;
const loc=msg.locationMessage,liveLoc=msg.liveLocationMessage;
let text=(msg.conversation||msg.extendedTextMessage?.text||'').trim();
console.log('MSG:',from,phone,text);
const lower=text.toLowerCase(),upper=text.toUpperCase();
const user=getUser(phone),driver=getDriver(phone);driver.jid=from;
const now=Date.now();if(now-(user.lastMsg||0)<800)continue;user.lastMsg=now;save();
const send=t=>sock.sendMessage(from,{text:t});
const myTrip=()=>DB.trips[user.lastTrip];

if(upper==='SOS'){await send(`🚨 SOS\nCall ${EMERGENCY}\nSupport ${BOOKING_NUMBER}`);await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`🚨 SOS from ${phone}`});continue;}
if(lower==='support'||lower==='contact'){await send(`📞 SUPPORT\n${BOOKING_NUMBER}\nOwner ${PAYSHAP}\n${EMAIL}`);continue;}
if(upper==='POINTS'){await send(`⭐ Points ${user.points||0}\nTrips ${user.trips}\nEvery 50th trip FREE`);continue;}
if(upper==='REF'){await send(`🎁 Your referral code: REF${phone.slice(-4)}\nFriend types PROMO REF${phone.slice(-4)} for R20 off`);continue;}
if(upper==='SHARE'){const t=myTrip();if(!t){await send('No trip to share. Type Hi');continue;}const d=t.driver?DB.drivers[t.driver]:null;await send(`🔒 SHARE THIS TRIP\nMonthele Rides #${t.id}\n${t.from} → ${t.to}\nR${t.price} Code ${t.code}\nDriver ${d?d.name+' '+d.car+' '+d.plate:'finding driver'}\nStatus ${t.status}`);continue;}
if(upper.startsWith('REPORT ')){await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`⚠️ REPORT from ${phone}: ${text.slice(7)}`});await send('✅ Report sent to owner. Thank you.');continue;}
if(upper.startsWith('LOST ')){const t=myTrip();await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`🧳 LOST from ${phone}: ${text.slice(5)} Trip ${t?t.id:''}`});if(t&&t.driver&&DB.drivers[t.driver]?.jid)await sock.sendMessage(DB.drivers[t.driver].jid,{text:`🧳 LOST item: ${text.slice(5)}`});await send('✅ Lost item reported to driver + owner.');continue;}
if(upper==='ACCEPT COUNTER'){const t=Object.values(DB.trips).find(x=>x.rider===phone&&x.status==='WAITING'&&x.counter);if(!t){await send('No counter offer waiting.');continue;}t.price=t.counter;t.driver=t.counterDriver;t.status='ACCEPTED';save();const d=DB.drivers[t.driver];await send(`✅ Counter accepted R${t.price}\nDriver ${d.name} ${d.car} ${d.plate}\nCheck plate before getting in\nCode ${t.code}`);await sock.sendMessage(d.jid,{text:`✅ Customer accepted counter #${t.id} R${t.price}\nGo ${t.from}\nSTART ${t.code}`});continue;}
if(upper.startsWith('COUNTER ')){if(!driver.approved){await send('❌ Not approved driver.');continue;}const parts=upper.split(' '),trip=DB.trips[parts[1]],amt=parseInt(parts[2]);if(!trip||trip.status!=='WAITING'||!amt){await send('Use COUNTER tripId amount');continue;}trip.counter=amt;trip.counterDriver=phone;save();await send(`✅ Counter R${amt} sent`);await sock.sendMessage(trip.riderJid,{text:`💬 Driver counter offer\n${driver.name} ${driver.car} ${driver.plate} Trips ${driver.trips}\nPrice R${amt} (was R${trip.price})\nReply ACCEPT COUNTER or wait`});continue;}
if(upper.startsWith('PROMO ')){const c=upper.slice(6).trim();clients[phone]=clients[phone]||{};if(PROMOS[c]!==undefined){clients[phone].promo=c;await send(`✅ Promo ${c} applied! Type Hi`);}else if(c.startsWith('REF')){clients[phone].promoAmt=20;await send('✅ Referral R20 off applied! Type Hi');}else await send('❌ Invalid promo. Try FIRST');continue;}
if(upper==='SPLIT'||upper==='SHARED'){clients[phone]={step:'pickup',shared:true,type:'SOLO'};await send('👥 SPLIT share & pay less!\nWhere are you?');continue;}
if(upper==='ZOOM'||upper==='BIKE'){clients[phone]={step:'pickup',type:'ZOOM'};await send('🏍️ ZOOM fastest & cheapest\nWhere are you?');continue;}
if(upper==='VIP'||upper==='PREMIUM'){clients[phone]={step:'pickup',type:'VIP'};await send('⭐ VIP best car\nWhere are you?');continue;}
if(upper==='PRICE'){clients[phone]={step:'pickup',estimate:true};await send('💰 Price estimate\nWhere are you?');continue;}
if(upper==='REPEAT'){if(!user.lastFrom){await send('No last trip. Type Hi');continue;}clients[phone]={step:'passengers',pickup:user.lastFrom,dropoff:user.lastTo,pickupGPS:findPlace(user.lastFrom),dropoffGPS:findPlace(user.lastTo)};await send(`🔁 ${user.lastFrom} → ${user.lastTo}\n1 Solo\n2 Group\n3 Parcel`);continue;}
if(upper.startsWith('TIP ')){const amt=parseInt(upper.slice(4)),last=myTrip();if(last&&last.driver&&!isNaN(amt)){DB.drivers[last.driver].wallet+=amt;save();await send(`✅ Tip R${amt} sent!`);}continue;}

if(phone===OWNER){
if(lower==='report'||lower==='dash'){const on=Object.values(DB.drivers).filter(d=>d.status==='ONLINE').length;await send(`📊 DASHBOARD\nDrivers ${Object.keys(DB.drivers).length} Online ${on}\nTrips ${Object.keys(DB.trips).length}\nYour 20% R${DB.ledger.ownerTotal}`);continue;}
if(lower==='drivers'){let s='👑 DRIVERS\n\n';for(const[p,d]of Object.entries(DB.drivers))s+=`${d.approved?'✅':'⏳'} ${d.name} ${p} ${d.status} R${d.wallet}\n`;await send(s);continue;}
if(lower==='trips'){let s='🚕 TRIPS\n\n';for(const t of Object.values(DB.trips).slice(-10))s+=`#${t.id} ${t.from}→${t.to} R${t.price} ${t.status}\n`;await send(s);continue;}
if(upper.startsWith('APPROVE ')||upper.startsWith('SUSPEND ')||upper.startsWith('UNSUSPEND ')){const parts=upper.split(' '),t=parts[1].replace(/\D/g,''),c=t.startsWith('27')?t:'27'+t.replace(/^0/,'');if(!DB.drivers[c]){await send('❌ Not found '+c);continue;}if(parts[0]==='APPROVE')DB.drivers[c].approved=true;if(parts[0]==='SUSPEND'){DB.drivers[c].suspended=true;DB.drivers[c].status='OFFLINE';}if(parts[0]==='UNSUSPEND')DB.drivers[c].suspended=false;save();await send(`✅ ${parts[0]} ${DB.drivers[c].name}`);await sock.sendMessage(DB.drivers[c].jid||(c+'@s.whatsapp.net'),{text:parts[0]==='APPROVE'?'🎉 APPROVED! Type ONLINE':parts[0]});continue;}
if(lower==='payout'){let s=`💰 PAYOUTS ${PAYOUT_DAY}\n`;for(const[p,d]of Object.entries(DB.drivers))if(d.wallet>0)s+=`${d.name} ${p} R${d.wallet}\n`;await send(s);continue;}
}

if(lower==='driver'){clients[phone]={step:'driver_name'};await send('🚗 Welcome Driver!\nFull name?');continue;}
if(clients[phone]?.step==='driver_name'){driver.name=text;clients[phone].step='driver_car';save();await send(`✅ ${text}\nWhat CAR?`);continue;}
if(clients[phone]?.step==='driver_car'){driver.car=text;clients[phone].step='driver_plate';save();await send(`✅ ${text}\nPLATE?`);continue;}
if(clients[phone]?.step==='driver_plate'){driver.plate=upper;clients[phone].step='driver_area';save();await send(`✅ ${upper}\nAREA? 1 Ga-Marishane 2 Jane Furse 3 Sekhukhune 4 Surroundings`);continue;}
if(clients[phone]?.step==='driver_area'){const a={'1':'Ga-Marishane','2':'Jane Furse','3':'Sekhukhune','4':'Surroundings'};driver.area=a[text]||text;driver.approved=false;delete clients[phone];save();await send('✅ Registration Done! Wait for approval.');await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`🆕 DRIVER ${driver.name} ${phone}\nAPPROVE ${phone}`});continue;}
if(lower==='online'){if(driver.suspended){await send('❌ Suspended.');continue;}if(!driver.approved){await send('❌ Not approved yet.');continue;}driver.status='ONLINE';save();await send(`🟢 ONLINE (${driver.area})`);continue;}
if(lower==='offline'){driver.status='OFFLINE';save();await send('OFFLINE.');continue;}
if(lower==='earnings'||lower==='wallet'){await send(`💰 Trips ${driver.trips}\nWallet R${driver.wallet}\nPayout ${PAYOUT_DAY}`);continue;}
if(upper.startsWith('ACCEPT ')){const trip=DB.trips[upper.split(' ')[1]];if(!trip||trip.status!=='WAITING'){await send('Trip not waiting.');continue;}trip.status='ACCEPTED';trip.driver=phone;save();await send(`✅ ACCEPTED #${trip.id}\nGo ${trip.from}\nSTART ${trip.code}`);await sock.sendMessage(trip.riderJid,{text:`🚕 Driver Found!\n${driver.name} ${driver.car} ${driver.plate}\nTrips done ${driver.trips}\nCheck plate before getting in\nCode ${trip.code}`});continue;}
if(upper.startsWith('START ')){const trip=Object.values(DB.trips).find(t=>t.code===upper.slice(6).trim()&&t.driver===phone&&t.status==='ACCEPTED');if(!trip){await send('❌ Wrong code.');continue;}trip.status='ON_TRIP';save();await send('🚕 STARTED. DONE on arrival');continue;}
if(upper==='DONE'){const trip=Object.values(DB.trips).find(t=>t.driver===phone&&t.status==='ON_TRIP');if(!trip){await send('No active trip.');continue;}trip.status='COMPLETED';const o=Math.round(trip.price*COMMISSION);driver.wallet+=trip.price-o;driver.trips++;DB.ledger.ownerTotal+=o;save();await send(`✅ DONE Fare R${trip.price}\nYou 80% R${trip.price-o}\nWallet R${driver.wallet}`);const ru=getUser(trip.rider);ru.ratingPending=true;ru.points=(ru.points||0)+10;save();await sock.sendMessage(trip.riderJid,{text:`✅ DONE R${trip.price}\nPayshap ${PAYSHAP} or Cash\nRate 1-5 | TIP 20 | SHARE`});continue;}

if(lower.startsWith('cancel')){for(const id in DB.trips)if(DB.trips[id].rider===phone&&DB.trips[id].status==='WAITING')DB.trips[id].status='CANCELLED';delete clients[phone];save();await send('✅ Cancelled');continue;}
if(user.ratingPending&&['1','2','3','4','5'].includes(text)){user.ratingPending=false;save();await send(`⭐ Thanks ${text}/5`);continue;}
if(loc||liveLoc){const lat=(loc||liveLoc).degreesLatitude,lon=(loc||liveLoc).degreesLongitude;if(clients[phone]?.step==='pickup'){clients[phone].pickup='Live Location';clients[phone].pickupGPS={lat,lon};clients[phone].step='dropoff';await send('✅ Got location 📍\nWhere to?');continue;}if(clients[phone]?.step==='dropoff'){clients[phone].dropoff='Location Pin';clients[phone].dropoffGPS={lat,lon};clients[phone].step='passengers';await send('1 Solo\n2 Group\n3 Parcel');continue;}clients[phone]={step:'dropoff',pickup:'Live Location',pickupGPS:{lat,lon}};await send('Got location 📍\nWhere to?');continue;}
if(!clients[phone]&&(lower.includes('hi')||lower.includes('hello')||lower.includes('dumela')||lower.includes('taxi')||lower==='hey')){clients[phone]={step:'pickup'};await send(`Hi, welcome to Monthele Rides 🚕\n${SLOGAN}\n📞 ${BOOKING_NUMBER}\n\nWhere are you?`);continue;}
if(clients[phone]?.step==='pickup'){clients[phone].pickup=text;clients[phone].pickupGPS=findPlace(text);clients[phone].step='dropoff';await send('Thank you. Where to?');continue;}
if(clients[phone]?.step==='dropoff'){clients[phone].dropoff=text;clients[phone].dropoffGPS=findPlace(text);clients[phone].step='passengers';await send('Choose:\n1 Solo normal\n2 Group big car\n3 Parcel');continue;}
if(clients[phone]?.step==='passengers'){
if(text==='1')clients[phone].type=clients[phone].type||'SOLO';else if(text==='2')clients[phone].type='GROUP';else if(text==='3')clients[phone].type='PARCEL';else{await send('Reply 1,2 or 3');continue;}
let km=10;if(clients[phone].pickupGPS&&clients[phone].dropoffGPS)km=haversine(clients[phone].pickupGPS,clients[phone].dropoffGPS);else if(clients[phone].pickupGPS||clients[phone].dropoffGPS)km=12;
km=Math.max(2,Math.round(km*1.3*10)/10);const v=calcFare(km,clients[phone].type,{shared:clients[phone].shared});let fare=v.fare;
if(clients[phone].promo){const pr=PROMOS[clients[phone].promo];fare=pr<1?Math.round(fare*(1-pr)):Math.max(20,fare-pr);}
if(clients[phone].promoAmt)fare=Math.max(20,fare-clients[phone].promoAmt);
clients[phone].fare=fare;clients[phone].km=km;clients[phone].step='confirm';
const ride=clients[phone].shared?'Split':clients[phone].type==='SOLO'?'Solo':clients[phone].type==='GROUP'?'Group':clients[phone].type==='PARCEL'?'Parcel':clients[phone].type==='VIP'?'VIP':'Zoom';
await send(`📍 ${clients[phone].pickup}\n🏁 ${clients[phone].dropoff}\n📏 ~${km}km 🚕 ${ride}\n💰 R${fare}${v.surge>1?`\n⚡ Surge ${v.surge}x`:''}\nPayshap ${PAYSHAP}\n\nYES to book\nI HAVE R${Math.round(fare*0.9)} | WOMEN | LATER | WAIT\nNOTE baby seat | RETURN | STOP shop | ACCESS`);continue;}
if(clients[phone]?.step==='schedule'){clients[phone].schedule=text;clients[phone].step='confirm';await send(`✅ Scheduled ${text}\nReply YES`);continue;}
if(clients[phone]?.step==='confirm'){
if(lower==='women'){clients[phone].women=true;await send('✅ Women driver requested. YES');continue;}
if(lower==='access'){clients[phone].access=true;await send('✅ Access priority noted. YES');continue;}
if(upper.startsWith('NOTE ')){clients[phone].note=text.slice(5);await send('✅ Note saved for driver. YES');continue;}
if(lower==='return'&&!clients[phone].returnTrip){clients[phone].returnTrip=true;clients[phone].fare=Math.round(clients[phone].fare*1.9);await send(`✅ Return trip R${clients[phone].fare}. YES`);continue;}
if(upper.startsWith('STOP ')&&!clients[phone].stop){clients[phone].stop=text.slice(5);clients[phone].fare+=30;await send(`✅ Stop added +R30 = R${clients[phone].fare}. YES`);continue;}
if(lower==='later'){clients[phone].step='schedule';await send('When? Tomorrow 7am');continue;}
if(lower==='wait'){const old=clients[phone].fare;clients[phone].fare=Math.round(old*0.85);await send(`✅ Wait & Save R${clients[phone].fare} was R${old}. YES`);continue;}
if(lower.startsWith('i have')){const offered=parseInt(text.replace(/\D/g,'')),min=Math.round(clients[phone].fare*0.85);if(!offered||offered<min){await send(`Lowest R${min}. YES`);continue;}clients[phone].fare=offered;await send(`✅ Offer R${offered}. YES`);continue;}
if(lower==='yes'){
const c=clients[phone];if(c.estimate){delete clients[phone];await send('💰 Estimate only. Hi to book.');continue;}
const tripId=String(DB.nextTripId++),code=String(Math.floor(1000+Math.random()*9000));
const free=((user.trips+1)%50===0);
DB.trips[tripId]={id:tripId,rider:phone,riderJid:from,driver:'',from:c.pickup,to:c.dropoff,price:free?0:c.fare,status:'WAITING',code,type:c.type,note:c.note||'',stop:c.stop||'',access:!!c.access,women:!!c.women,returnTrip:!!c.returnTrip,schedule:c.schedule||'Now'};
user.trips++;user.lastTrip=tripId;user.lastFrom=c.pickup;user.lastTo=c.dropoff;delete clients[phone];save();
await send(`✅ Booking ${tripId}${free?' FREE TRIP 🎉':''}\n${c.pickup} → ${c.dropoff}\nR${free?0:c.fare} Code ${code}\nType SHARE to share trip`);
const online=Object.entries(DB.drivers).filter(([p,d])=>d.status==='ONLINE'&&d.approved&&!d.suspended);
if(!online.length)await send('😔 No driver online yet.');
for(const[p,d]of online)await sock.sendMessage(d.jid||(p+'@s.whatsapp.net'),{text:`🚕 TRIP #${tripId} ${c.type}\n${c.pickup} → ${c.dropoff}${c.stop?`\nStop: ${c.stop}`:''}${c.note?`\nNote: ${c.note}`:''}${c.access?'\n♿ ACCESS priority':''}${c.women?'\n👩 Women requested':''}\nR${free?0:c.fare} ${c.schedule||'Now'}\nACCEPT ${tripId} or COUNTER ${tripId} amount`});
continue;}
await send('Reply YES or CANCEL');continue;}
if(lower==='help'||lower==='menu'){await send(`🚕 MONTHELE\nHi book | PRICE | REPEAT\nSolo Group Parcel VIP SPLIT ZOOM\nSHARE REPORT LOST POINTS REF\nSUPPORT SOS`);continue;}
if(!clients[phone]){await send('🚕 Monthele Rides\nType Hi to book\nHELP menu');continue;}
}catch(e){console.log('Msg error:',e.message);}}}
}catch(e){console.error(e);isStarting=false;setTimeout(startBot,5000);}}
startBot();
