// MONTHELE RIDES v2 - BOLT STYLE WHATSAPP BOT - SEKHUKHUNE GPS
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');

const OWNER = '27654521450'; // CHANGE to your number if different, no +
const PAIR_NUMBER = '27654521450'; // Number to link - no +
const BASE_FARE = 20;
const PER_KM = 9;
const COMMISSION = 0.20; // 20%
const AUTH = 'auth_final';

// Load GPS
let PLACES = [];
try {
  const lines = fs.readFileSync('places.csv','utf8').split('\n').slice(1);
  for (const l of lines) {
    if(!l.trim()) continue;
    const p = l.split(',');
    if(p.length>=3) PLACES.push({name:p[0].trim(), lat:parseFloat(p[1]), lon:parseFloat(p[2]), cat:p[3]?.trim()||''});
  }
  console.log('Loaded places:', PLACES.length);
} catch(e){ console.log('No places.csv, using text only'); }

function findPlace(text){
  if(!text) return null;
  const t = text.toLowerCase().trim();
  // exact
  let f = PLACES.find(x=>x.name.toLowerCase()===t);
  if(f) return f;
  // contains
  f = PLACES.find(x=>x.name.toLowerCase().includes(t) || t.includes(x.name.toLowerCase()));
  if(f) return f;
  // word match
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

let sock=null, pairingTimer=null, pairingAsked=false;
let clients={}; // phone -> {step, pickup, pickupGPS, dropoff, dropoffGPS, km, fare, type, women, schedule, offer}
let drivers={}; // phone -> {name, available, women, rating, trips, earned}
let bookings={};
let ratings={};

async function startBot(){
  console.log('=== MONTHELE RIDES v2 STARTING ===');
  const { state, saveCreds } = await useMultiFileAuthState(AUTH);
  const { version } = await fetchLatestBaileysVersion();
  sock = makeWASocket({ version, logger:pino({level:'silent'}), printQRInTerminal:false, auth:state, browser:['Monthele Rides','Chrome','1.0'], syncFullHistory:false });
  sock.ev.on('creds.update', saveCreds);
  const tryPairing = async ()=>{
    try{
      if(sock && !sock.authState.creds.registered && !pairingAsked){
        console.log('>>> REQUESTING PAIRING CODE FOR '+PAIR_NUMBER+' <<<');
        const code = await sock.requestPairingCode(PAIR_NUMBER);
        console.log('========================================');
        console.log('=== PAIRING CODE: '+code+' ===');
        console.log('=== WhatsApp > Linked Devices > Link with phone number ===');
        console.log('========================================');
        pairingAsked=true; setTimeout(()=>pairingAsked=false,60000);
      }
    }catch(e){ console.log('Pairing retry:',e.message); pairingAsked=false; }
  };
  if(pairingTimer) clearInterval(pairingTimer);
  pairingTimer=setInterval(tryPairing,15000); setTimeout(tryPairing,5000);

  sock.ev.on('connection.update', async (u)=>{
    const {connection, lastDisconnect}=u; console.log('Connection:',connection);
    if(connection==='open'){ console.log('=== ✅ CONNECTED - BOT LIVE ==='); if(pairingTimer) clearInterval(pairingTimer);
      try{ await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:'✅ Monthele Rides Bot v2 is ONLINE 🚕'});}catch{} }
    if(connection==='close'){
      const code=lastDisconnect?.error?.output?.statusCode;
      if(code===DisconnectReason.loggedOut){ try{fs.rmSync(AUTH,{recursive:true,force:true});}catch{} setTimeout(startBot,3000); }
      else setTimeout(startBot,3000);
    }
  });

  sock.ev.on('messages.upsert', async ({messages})=>{
    for(const m of messages){
      try{
        if(!m.message || m.key.fromMe) continue;
        const from=m.key.remoteJid; if(!from.endsWith('@s.whatsapp.net')) continue;
        const phone=from.split('@')[0];
        // Location message?
        const loc = m.message.locationMessage;
        const liveLoc = m.message.liveLocationMessage;
        let text = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
        const lower=text.toLowerCase();

        // --- OWNER COMMANDS ---
        if(phone===OWNER){
          if(lower==='report'){
            let total=0, comm=0, count=0;
            for(const id in bookings){ if(bookings[id].status==='completed'){ total+=bookings[id].fare; comm+=bookings[id].commission; count++; } }
            await sock.sendMessage(from,{text:`📊 *DAILY REPORT*\n\nTrips completed: ${count}\nTotal fares: R${total}\nYour commission (20%): R${Math.round(comm)}\nDrivers kept: R${Math.round(total-comm)}`});
            continue;
          }
          if(lower==='drivers'){
            let s='👑 *DRIVERS*\n\n';
            for(const d in drivers) s+=`${d} - ${drivers[d].available?'🟢 ONLINE':'🔴 OFFLINE'} - ⭐${drivers[d].rating||'New'} - Trips:${drivers[d].trips||0}\n`;
            await sock.sendMessage(from,{text:s||'No drivers yet'}); continue;
          }
        }

        // --- DRIVER COMMANDS ---
        if(lower==='driver' || lower==='i am a driver' || lower.includes('become a driver')){
          clients[phone]={step:'driver_name'};
          await sock.sendMessage(from,{text:`🚗 *Welcome Driver!*\n\nWhat is your full name?`}); continue;
        }
        if(clients[phone]?.step==='driver_name'){
          drivers[phone]={name:text, available:true, women:false, rating:5, trips:0, earned:0};
          clients[phone]={step:'driver_women'};
          await sock.sendMessage(from,{text:`Thank you ${text}.\n\nAre you a female driver? Reply YES or NO.\n(Female drivers can take Women for Women trips)`}); continue;
        }
        if(clients[phone]?.step==='driver_women'){
          if(drivers[phone]) drivers[phone].women = lower==='yes';
          delete clients[phone];
          await sock.sendMessage(from,{text:`✅ *You are ONLINE as driver.*\n\nYou will get ride alerts.\nTo accept: Reply with booking ID, e.g. *ACCEPT R1234*\nTo go offline: Type *OFFLINE*\nTo see earnings: Type *EARNINGS*`}); continue;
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
            await sock.sendMessage(b.client+'@s.whatsapp.net',{text:`🚕 *Driver Found for ${id}!*\n\nDriver: ${drivers[phone]?.name||phone}\nPhone: ${phone}\n⭐ Rating: ${drivers[phone]?.rating||'New'}\n🔑 Your PIN: ${pin} - Tell driver this PIN\n📍 Pickup: ${b.pickup}\n🏁 To: ${b.dropoff}\n💰 Fare: R${b.fare}\n\nDriver is on the way. Share this trip with family if you want.`});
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
            await sock.sendMessage(from,{text:`✅ *Trip ${id} Completed*\n\n🧾 *RECEIPT (Bolt Flex style)*\nCustomer paid: R${b.fare}\nMonthele commission (20%): R${Math.round(b.commission)}\nYou earned: R${Math.round(b.fare*(1-COMMISSION))}`});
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
          // cancel waiting booking for this client
          for(const id in bookings){ if(bookings[id].client===phone && bookings[id].status==='waiting'){ bookings[id].status='cancelled'; await sock.sendMessage(from,{text:`✅ Booking ${id} cancelled.`}); } }
          delete clients[phone]; continue;
        }

        // --- CLIENT FLOW ---
        // Location pin handling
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
          // if no flow, start flow with this as pickup
          clients[phone]={step:'dropoff', pickup:`Live Location`, pickupGPS:{lat,lon, name:'Live Location'}};
          await sock.sendMessage(from,{text:`Hi, welcome to Monthele Rides 🚕\n\nGot your location 📍 Thank you.\n\nWhere would you like to go?`});
          continue;
        }

        // Start / greeting - human
        if(!clients[phone] && (lower.includes('hi') || lower.includes('hello') || lower.includes('sawubona') || lower.includes('taxi') || lower.includes('ride') || lower.includes('need') || lower==='hey' || lower==='hola')){
          clients[phone]={step:'pickup'};
          await sock.sendMessage(from,{text:`Hi, welcome to Monthele Rides 🚕\n\nWhere are you?\nYou can type your location, or send your current location / live location 📍`});
          continue;
        }

        // Pickup step
        if(clients[phone]?.step==='pickup'){
          const place=findPlace(text);
          clients[phone].pickup=text; clients[phone].pickupGPS=place;
          // If vague like "town" / "jane furse" -> suggest specifics
          if(['town','jane furse','burgersfort','groblersdal'].includes(lower)){
            const sug = PLACES.filter(x=> (x.cat==='Mall'||x.cat==='Hospital'||x.cat==='Taxi Rank') && x.name.toLowerCase().includes(lower==='town'?'jane furse':lower)).slice(0,4);
            if(sug.length){
              let s=`Thank you. ${text} is a big area 😊\n\nWhere exactly in ${text} would you like to go? Or where are you exactly?\n\n`;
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
        // Dropoff step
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
        async function askPassengers(ph, frm){
          clients[ph].step='passengers';
          await sock.sendMessage(frm,{text:`Thank you.\n\nHow many passengers are travelling?\n\n1️⃣ 1-3 People - Monthele Go (Standard)\n2️⃣ 4-7 People - Monthele XL (Bigger car, +30%)\n3️⃣ Parcel Delivery - Send parcel\n\nReply 1, 2 or 3`});
        }
        if(clients[phone]?.step==='passengers'){
          if(text==='1') clients[phone].type='GO';
          else if(text==='2') clients[phone].type='XL';
          else if(text==='3') clients[phone].type='PARCEL';
          else { await sock.sendMessage(from,{text:`Please reply 1, 2 or 3.`}); continue; }
          // calc fare
          let km=10;
          if(clients[phone].pickupGPS && clients[phone].dropoffGPS) km=haversine(clients[phone].pickupGPS, clients[phone].dropoffGPS);
          else if(clients[phone].pickupGPS || clients[phone].dropoffGPS) km=12;
          // road distance approx 1.3x straight line
          km=Math.max(2, Math.round(km*1.3*10)/10);
          clients[phone].km=km;
          const fare=calcFare(km, clients[phone].type==='XL');
          clients[phone].fare=fare;
          clients[phone].step='confirm';
          await sock.sendMessage(from,{text:`Thank you.\n\n📍 From: ${clients[phone].pickup}\n🏁 To: ${clients[phone].dropoff}\n📏 Distance: ~${km} km\n🚕 Type: Monthele ${clients[phone].type}\n💰 Estimated Fare: R${fare}\n\nShall I find you a driver? Please reply YES to confirm.\n\nIf you are short, you can offer a price - e.g. *I HAVE R${Math.round(fare*0.9)}* (max 15% off)\n\nWant a Women Driver? Reply *WOMEN*\nWant to schedule for later? Reply *LATER*\nWant Wait & Save (cheaper in 30 min)? Reply *WAIT*`});
          continue;
        }
        if(clients[phone]?.step==='confirm'){
          if(lower==='women'){ clients[phone].women=true; await sock.sendMessage(from,{text:`✅ Noted - Women Driver requested.\n\nPlease reply YES to confirm your booking.`}); continue; }
          if(lower==='later'){ clients[phone].step='schedule'; await sock.sendMessage(from,{text:`When do you need the ride? Example: *Tomorrow 7am* or *Today 5pm*`}); continue; }
          if(lower==='wait'){
            const saveFare=Math.round(clients[phone].fare*0.85);
            clients[phone].fare=saveFare; clients[phone].waitSave=true;
            await sock.sendMessage(from,{text:`✅ Wait & Save applied! New fare: R${saveFare} (was R${clients[phone].fare}). Driver in ~30 min.\n\nPlease reply YES to confirm.`}); continue;
          }
          if(lower.startsWith('i have r') || lower.startsWith('i have ') || lower.startsWith('r')){
            const offered=parseInt(text.replace(/[^0-9]/g,''));
            const min=Math.round(clients[phone].fare*0.85);
            if(!offered || offered < min){ await sock.sendMessage(from,{text:`Sorry, the lowest we can accept is R${min}. Your fare is R${clients[phone].fare}. Please reply YES to confirm at R${clients[phone].fare}, or offer R${min} or more.`}); continue; }
            clients[phone].offer=offered; clients[phone].fare=offered;
            await sock.sendMessage(from,{text:`✅ Offer R${offered} noted. I will ask drivers if they accept (max 15% off rule).\n\nPlease reply YES to confirm.`}); continue;
          }
          if(lower==='yes' || lower==='confirm'){
            const id='R'+Math.floor(1000+Math.random()*9000);
            const c=clients[phone];
            bookings[id]={id, client:phone, pickup:c.pickup, pickupGPS:c.pickupGPS, dropoff:c.dropoff, dropoffGPS:c.dropoffGPS, km:c.km, fare:c.fare, type:c.type, women:c.women||false, schedule:c.schedule||'Now', offer:c.offer||null, status:'waiting', commission:Math.round(c.fare*COMMISSION)};
            delete clients[phone];
            await sock.sendMessage(from,{text:`✅ *Booking ${id} Created*\n\n📍 From: ${bookings[id].pickup}\n🏁 To: ${bookings[id].dropoff}\n📏 ~${bookings[id].km} km - ${bookings[id].type}\n💰 Fare: R${bookings[id].fare} ${bookings[id].offer? '(Your offer)':''}\n⏰ When: ${bookings[id].schedule}\n⏳ Finding driver...\n\nTo cancel type *CANCEL*\nIn emergency type *SOS*`});
            // notify drivers
            let sent=0;
            for(const d in drivers){
              if(!drivers[d].available) continue;
              if(bookings[id].women && !drivers[d].women) continue;
              try{ await sock.sendMessage(d+'@s.whatsapp.net',{text:`🔔 *NEW RIDE ${id} - ${bookings[id].type}*\n📍 ${bookings[id].pickup} ${bookings[id].pickupGPS? '\nGPS: '+gmap(bookings[id].pickupGPS):''}\n🏁 ${bookings[id].dropoff} ${bookings[id].dropoffGPS? '\nGPS: '+gmap(bookings[id].dropoffGPS):''}\n📏 ${bookings[id].km} km - Fare R${bookings[id].fare} ${bookings[id].offer? '(Customer offer, you take loss)':''}\n${bookings[id].women?'👩 Women Driver Requested\n':''}Reply *ACCEPT ${id}*`}); sent++; }catch{}
            }
            try{ await sock.sendMessage(OWNER+'@s.whatsapp.net',{text:`🔔 NEW BOOKING ${id}\n📍 ${bookings[id].pickup} → ${bookings[id].dropoff}\nFare R${bookings[id].fare} - ${bookings[id].type} - Drivers notified: ${sent}`}); }catch{}
            continue;
          }
          await sock.sendMessage(from,{text:`Please reply YES to confirm, or type CANCEL to cancel.`}); continue;
        }
        if(clients[phone]?.step==='schedule'){
          clients[phone].schedule=text; clients[phone].step='confirm';
          await sock.sendMessage(from,{text:`✅ Noted - Scheduled for: ${text}\n\nPlease reply YES to confirm your booking.`}); continue;
        }

        // Help
        if(lower==='help' || lower==='menu'){
          await sock.sendMessage(from,{text:`🚕 *MONTHELE RIDES*\n\nHi! Just type *Hi* to book a ride.\n\nDrivers: Type *DRIVER* to register.\nOwner: Type *REPORT* for earnings.\nHelp: Type *HELP*`}); continue;
        }

      }catch(e){ console.log('Msg error:',e.message); }
    }
  });
}
startBot().catch(e=>{ console.error(e); setTimeout(startBot,5000); });