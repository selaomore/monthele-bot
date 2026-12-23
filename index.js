// MONTHELE RIDES v2.1 - FIXED - SEKHUKHUNE GPS
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');

const OWNER = '27654521450';
const PAIR_NUMBER = '27654521450';
const BASE_FARE = 20;
const PER_KM = 9;
const COMMISSION = 0.20;
const AUTH = 'auth_v3'; // <-- FIXED: fresh session, old stuck session ignored

// Load GPS
let PLACES = [];
try {
  const lines = fs.readFileSync('places.csv','utf8').split('\n').slice(1);
  for (const l of lines) {
    if(!l.trim()) continue;
    const p = l.split(',');
    if(p.length>=3 && !isNaN(parseFloat(p[1]))) PLACES.push({name:p[0].trim(), lat:parseFloat(p[1]), lon:parseFloat(p[2]), cat:(p[3]||'').trim()});
  }
  console.log('Loaded places:', PLACES.length);
} catch(e){ console.log('No places.csv, using text only'); }

function findPlace(text){
  if(!text) return null;
  const t = text.toLowerCase().trim();
  let f = PLACES.find(x=>x.name.toLowerCase()===t);
  if(f) return f;
  f = PLACES.find(x=>x.name.toLowerCase().includes(t) || t.includes(x.name.toLowerCase()));
  if(f) return f;
  const words = t.split(' ');
  for(const w of words){ if(w.length<3) continue; f = PLACES.find(x=>x.name.toLowerCase().includes(w)); if(f) return f; }
  return null;
}
function haversine(a,b){
  const R=6371, dLat=(b.lat-a.lat)*Math.PI/180, dLon=(b.lon-a.lon)*Math.PI/180;
  const x=Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.sqrt(x));
}
function gmap(p){ return `https://maps.google.com/?q=${p.lat},${p.lon}`; }
function calcFare(km, isXL){ let f = BASE_FARE + km*PER_KM; if(isXL) f = f*1.3; return Math.round(f); }

let sock=null, pairingTimer=null, isStarting=false;
let clients={}, drivers={}, bookings={};

