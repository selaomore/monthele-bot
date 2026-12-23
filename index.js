// ============================================================
// MONTHELE RIDES v4.0 - COMPLETE MERGED
// QR + PAIRING CODE BOTH - BOTH AUTO-REFRESH FOREVER
// Booking: 0650279030 | Email: selaomore@gmail.com
// Payshap: 0799688463 | Stay The Course
// ============================================================
const express = require('express');
const QRCode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3000;

// ---------- LINKING - UNLIMITED ----------
let lastQR = '';
let lastCode = '';
let isConnected = false;
let sock = null;
const PAIR_NUMBER = '27650279030';

app.get('/', (req, res) => res.send('✅ Monthele Rides LIVE - 0650279030'));
app.get('/health', (req, res) => res.json({ status: 'ok', booking: '0650279030' }));
app.get('/qr', async (req, res) => {
  if (isConnected) return res.send('<h1>✅ ALREADY LINKED - Bot is LIVE!</h1><p>Send Hi to 0650279030</p>');
  if (!lastQR && !lastCode) return res.send('<h2>Generating fresh QR + Code... Keep page open</h2><script>setTimeout(()=>location.reload(),4000)</script>');
  let imgHtml = '';
  if (lastQR) { try { const img = await QRCode.toDataURL(lastQR); imgHtml = `<h2>OPTION 1: SCAN QR</h2><p>WhatsApp > Linked Devices > Link a Device</p><img src="${img}" style="width:300px;height:300px"/>`; } catch {} }
  res.send(`${imgHtml}<hr><h2>OPTION 2: PAIRING CODE</h2><p>WhatsApp > Linked Devices > Link with phone number</p><h1 style="font-size:55px;letter-spacing:6px">${lastCode || '...'}</h1><p>Phone: 0650279030</p><p>⏳ Page NEVER expires - New QR + Code every 20 sec forever. Take your time.</p><script>setTimeout(()=>location.reload(),20000)</script>`);
});
app.listen(PORT, () => console.log('🚕 Monthele Rides on ' + PORT + ' - Go to /qr'));

// ---------- CONFIG ----------
const OWNER = '27650279030';
const BOOKING_NUMBER = '0650279030';
const EMAIL = 'selaomore@gmail.com';
const PAYSHAP = '0799688463';
const EMERGENCY = '112';
const SLOGAN = 'Stay The Course';
const PAYOUT_DAY = 'Friday 18:00';
const COMMISSION = 0.20;
const FREE_EVERY = 50;
const AUTH = 'auth_both';
const DB_PATH = path.join(__dirname, 'db.json');
const PROMOS = { 'MONTHELE10': 0.10, 'FIRST': 15, 'SAVER20': 0.20 };
function getSurge() { const h = new Date().getHours(); const day = new Date().getDay(); if ((h >= 6 && h < 9) || (h >= 16 && h < 19)) return 1.2; if (day === 5 && h >= 20) return 1.3; if (h >= 22 || h < 5) return 1.15; return 1.0; }
function calcFareV3(km, type, opts = {}) { let base = Math.max(20, 20 + km * 9); if (type === 'XL') base *= 1.3; if (type === 'PREMIUM') base *= 1.8; if (type === 'BIKE') base *= 0.6; if (opts.shared) base *= 0.6; const surge = getSurge(); base *= surge; if (opts.waitSave) base *= 0.85; return { fare: Math.round(base), surge }; }
let PLACES = [];
try { const p = path.join(__dirname, 'places.csv'); if (fs.existsSync(p)) { const lines = fs.readFileSync(p, 'utf8').split('\n').slice(1); for (const l of lines) { if (!l.trim()) continue; const a = l.split(','); if (a.length >= 3 && !isNaN(parseFloat(a[1]))) PLACES.push({ name: a[0].trim(), lat: parseFloat(a[1]), lon: parseFloat(a[2]), cat: (a[3] || '').trim() }); } } console.log('Loaded places:', PLACES.length); } catch (e) {}
function findPlace(t) { if (!t) return null; const s = t.toLowerCase().trim(); let f = PLACES.find(x => x.name.toLowerCase() === s); if (f) return f; f = PLACES.find(x => x.name.toLowerCase().includes(s) || s.includes(x.name.toLowerCase())); if (f) return f; for (const w of s.split(' ')) { if (w.length < 3) continue; f = PLACES.find(x => x.name.toLowerCase().includes(w)); if (f) return f; } return null; }
function haversine(a, b) { const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
let DB = { users: {}, drivers: {}, trips: {}, complaints: [], ledger: { ownerTotal: 0, driverTotal: 0, freeTrips: 0 }, nextTripId: 1000 };
try { if (fs.existsSync(DB_PATH)) DB = { ...DB, ...JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) }; } catch (e) {}
function save() { try { fs.writeFileSync(DB_PATH, JSON.stringify(DB, null, 2)); } catch (e) {} }
function getUser(p) { if (!DB.users[p]) DB.users[p] = { step: 'START', name: '', trips: 0, points: 0, lastDriver: '', ratingPending: false, lastMsg: 0, lastTrip: '' }; return DB.users[p]; }
function getDriver(p) { if (!DB.drivers[p]) DB.drivers[p] = { name: '', idNumber: '', licence: '', plate: '', car: '', area: '', status: 'OFFLINE', warnings: 0, owes: 0, wallet: 0, trips: 0, suspended: false, approved: false, women: false, rating: 5 }; return DB.drivers[p]; }
let clients = {};
let isStarting = false;

async function startBot() {
  if (isStarting) return; isStarting = true;
  console.log('=== MONTHELE RIDES v4.0 STARTING - QR + CODE UNLIMITED ===');
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, logger: pino({ level: 'silent' }), printQRInTerminal: false, auth: state, browser: ['Monthele Rides', 'Chrome', '1.0'], syncFullHistory: false });
    sock.ev.on('creds.update', saveCreds);

    // AUTO-REFRESH PAIRING CODE EVERY 25 SEC - UNLIMITED
    const codeTimer = setInterval(async () => {
      if (isConnected) { clearInterval(codeTimer); return; }
      try { if (sock && !state.creds.registered) { const code = await sock.requestPairingCode(PAIR_NUMBER); lastCode = code; console.log('NEW PAIRING CODE (auto):', code); } } catch (e) {}
    }, 25000);

    sock.ev.on('connection.update', async (u) => {
      const { connection, lastDisconnect, qr } = u; console.log('Connection:', connection);
      if (qr) { lastQR = qr; console.log('NEW QR READY - Go to /qr'); try { if (!state.creds.registered) { const code = await sock.requestPairingCode(PAIR_NUMBER); lastCode = code; console.log('PAIRING CODE:', code); } } catch (e) {} }
      if (connection === 'open') { isConnected = true; lastQR = ''; lastCode = ''; clearInterval(codeTimer); console.log('=== ✅ CONNECTED - BOT LIVE ==='); isStarting = false; try { await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: '✅ Monthele Rides v4.0 ONLINE 🚕\nStay The Course\nQR + Code Both Working' }); } catch {} }
      if (connection === 'close') { isConnected = false; const code = lastDisconnect?.error?.output?.statusCode; console.log('Closed code:', code); isStarting = false; clearInterval(codeTimer); if (code === DisconnectReason.loggedOut) { try { fs.rmSync(AUTH, { recursive: true, force: true }); } catch {} } setTimeout(() => startBot(), 5000); }
    });

    sock.ev.on('messages.upsert', async ({ messages }) => {
      for (const m of messages) {
        try {
          if (!m.message || m.key.fromMe) continue;
          const from = m.key.remoteJid; if (!from.endsWith('@s.whatsapp.net')) continue;
          const phone = from.split('@')[0];
          const loc = m.message.locationMessage; const liveLoc = m.message.liveLocationMessage;
          let text = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
          const lower = text.toLowerCase(); const upper = text.toUpperCase();
          const user = getUser(phone); const driver = getDriver(phone);
          const now = Date.now(); if (now - (user.lastMsg || 0) < 800) continue; user.lastMsg = now; save();
          if (upper === 'SOS') { await sock.sendMessage(from, { text: `🚨 *SOS RECEIVED*\nCall *${EMERGENCY}* now.\nSupport: ${BOOKING_NUMBER}` }); await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: `🚨 SOS from ${phone}` }); continue; }
          if (upper.startsWith('PROMO ')) { const code = upper.replace('PROMO ', '').trim(); if (PROMOS[code] !== undefined) { clients[phone] = clients[phone] || {}; clients[phone].promo = code; await sock.sendMessage(from, { text: `✅ Promo *${code}* applied! Type *Hi*` }); } else await sock.sendMessage(from, { text: `❌ Invalid promo. Try MONTHELE10, FIRST` }); continue; }
          if (upper === 'SHARED') { clients[phone] = { step: 'pickup', shared: true }; await sock.sendMessage(from, { text: `👥 *SHARED RIDE* 40% cheaper!\n\nWhere are you?` }); continue; }
          if (upper === 'BIKE') { clients[phone] = { step: 'pickup', type: 'BIKE' }; await sock.sendMessage(from, { text: `🏍️ *BIKE* Cheapest!\n\nWhere are you?` }); continue; }
          if (upper === 'PREMIUM') { clients[phone] = { step: 'pickup', type: 'PREMIUM' }; await sock.sendMessage(from, { text: `✨ *PREMIUM* Best car!\n\nWhere are you?` }); continue; }
          if (upper.startsWith('TIP ')) { const amt = parseInt(upper.replace('TIP ', '')); const last = DB.trips[user.lastTrip]; if (last && last.driver && !isNaN(amt)) { DB.drivers[last.driver].wallet += amt; save(); await sock.sendMessage(from, { text: `✅ Tip R${amt} sent!` }); } continue; }
          if (phone === OWNER) {
            if (lower === 'report' || lower === 'dash') { const on = Object.values(DB.drivers).filter(d => d.status === 'ONLINE').length; await sock.sendMessage(from, { text: `📊 *DASHBOARD*\nDrivers: ${Object.keys(DB.drivers).length} (Online: ${on})\nTrips: ${Object.keys(DB.trips).length}\nEarnings 20%: R${DB.ledger.ownerTotal}\nPayshap: ${PAYSHAP}` }); continue; }
            if (lower === 'drivers') { let s = '👑 *DRIVERS*\n\n'; for (const [p, d] of Object.entries(DB.drivers)) s += `${d.approved ? '✅' : '⏳'} ${d.name} - ${p} | ${d.status} | Wallet:R${d.wallet}\n`; await sock.sendMessage(from, { text: s || 'No drivers' }); continue; }
            if (upper.startsWith('APPROVE ')) { const t = upper.replace('APPROVE ', '').replace(/\s/g, '').replace('+', ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].approved = true; save(); await sock.sendMessage(from, { text: `✅ Approved ${DB.drivers[c].name}` }); await sock.sendMessage(c + '@s.whatsapp.net', { text: `🎉 *APPROVED!* Type *ONLINE*` }); } continue; }
            if (lower === 'payout') { let s = `💰 *PAYOUTS - ${PAYOUT_DAY}*\n\n`; for (const [p, d] of Object.entries(DB.drivers)) if (d.wallet > 0) s += `${d.name} - ${p}: R${d.wallet}\n`; await sock.sendMessage(from, { text: s }); continue; }
          }
          if (lower === 'driver' || lower.includes('become a driver')) { clients[phone] = { step: 'driver_name' }; await sock.sendMessage(from, { text: `🚗 *Welcome Driver!*\n\nFull name?` }); continue; }
          if (clients[phone]?.step === 'driver_name') { driver.name = text; clients[phone].step = 'driver_car'; save(); await sock.sendMessage(from, { text: `✅ Name: ${text}\n\nWhat CAR?` }); continue; }
          if (clients[phone]?.step === 'driver_car') { driver.car = text; clients[phone].step = 'driver_plate'; save(); await sock.sendMessage(from, { text: `✅ Car: ${text}\n\nPLATE?` }); continue; }
          if (clients[phone]?.step === 'driver_plate') { driver.plate = upper; clients[phone].step = 'driver_area'; save(); await sock.sendMessage(from, { text: `✅ Plate: ${upper}\n\nAREA? 1 Ga-Marishane 2 Jane Furse 3 Sekhukhune 4 Surroundings` }); continue; }
          if (clients[phone]?.step === 'driver_area') { const areas = { '1': 'Ga-Marishane', '2': 'Jane Furse', '3': 'Sekhukhune', '4': 'Surroundings' }; driver.area = areas[text] || text; driver.approved = false; delete clients[phone]; save(); await sock.sendMessage(from, { text: `✅ Registration Done! Wait for approval.` }); await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: `🆕 NEW DRIVER ${driver.name} ${phone} Approve: APPROVE ${phone}` }); continue; }
          if (lower === 'online') { if (!driver.approved) { await sock.sendMessage(from, { text: `❌ Not approved yet.` }); continue; } driver.status = 'ONLINE'; save(); await sock.sendMessage(from, { text: `🟢 ONLINE (${driver.area})` }); continue; }
          if (lower === 'offline') { driver.status = 'OFFLINE'; save(); await sock.sendMessage(from, { text: 'OFFLINE.' }); continue; }
          if (lower === 'earnings') { await sock.sendMessage(from, { text: `💰 Trips:${driver.trips} Earned:R${driver.wallet}` }); continue; }
          if (upper.startsWith('ACCEPT ') || (upper.startsWith('YES ') && driver.approved)) { let trip = null; const parts = upper.split(' '); if (parts.length > 1 && DB.trips[parts[1]]) trip = DB.trips[parts[1]]; else trip = Object.values(DB.trips).find(t => t.status === 'WAITING'); if (!trip) { await sock.sendMessage(from, { text: `No waiting trip.` }); continue; } trip.status = 'ACCEPTED'; trip.driver = phone; save(); await sock.sendMessage(from, { text: `✅ ACCEPTED #${trip.id}\nGo to: ${trip.from}\n*START ${trip.code}*` }); await sock.sendMessage(trip.rider + '@s.whatsapp.net', { text: `🚕 Driver Found! ${driver.name} | ${driver.car} ${driver.plate}\nCode: *${trip.code}*` }); continue; }
          if (upper.startsWith('START ')) { const code = upper.replace('START ', '').trim(); const trip = Object.values(DB.trips).find(t => t.code === code && t.driver === phone && t.status === 'ACCEPTED'); if (!trip) { await sock.sendMessage(from, { text: `❌ Wrong code.` }); continue; } trip.status = 'ON_TRIP'; trip.startedAt = Date.now(); save(); await sock.sendMessage(from, { text: `🚕 STARTED. On arrival: *DONE*` }); continue; }
          if (upper === 'done' || upper.startsWith('COMPLETE ')) { let trip = null; if (upper.startsWith('COMPLETE ')) trip = DB.trips[upper.split(' ')[1]]; else trip = Object.values(DB.trips).find(t => t.driver === phone && t.status === 'ON_TRIP'); if (!trip) { await sock.sendMessage(from, { text: `No active trip.` }); continue; } trip.status = 'COMPLETED'; const o = Math.round(trip.price * COMMISSION); driver.wallet += trip.price - o; driver.trips += 1; DB.ledger.ownerTotal += o; save(); await sock.sendMessage(from, { text: `✅ DONE Earned R${trip.price - o} Wallet R${driver.wallet}` }); const ru = getUser(trip.rider); ru.lastDriver = phone; ru.ratingPending = true; ru.lastTrip = trip.id; ru.points = (ru.points || 0) + 10; save(); await sock.sendMessage(trip.rider + '@s.whatsapp.net', { text: `✅ DONE Paid R${trip.price}\nPay: Payshap ${PAYSHAP} or Cash\nRate 1-5 | Tip: *TIP 20*` }); continue; }
          if (lower === 'cancel') { for (const id in DB.trips) { if (DB.trips[id].rider === phone && DB.trips[id].status === 'WAITING') { DB.trips[id].status = 'CANCELLED'; save(); await sock.sendMessage(from, { text: `✅ Cancelled ${id}` }); } } delete clients[phone]; continue; }
          if (lower === 'contact') { await sock.sendMessage(from, { text: `📞 CONTACT\nWhatsApp: ${BOOKING_NUMBER}\nEmail: ${EMAIL}\nPayshap: ${PAYSHAP}` }); continue; }
          if (user.ratingPending && ['1', '2', '3', '4', '5'].includes(text)) { user.ratingPending = false; save(); await sock.sendMessage(from, { text: `⭐ Thanks ${text}/5!` }); continue; }
          if (loc || liveLoc) { const lat = loc?.degreesLatitude || liveLoc?.degreesLatitude; const lon = loc?.degreesLongitude || liveLoc?.degreesLongitude; if (clients[phone]?.step === 'pickup') { clients[phone].pickup = `Live Location`; clients[phone].pickupGPS = { lat, lon }; clients[phone].step = 'dropoff'; await sock.sendMessage(from, { text: `✅ Got location 📍\n\nWhere to?` }); continue; } if (clients[phone]?.step === 'dropoff') { clients[phone].dropoff = `Location Pin`; clients[phone].dropoffGPS = { lat, lon }; clients[phone].step = 'passengers'; await sock.sendMessage(from, { text: `How many? 1 GO 2 XL 3 Parcel` }); continue; } clients[phone] = { step: 'dropoff', pickup: `Live Location`, pickupGPS: { lat, lon } }; await sock.sendMessage(from, { text: `Hi! Got location 📍\n\nWhere to?` }); continue; }
          if (!clients[phone] && (lower.includes('hi') || lower.includes('hello') || lower.includes('sawubona') || lower.includes('dumela') || lower.includes('taxi') || lower.includes('ride') || lower === 'hey' || lower === 'test')) { clients[phone] = { step: 'pickup' }; await sock.sendMessage(from, { text: `Hi, welcome to Monthele Rides 🚕\n${SLOGAN}\n📞 ${BOOKING_NUMBER}\n\nWhere are you?\nType location or send pin 📍` }); continue; }
          if (clients[phone]?.step === 'pickup') { const p = findPlace(text); clients[phone].pickup = text; clients[phone].pickupGPS = p; clients[phone].step = 'dropoff'; await sock.sendMessage(from, { text: `Thank you. Where to?` }); continue; }
          if (clients[phone]?.step === 'dropoff') { const p = findPlace(text); clients[phone].dropoff = text; clients[phone].dropoffGPS = p; clients[phone].step = 'passengers'; await sock.sendMessage(from, { text: `How many? 1 GO 2 XL 3 Parcel` }); continue; }
          if (clients[phone]?.step === 'passengers') {
            if (text === '1') clients[phone].type = clients[phone].type || 'GO'; else if (text === '2') clients[phone].type = 'XL'; else if (text === '3') clients[phone].type = 'PARCEL'; else { await sock.sendMessage(from, { text: `Reply 1,2 or 3` }); continue; }
            let km = 10; if (clients[phone].pickupGPS && clients[phone].dropoffGPS) km = haversine(clients[phone].pickupGPS, clients[phone].dropoffGPS); else if (clients[phone].pickupGPS || clients[phone].dropoffGPS) km = 12;
            km = Math.max(2, Math.round(km * 1.3 * 10) / 10); clients[phone].km = km;
            const v3 = calcFareV3(km, clients[phone].type || 'GO', { shared: clients[phone].shared }); let fare = v3.fare; let surgeMsg = v3.surge > 1 ? `\n⚡ Surge ${v3.surge}x` : '';
            if (clients[phone].promo && PROMOS[clients[phone].promo] !== undefined) { const pr = PROMOS[clients[phone].promo]; fare = pr < 1 ? Math.round(fare * (1 - pr)) : Math.max(20, fare - pr); surgeMsg += `\n🎁 Promo ${clients[phone].promo}`; }
            clients[phone].fare = fare; clients[phone].step = 'confirm';
            await sock.sendMessage(from, { text: `Thank you.\n\n📍 ${clients[phone].pickup}\n🏁 ${clients[phone].dropoff}\n📏 ~${km} km\n🚕 ${clients[phone].type || 'GO'}\n💰 R${fare}${surgeMsg}\nPay: Payshap ${PAYSHAP}\n\nReply YES\nOffer: *I HAVE R${Math.round(fare * 0.9)}*\nWomen: *WOMEN* | Later: *LATER* | Wait: *WAIT*` }); continue;
          }
          if (clients[phone]?.step === 'confirm') {
            if (lower === 'women') { clients[phone].women = true; await sock.sendMessage(from, { text: `✅ Women Driver. Reply YES.` }); continue; }
            if (lower === 'later') { clients[phone].step = 'schedule'; await sock.sendMessage(from, { text: `When? *Tomorrow 7am*` }); continue; }
            if (lower === 'wait') { const old = clients[phone].fare; const nf = Math.round(old * 0.85); clients[phone].fare = nf; await sock.sendMessage(from, { text: `✅ Wait & Save R${nf} (was R${old}). Reply YES.` }); continue; }
            if (lower.startsWith('i have r') || lower.startsWith('i have ')) { const offered = parseInt(text.replace(/[^0-9]/g, '')); const min = Math.round(clients[phone].fare * 0.85); if (!offered || offered < min) { await sock.sendMessage(from, { text: `Lowest R${min}. Reply YES.` }); continue; } clients[phone].fare = offered; await sock.sendMessage(from, { text: `✅ Offer R${offered}. Reply YES.` }); continue; }
            if (lower === 'yes' || lower === 'confirm') {
              const c = clients[phone]; const willBeFree = ((user.trips + 1) % FREE_EVERY === 0); const tripId = String(DB.nextTripId++); const code = String(Math.floor(1000 + Math.random() * 9000)); const price = willBeFree ? 0 : c.fare;
              DB.trips[tripId] = { id: tripId, rider: phone, driver: '', from: c.pickup, to: c.dropoff, price, status: 'WAITING', code, distanceKm: c.km, isFree: willBeFree, createdAt: Date.now(), type: c.type || 'GO', women: c.women || false, schedule: c.schedule || 'Now' };
              user.trips += 1; user.lastTrip = tripId; delete clients[phone]; save();
              const online = Object.entries(DB.drivers).filter(([p, d]) => d.status === 'ONLINE' && d.approved && !d.suspended);
              if (!online.length) { await sock.sendMessage(from, { text: `😔 No driver online.` }); continue; }
              await sock.sendMessage(from, { text: `✅ Booking ${tripId}\n📍 ${c.pickup} → ${c.dropoff}\n💰 R${price}\nCode *${code}*` });
              for (const [p, d] of online) await sock.sendMessage(p + '@s.whatsapp.net', { text: `🚕 NEW TRIP #${tripId}\nFrom: ${c.pickup}\nTo: ${c.dropoff}\nR${price}\n*ACCEPT ${tripId}*` });
              continue;
            }
            await sock.sendMessage(from, { text: `Reply YES or CANCEL.` }); continue;
          }
          if (clients[phone]?.step === 'schedule') { clients[phone].schedule = text; clients[phone].step = 'confirm'; await sock.sendMessage(from, { text: `✅ Scheduled: ${text}\nReply YES.` }); continue; }
          if (lower === 'help' || lower === 'menu') { await sock.sendMessage(from, { text: `🚕 MONTHELE RIDES\n📞 ${BOOKING_NUMBER}\nHi! Type *Hi* to book.\n*BIKE* *SHARED* *PREMIUM* *PROMO FIRST*` }); continue; }
        } catch (e) { console.log('Msg error:', e.message); }
      }
    });
    isStarting = false;
  } catch (e) { console.error('Start error:', e); isStarting = false; setTimeout(startBot, 5000); }
}
startBot();