async function startBot(){
  if(isStarting) return;
  isStarting=true;
  console.log('=== MONTHELE RIDES v2.1 STARTING ===');
  try{
    const { state, saveCreds } = await useMultiFileAuthState(AUTH);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, logger:pino({level:'silent'}), printQRInTerminal:false, auth:state, browser:['Monthele Rides','Chrome','1.0'], syncFullHistory:false });
    sock.ev.on('creds.update', saveCreds);

    // FIXED: pairing - try every 20 sec, never stuck
    const tryPairing = async ()=>{
      try{
        if(sock && !sock.authState.creds.registered){
          console.log('>>> REQUESTING PAIRING CODE FOR '+PAIR_NUMBER+' <<<');
          const code = await sock.requestPairingCode(PAIR_NUMBER);
          console.log('========================================');
          console.log('=== PAIRING CODE: '+code+' ===');
          console.log('=== WhatsApp > Linked Devices > Link with phone number ===');
          console.log('========================================');
        }
      }catch(e){ console.log('Pairing retry in 20s:', e.message); }
    };
    if(pairingTimer) clearInterval(pairingTimer);
    pairingTimer=setInterval(tryPairing,20000);
    setTimeout(tryPairing,4000);

    sock.ev.on('connection.update', async (u)=>{
      const {connection, lastDisconnect}=u;
      console.log('Connection:', connection);
      if(connection==='open'){
        console.log('=== ✅ CONNECTED - BOT LIVE ===');
        if(pairingTimer) clearInterval(pairingTimer);
        isStarting=false;
        try{ await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:'✅ Monthele Rides Bot v2.1 is ONLINE 🚕'});}catch{}
      }
      if(connection==='close'){
        const code=lastDisconnect?.error?.output?.statusCode;
        console.log('Closed code:', code);
        if(pairingTimer) clearInterval(pairingTimer);
        isStarting=false;
        // FIXED: wait 5 sec, then restart cleanly - no double socket
        if(code===DisconnectReason.loggedOut){
          try{ fs.rmSync(AUTH,{recursive:true,force:true}); }catch{}
        }
        setTimeout(()=>{ if(!sock || sock.ws?.readyState!==1) startBot(); },5000);
      }
    });

    sock.ev.on('messages.upsert', async ({messages})=>{
      for(const m of messages){
        try{
          if(!m.message || m.key.fromMe) continue;
          const from=m.key.remoteJid; if(!from.endsWith('@s.whatsapp.net')) continue;
          const phone=from.split('@')[0];
          const loc = m.message.locationMessage;
          const liveLoc = m.message.liveLocationMessage;
          let text = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
          const lower=text.toLowerCase();

          async function askPassengers(ph, frm){
            clients[ph].step='passengers';
            await sock.sendMessage(frm,{text:`Thank you.\n\nHow many passengers are travelling?\n\n1️⃣ 1-3 People - Monthele Go (Standard)\n2️⃣ 4-7 People - Monthele XL (Bigger car, +30%)\n3️⃣ Parcel Delivery - Send parcel\n\nReply 1, 2 or 3`});
          }

          if(phone===OWNER && lower==='report'){
            let total=0, comm=0, count=0;
            for(const id in bookings){ if(bookings[id].status==='completed'){ total+=bookings[id].fare; comm+=bookings[id].commission; count++; } }
            await sock.sendMessage(from,{text:`📊 *DAILY REPORT*\n\nTrips completed: ${count}\nTotal fares: R${total}\nYour commission (20%): R${Math.round(comm)}\nDrivers kept: R${Math.round(total-comm)}`});
            continue;
          }
          if(phone===OWNER && lower==='drivers'){
            let s='👑 *DRIVERS*\n\n';
            for(const d in drivers) s+=`${d} - ${drivers[d].available?'🟢 ONLINE':'🔴 OFFLINE'} - ⭐${drivers[d].rating||'New'} - Trips:${drivers[d].trips||0}\n`;
            await sock.sendMessage(from,{text:s||'No drivers yet'}); continue;
          }
          if(lower==='driver' || lower==='i am a driver' || lower.includes('become a driver')){
            clients[phone]={step:'driver_name'};
            await sock.sendMessage(from,{text:`🚗 *Welcome Driver!*\n\nWhat is your full name?`}); continue;
          }
          if(clients[phone]?.step==='driver_name'){
            drivers[phone]={name:text, available:true, women:false, rating:5, trips:0, earned:0};
            clients[phone]={step:'driver_women'};
            await sock.sendMessage(from,{text:`Thank you ${text}.\n\nAre you a female driver? Reply YES or NO.`}); continue;
          }
          if(clients[phone]?.step==='driver_women'){
            if(drivers[phone]) drivers[phone].women = lower==='yes';
            delete clients[phone];
            await sock.sendMessage(from,{text:`✅ *You are ONLINE as driver.*\n\nTo accept: Reply *ACCEPT R1234*\nTo go offline: Type *OFFLINE*\nTo see earnings: Type *EARNINGS*`}); continue;
          }
          if(lower==='offline'){ if(drivers[phone]) drivers[phone].available=false; await sock.sendMessage(from,{text:'You are now OFFLINE.'}); continue; }
          if(lower==='online'){ if(drivers[phone]) drivers[phone].available=true; await sock.sendMessage(from,{text:'You are now ONLINE 🟢'}); continue; }
          if(lower==='earnings'){
            const d=drivers[phone]; if(!d){ await sock.sendMessage(from,{text:'You are not registered as driver. Type DRIVER'}); continue; }
            await sock.sendMessage(from,{text:`💰 *YOUR EARNINGS*\nTrips: ${d.trips||0}\nTotal earned: R${d.earned||0}`}); continue;
          }
          if(lower.startsWith('accept ')){
            const id=lower.split(' ')[1]?.toUpperCase();
            const b=bookings[id];
            if(b && b.status==='waiting'){
              b.status='accepted'; b.driver=phone;
              const pin=Math.floor(1000+Math.random()*9000); b.pin=pin;
              await sock.sendMessage(from,{text:`✅ *You accepted ${id}*\n\nClient: ${b.client}\n📍 Pickup: ${b.pickup}\n${b.pickupGPS? 'GPS: '+gmap(b.pickupGPS)+'\n':''}🏁 Drop: ${b.dropoff}\n${b.dropoffGPS? 'GPS: '+gmap(b.dropoffGPS)+'\n':''}💰 Fare: R${b.fare} (You keep R${Math.round(b.fare*(1-COMMISSION))}, Monthele R${Math.round(b.commission)})\n🔑 Ask client for PIN: ${pin}\n\nWhen you arrive type: *ARRIVED ${id}*\nWhen trip done type: *COMPLETE ${id}*`});
              await sock.sendMessage(b.client+'@s.whatsapp.net',{text:`🚕 *Driver Found for ${id}!*\n\nDriver: ${drivers[phone]?.name||phone}\nPhone: ${phone}\n⭐ Rating: ${drivers[phone]?.rating||'New'}\n🔑 Your PIN: ${pin} - Tell driver this PIN\n📍 Pickup: ${b.pickup}\n🏁 To: ${b.dropoff}\n💰 Fare: R${b.fare}\n\nDriver is on the way.`});
            } else await sock.sendMessage(from,{text:`❌ Booking ${id} not available.`});
            continue;
          }
          if(lower.startsWith('arrived ')){
            const id=lower.split(' ')[1]?.toUpperCase(); const b=bookings[id];
            if(b){ await sock.sendMessage(b.client+'@s.whatsapp.net',{text:`📍 *Your driver has ARRIVED for ${id}*\nPlease go outside. Tell driver your PIN: ${b.pin}`}); await sock.sendMessage(from,{text:`✅ Customer notified you arrived.`}); }
            continue;
          }
          if(lower.startsWith('complete ')){
            const id=lower.split(' ')[1]?.toUpperCase(); const b=bookings[id];
            if(b && b.driver===phone){
              b.status='completed'; if(drivers[phone]){ drivers[phone].trips=(drivers[phone].trips||0)+1; drivers[phone].earned=(drivers[phone].earned||0)+Math.round(b.fare*(1-COMMISSION)); }
              await sock.sendMessage(from,{text:`✅ *Trip ${id} Completed*\n\n🧾 *RECEIPT*\nCustomer paid: R${b.fare}\nMonthele commission (20%): R${Math.round(b.commission)}\nYou earned: R${Math.round(b.fare*(1-COMMISSION))}`});
              await sock.sendMessage(b.client+'@s.whatsapp.net',{text:`✅ *You have reached your destination. Thank you!* 🙏\n\nTrip ${id} completed.\nFare paid: R${b.fare}\n\nPlease rate your driver 1-5. Reply: *RATE ${id} 5*`});
              try{ await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`✅ Trip ${id} completed. Fare R${b.fare}, Your commission R${Math.round(b.commission)}, Driver ${phone}`}); }catch{}
            }
            continue;
          }
          if(lower==='sos'){
            await sock.sendMessage(from,{text:`🚨 *SOS RECEIVED*\nWe have alerted the owner and your driver. Stay safe, help is coming.`});
            try{ await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`🚨 SOS from ${phone} - Check immediately!`}); }catch{}
            continue;
          }
          if(lower.startsWith('rate ')){
            const parts=lower.split(' '); const id=parts[1]?.toUpperCase(); const score=parseInt(parts[2]);
            const b=bookings[id]; if(b && b.driver && score>=1 && score<=5){ if(drivers[b.driver]) drivers[b.driver].rating=score; await sock.sendMessage(from,{text:`Thank you for rating ${score}⭐!`}); }
            continue;
          }
          if(lower==='cancel'){
            for(const id in bookings){ if(bookings[id].client===phone && bookings[id].status==='waiting'){ bookings[id].status='cancelled'; await sock.sendMessage(from,{text:`✅ Booking ${id} cancelled.`}); } }
            delete clients[phone]; continue;
          }
          if(loc || liveLoc){
            const lat = loc?.degreesLatitude || liveLoc?.degreesLatitude;
            const lon = loc?.degreesLongitude || liveLoc?.degreesLongitude;
            if(clients[phone]?.step==='pickup'){
              clients[phone].pickup=`Live Location (${lat.toFixed(4)},${lon.toFixed(4)})`; clients[phone].pickupGPS={lat,lon, name:clients[phone].pickup};
              clients[phone].step='dropoff';
              await sock.sendMessage(from,{text:`✅ Got your location 📍 Thank you.\n\nWhere would you like to go? Type place name or send drop-off location pin.`});
              continue;
            }
            if(clients[phone]?.step==='dropoff'){
              clients[phone].dropoff=`Location Pin (${lat.toFixed(4)},${lon.toFixed(4)})`; clients[phone].dropoffGPS={lat,lon, name:clients[phone].dropoff};
              await askPassengers(phone, from); continue;
            }
            clients[phone]={step:'dropoff', pickup:`Live Location`, pickupGPS:{lat,lon, name:'Live Location'}};
            await sock.sendMessage(from,{text:`Hi, welcome to Monthele Rides 🚕\n\nGot your location 📍 Thank you.\n\nWhere would you like to go?`});
            continue;
          }
          if(!clients[phone] && (lower.includes('hi') || lower.includes('hello') || lower.includes('sawubona') || lower.includes('taxi') || lower.includes('ride') || lower.includes('need') || lower==='hey' || lower==='hola')){
            clients[phone]={step:'pickup'};
            await sock.sendMessage(from,{text:`Hi, welcome to Monthele Rides 🚕\n\nWhere are you?\nYou can type your location, or send your current location / live location 📍`});
            continue;
          }
          if(clients[phone]?.step==='pickup'){
            const place=findPlace(text);
            clients[phone].pickup=text; clients[phone].pickupGPS=place;
            if(['town','jane furse','burgersfort','groblersdal'].includes(lower)){
              const sug = PLACES.filter(x=> (x.cat==='Mall'||x.cat==='Hospital'||x.cat==='Taxi Rank') && x.name.toLowerCase().includes(lower==='town'?'jane furse':lower)).slice(0,4);
              if(sug.length){
                let s=`Thank you. ${text} is a big area 😊\n\nWhere exactly in ${text}?\n\n`;
                sug.forEach((p,i)=> s+=`${i+1}. ${p.name}\n`);
                s+=`\nReply with number or exact place name, or send location pin 📍`;
                clients[phone].suggestions=sug; clients[phone].step='pickup_suggest';
                await sock.sendMessage(from,{text:s}); continue;
              }
            }
            clients[phone].step='dropoff';
            await sock.sendMessage(from,{text:`Thank you. Where would you like to go?`});
            continue;
          }
          if(clients[phone]?.step==='pickup_suggest'){
            const idx=parseInt(text)-1;
            if(!isNaN(idx) && clients[phone].suggestions?.[idx]){
              const p=clients[phone].suggestions[idx]; clients[phone].pickup=p.name; clients[phone].pickupGPS=p;
            } else { clients[phone].pickup=text; clients[phone].pickupGPS=findPlace(text); }
            clients[phone].step='dropoff';
            await sock.sendMessage(from,{text:`Thank you. Where would you like to go?`}); continue;
          }
          if(clients[phone]?.step==='dropoff'){
            const place=findPlace(text);
            clients[phone].dropoff=text; clients[phone].dropoffGPS=place;
            if(['town','jane furse','burgersfort','groblersdal'].includes(lower)){
              const sug = PLACES.filter(x=> (x.cat==='Mall'||x.cat==='Hospital'||x.cat==='Taxi Rank'||x.cat==='Clinic') && x.name.toLowerCase().includes(lower==='town'?'jane furse':lower)).slice(0,4);
              if(sug.length){
                let s=`Thank you. ${text} is a big area 😊\n\nWhere exactly in ${text}?\n\n`;
                sug.forEach((p,i)=> s+=`${i+1}. ${p.name}\n`);
                s+=`\nReply with number or exact place name, or send drop-off pin 📍`;
                clients[phone].suggestions=sug; clients[phone].step='dropoff_suggest';
                await sock.sendMessage(from,{text:s}); continue;
              }
            }
            await askPassengers(phone, from); continue;
          }
          if(clients[phone]?.step==='dropoff_suggest'){
            const idx=parseInt(text)-1;
            if(!isNaN(idx) && clients[phone].suggestions?.[idx]){
              const p=clients[phone].suggestions[idx]; clients[phone].dropoff=p.name; clients[phone].dropoffGPS=p;
            } else { clients[phone].dropoff=text; clients[phone].dropoffGPS=findPlace(text); }
            await askPassengers(phone, from); continue;
          }
          if(clients[phone]?.step==='passengers'){
            if(text==='1') clients[phone].type='GO';
            else if(text==='2') clients[phone].type='XL';
            else if(text==='3') clients[phone].type='PARCEL';
            else { await sock.sendMessage(from,{text:`Please reply 1, 2 or 3.`}); continue; }
            let km=10;
            if(clients[phone].pickupGPS && clients[phone].dropoffGPS) km=haversine(clients[phone].pickupGPS, clients[phone].dropoffGPS);
            else if(clients[phone].pickupGPS || clients[phone].dropoffGPS) km=12;
            km=Math.max(2, Math.round(km*1.3*10)/10);
            clients[phone].km=km;
            const fare=calcFare(km, clients[phone].type==='XL');
            clients[phone].fare=fare;
            clients[phone].step='confirm';
            await sock.sendMessage(from,{text:`Thank you.\n\n📍 From: ${clients[phone].pickup}\n🏁 To: ${clients[phone].dropoff}\n📏 Distance: ~${km} km\n🚕 Type: Monthele ${clients[phone].type}\n💰 Estimated Fare: R${fare}\n\nShall I find you a driver? Please reply YES to confirm.\n\nIf you are short, you can offer - e.g. *I HAVE R${Math.round(fare*0.9)}* (max 15% off)\n\nWant a Women Driver? Reply *WOMEN*\nWant to schedule for later? Reply *LATER*\nWant Wait & Save? Reply *WAIT*`});
            continue;
          }
          if(clients[phone]?.step==='confirm'){
            if(lower==='women'){ clients[phone].women=true; await sock.sendMessage(from,{text:`✅ Noted - Women Driver requested.\n\nPlease reply YES to confirm.`}); continue; }
            if(lower==='later'){ clients[phone].step='schedule'; await sock.sendMessage(from,{text:`When do you need the ride? Example: *Tomorrow 7am* or *Today 5pm*`}); continue; }
            if(lower==='wait'){
              const saveFare=Math.round(clients[phone].fare*0.85);
              clients[phone].fare=saveFare; clients[phone].waitSave=true;
              await sock.sendMessage(from,{text:`✅ Wait & Save applied! New fare: R${saveFare}. Driver in ~30 min.\n\nPlease reply YES to confirm.`}); continue;
            }
            if(lower.startsWith('i have r') || lower.startsWith('i have ') || lower.startsWith('r')){
              const offered=parseInt(text.replace(/[^0-9]/g,''));
              const min=Math.round(clients[phone].fare*0.85);
              if(!offered || offered < min){ await sock.sendMessage(from,{text:`Sorry, lowest we can accept is R${min}. Fare is R${clients[phone].fare}. Please reply YES to confirm at R${clients[phone].fare}, or offer R${min} or more.`}); continue; }
              clients[phone].offer=offered; clients[phone].fare=offered;
              await sock.sendMessage(from,{text:`✅ Offer R${offered} noted.\n\nPlease reply YES to confirm.`}); continue;
            }
            if(lower==='yes' || lower==='confirm'){
              const id='R'+Math.floor(1000+Math.random()*9000);
              const c=clients[phone];
              bookings[id]={id, client:phone, pickup:c.pickup, pickupGPS:c.pickupGPS, dropoff:c.dropoff, dropoffGPS:c.dropoffGPS, km:c.km, fare:c.fare, type:c.type, women:c.women||false, schedule:c.schedule||'Now', offer:c.offer||null, status:'waiting', commission:Math.round(c.fare*COMMISSION)};
              delete clients[phone];
              await sock.sendMessage(from,{text:`✅ *Booking ${id} Created*\n\n📍 From: ${bookings[id].pickup}\n🏁 To: ${bookings[id].dropoff}\n📏 ~${bookings[id].km} km - ${bookings[id].type}\n💰 Fare: R${bookings[id].fare}\n⏰ When: ${bookings[id].schedule}\n⏳ Finding driver...\n\nTo cancel type *CANCEL*\nIn emergency type *SOS*`});
              let sent=0;
              for(const d in drivers){
                if(!drivers[d].available) continue;
                if(bookings[id].women && !drivers[d].women) continue;
                try{ await sock.sendMessage(d+'@s.whatsapp.net',{text:`🔔 *NEW RIDE ${id} - ${bookings[id].type}*\n📍 ${bookings[id].pickup} ${bookings[id].pickupGPS? '\nGPS: '+gmap(bookings[id].pickupGPS):''}\n🏁 ${bookings[id].dropoff} ${bookings[id].dropoffGPS? '\nGPS: '+gmap(bookings[id].dropoffGPS):''}\n📏 ${bookings[id].km} km - Fare R${bookings[id].fare}\n${bookings[id].women?'👩 Women Driver Requested\n':''}Reply *ACCEPT ${id}*`}); sent++; }catch{}
              }
              try{ await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`🔔 NEW BOOKING ${id}\n📍 ${bookings[id].pickup} → ${bookings[id].dropoff}\nFare R${bookings[id].fare} - ${bookings[id].type} - Drivers notified: ${sent}`}); }catch{}
              continue;
            }
            await sock.sendMessage(from,{text:`Please reply YES to confirm, or type CANCEL to cancel.`}); continue;
          }
          if(clients[phone]?.step==='schedule'){
            clients[phone].schedule=text; clients[phone].step='confirm';
            await sock.sendMessage(from,{text:`✅ Noted - Scheduled for: ${text}\n\nPlease reply YES to confirm.`}); continue;
          }
          if(lower==='help' || lower==='menu'){
            await sock.sendMessage(from,{text:`🚕 *MONTHELE RIDES*\n\nHi! Just type *Hi* to book a ride.\n\nDrivers: Type *DRIVER* to register.\nOwner: Type *REPORT* for earnings.\nHelp: Type *HELP*`}); continue;
          }
        }catch(e){ console.log('Msg error:',e.message); }
      }
    });
    isStarting=false;
  }catch(e){ console.error('Start error:',e); isStarting=false; setTimeout(startBot,5000); }
}
startBot();
