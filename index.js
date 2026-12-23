// ============================================================
// MONTHELE RIDES v3.0 WORLD - FINAL - ALL SYSTEMS MERGED
// Uber + Bolt + Lyft + inDrive + DiDi + Grab + Gojek + Ola + Careem + Yango + BlaBlaCar + Via
// Booking: 0650279030 | Email: selaomore@gmail.com
// Payshap / Standard Bank: 0799688463
// Ga-Marishane, Sekhukhune, Limpopo | Stay The Course
// ============================================================
const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('✅ Monthele Rides v3.0 WORLD LIVE - 0650279030'));
app.get('/health', (req, res) => res.json({ status: 'ok', company: 'Monthele Rides', booking: '0650279030', email: 'selaomore@gmail.com', version: '3.0' }));
app.listen(PORT, () => console.log(`🚕 Monthele Rides v3.0 on ${PORT}`));

const OWNER = '27650279030';
const PAIR_NUMBER = '27650279030';
const BOOKING_NUMBER = '0650279030';
const EMAIL = 'selaomore@gmail.com';
const PAYSHAP = '0799688463';
const BANK_ACC = '0799688463';
const BANK_NAME = 'Standard Bank';
const EMERGENCY = '112';
const COMPANY = 'Monthele Rides';
const SLOGAN = 'Stay The Course';
const AREA = 'Ga-Marishane, Sekhukhune, Limpopo';
const HOURS = '06:00 - 22:00 Daily';
const PAYOUT_DAY = 'Friday 18:00';
const BASE_FARE = 20, PER_KM = 9, MIN_FARE = 20, COMMISSION = 0.20, CANCEL_FEE = 20, FREE_EVERY = 50;
const AUTH = 'auth';
const DB_PATH = path.join(__dirname, 'db.json');
const BACKUP_PATH = path.join(__dirname, 'db_backup.json');
const PROMOS = { 'MONTHELE10': 0.10, 'FIRST': 15, 'SAVER20': 0.20, 'MAMA50': 50, 'STUDENT10': 0.10, 'WEEKEND15': 0.15 };
function getSurge() { const h = new Date().getHours(); const day = new Date().getDay(); if ((h >= 6 && h < 9) || (h >= 16 && h < 19)) return 1.2; if (day === 5 && h >= 20) return 1.3; if (h >= 22 || h < 5) return 1.15; return 1.0; }
function calcFareV3(km, type, opts = {}) { let base = Math.max(20, 20 + km * 9); if (type === 'XL') base *= 1.3; if (type === 'PREMIUM') base *= 1.8; if (type === 'BIKE') base *= 0.6; if (opts.shared) base *= 0.6; if (opts.stops) base += (opts.stops - 1) * 20; const surge = getSurge(); base *= surge; if (opts.waitSave) base *= 0.85; return { fare: Math.round(base), surge }; }

let PLACES = [];
try {
  const csvPath = path.join(__dirname, 'places.csv');
  if (fs.existsSync(csvPath)) {
    const lines = fs.readFileSync(csvPath, 'utf8').split('\n').slice(1);
    for (const l of lines) { if (!l.trim()) continue; const p = l.split(','); if (p.length >= 3 && !isNaN(parseFloat(p[1]))) PLACES.push({ name: p[0].trim(), lat: parseFloat(p[1]), lon: parseFloat(p[2]), cat: (p[3] || '').trim() }); }
  }
  console.log('Loaded places:', PLACES.length);
} catch (e) { console.log('No places.csv'); }
function findPlace(t) { if (!t) return null; const s = t.toLowerCase().trim(); let f = PLACES.find(x => x.name.toLowerCase() === s); if (f) return f; f = PLACES.find(x => x.name.toLowerCase().includes(s) || s.includes(x.name.toLowerCase())); if (f) return f; for (const w of s.split(' ')) { if (w.length < 3) continue; f = PLACES.find(x => x.name.toLowerCase().includes(w)); if (f) return f; } return null; }
function haversine(a, b) { const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
function gmap(p) { return `https://maps.google.com/?q=${p.lat},${p.lon}`; }

let DB = { users: {}, drivers: {}, trips: {}, complaints: [], ledger: { ownerTotal: 0, driverTotal: 0, freeTrips: 0 }, nextTripId: 1000 };
try { if (fs.existsSync(DB_PATH)) DB = { ...DB, ...JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) }; } catch (e) {}
function save() { try { fs.writeFileSync(DB_PATH, JSON.stringify(DB, null, 2)); } catch (e) {} }
setInterval(() => { try { fs.writeFileSync(BACKUP_PATH, JSON.stringify(DB, null, 2)); } catch (e) {} }, 3600000);
function getUser(p) { if (!DB.users[p]) DB.users[p] = { step: 'START', name: '', trips: 0, points: 0, lastDriver: '', ratingPending: false, lastMsg: 0, lastTrip: '' }; return DB.users[p]; }
function getDriver(p) { if (!DB.drivers[p]) DB.drivers[p] = { name: '', idNumber: '', licence: '', plate: '', car: '', area: '', status: 'OFFLINE', warnings: 0, owes: 0, wallet: 0, trips: 0, suspended: false, approved: false, women: false, rating: 5 }; return DB.drivers[p]; }
let sock = null, pairingTimer = null, isStarting = false;
let clients = {};
let bookings = DB.trips;

async function startBot() {
  if (isStarting) return; isStarting = true;
  console.log('=== MONTHELE RIDES v3.0 WORLD STARTING ===');
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, logger: pino({ level: 'silent' }), printQRInTerminal: false, auth: state, browser: ['Monthele Rides', 'Chrome', '1.0'], syncFullHistory: false });
    sock.ev.on('creds.update', saveCreds);
    let pairingAsked = false;
    const tryPairing = async () => { try { if (sock && !sock.authState.creds.registered && !pairingAsked) { pairingAsked = true; const code = await sock.requestPairingCode(PAIR_NUMBER); console.log('========================================'); console.log('=== PAIRING CODE: ' + code + ' ==='); console.log('=== WhatsApp > Linked Devices > Link with phone number ==='); console.log('========================================'); setTimeout(() => pairingAsked = false, 45000); } } catch (e) { console.log('Pairing retry:', e.message); pairingAsked = false; } };
    if (pairingTimer) clearInterval(pairingTimer); pairingTimer = setInterval(tryPairing, 20000); setTimeout(tryPairing, 4000);
    sock.ev.on('connection.update', async (u) => { const { connection, lastDisconnect, qr } = u; console.log('Connection:', connection); if (qr) tryPairing(); if (connection === 'open') { console.log('=== ✅ CONNECTED - BOT LIVE ==='); if (pairingTimer) clearInterval(pairingTimer); isStarting = false; try { await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: '✅ Monthele Rides v3.0 WORLD ONLINE 🚕\nStay The Course' }); } catch { } } if (connection === 'close') { const code = lastDisconnect?.error?.output?.statusCode; console.log('Closed code:', code); if (pairingTimer) clearInterval(pairingTimer); isStarting = false; if (code === DisconnectReason.loggedOut) { try { fs.rmSync(AUTH, { recursive: true, force: true }); } catch { } } setTimeout(() => startBot(), 5000); } });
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
          async function askPassengers(ph, frm) { clients[ph].step = 'passengers'; await sock.sendMessage(frm, { text: `Thank you.\n\nHow many passengers?\n\n1️⃣ 1-3 People - Monthele GO\n2️⃣ 4-7 People - Monthele XL (+30%)\n3️⃣ Parcel Delivery\n\nReply 1, 2 or 3` }); }
          if (upper === 'SOS') { await sock.sendMessage(from, { text: `🚨 *SOS RECEIVED*\nWe alerted support + drivers.\nCall *${EMERGENCY}* now.\nSupport: ${BOOKING_NUMBER}` }); await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: `🚨 SOS from ${phone}` }); for (const [p, d] of Object.entries(DB.drivers)) if (d.status === 'ONLINE') await sock.sendMessage(p + '@s.whatsapp.net', { text: `🚨 SOS from rider ${phone}. Help!` }); continue; }
          if (upper.startsWith('COMPLAINT ')) { DB.complaints.push({ from: phone, text: text.substring(10), time: new Date().toISOString() }); save(); await sock.sendMessage(from, { text: `✅ Complaint received.` }); await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: `⚠️ COMPLAINT from ${phone}: ${text.substring(10)}` }); continue; }
          if (upper.startsWith('LOST ')) { await sock.sendMessage(from, { text: `✅ Lost item noted: ${text.substring(5)}` }); if (user.lastDriver) await sock.sendMessage(user.lastDriver + '@s.whatsapp.net', { text: `🔍 LOST: Rider ${phone} lost ${text.substring(5)}` }); continue; }
          if (upper === 'SHARE') { const t = DB.trips[user.lastTrip]; if (t) await sock.sendMessage(from, { text: `📤 *SHARE TRIP #${t.id}*\nFrom: ${t.from}\nTo: ${t.to}\nDriver: ${DB.drivers[t.driver]?.name || t.driver}\nFare: R${t.price}\nCode: ${t.code}\nForward to family.` }); else await sock.sendMessage(from, { text: `No active trip. Type *Hi*` }); continue; }
          if (upper.startsWith('PROMO ')) { const code = upper.replace('PROMO ', '').trim(); if (PROMOS[code] !== undefined) { clients[phone] = clients[phone] || {}; clients[phone].promo = code; await sock.sendMessage(from, { text: `✅ Promo *${code}* applied! ${PROMOS[code] < 1 ? Math.round(PROMOS[code] * 100) + '% off' : 'R' + PROMOS[code] + ' off'}\nType *Hi* to book.` }); } else await sock.sendMessage(from, { text: `❌ Invalid promo. Try: MONTHELE10, FIRST, SAVER20` }); continue; }
          if (upper === 'SHARED' || upper === 'SHARE RIDE') { clients[phone] = { step: 'pickup', shared: true }; await sock.sendMessage(from, { text: `👥 *SHARED RIDE*\n40% cheaper! May share car.\n\nWhere are you?` }); continue; }
          if (upper === 'BIKE') { clients[phone] = { step: 'pickup', type: 'BIKE' }; await sock.sendMessage(from, { text: `🏍️ *BIKE*\nCheapest + fastest. 40% off car.\n\nWhere are you?` }); continue; }
          if (upper === 'PREMIUM' || upper === 'BLACK') { clients[phone] = { step: 'pickup', type: 'PREMIUM' }; await sock.sendMessage(from, { text: `✨ *PREMIUM - Uber Black*\nBest car + driver, 1.8x fare.\n\nWhere are you?` }); continue; }
          if (upper === 'AIRPORT') { clients[phone] = { step: 'pickup', airport: true }; await sock.sendMessage(from, { text: `✈️ *AIRPORT*\nFlat: Polokwane R450, OR Tambo R900\n\nWhere are you?` }); continue; }
          if (upper.startsWith('TIP ')) { const amt = parseInt(upper.replace('TIP ', '')); const last = DB.trips[user.lastTrip]; if (last && last.driver && !isNaN(amt)) { DB.drivers[last.driver].wallet += amt; save(); await sock.sendMessage(from, { text: `✅ Tip R${amt} sent to ${DB.drivers[last.driver].name}. Thank you! ❤️` }); await sock.sendMessage(last.driver + '@s.whatsapp.net', { text: `💰 Tip R${amt} from rider!` }); } else await sock.sendMessage(from, { text: `No last trip to tip.` }); continue; }
          if (upper === 'REFER' || upper === 'REFERRAL') { await sock.sendMessage(from, { text: `🎁 *REFER*\nShare: "Use Monthele Rides! Type Hi to 0650279030. Use promo FIRST for R15 off!"\nWhen friend completes 1 trip, you get R15. Tell us: *REFERRED 065...*` }); continue; }
          if (upper.startsWith('REFERRED ')) { user.points = (user.points || 0) + 15; save(); await sock.sendMessage(from, { text: `✅ Referral noted! +15 points.` }); continue; }
          if (upper === 'POINTS' || upper === 'LOYALTY') { await sock.sendMessage(from, { text: `⭐ *LOYALTY*\nPoints: ${user.points || 0}\nTrips: ${user.trips}\nEvery trip = 10 points. 100 pts = R20 off. 50th = FREE!` }); continue; }
          if (phone === OWNER) {
            if (lower === 'report' || lower === 'dash') { const on = Object.values(DB.drivers).filter(d => d.status === 'ONLINE').length; await sock.sendMessage(from, { text: `📊 *DASHBOARD*\nDrivers: ${Object.keys(DB.drivers).length} (Online: ${on})\nTrips: ${Object.keys(DB.trips).length}\nEarnings 20%: R${DB.ledger.ownerTotal}\nPayouts: R${DB.ledger.driverTotal}\nFree: ${DB.ledger.freeTrips}\nComplaints: ${DB.complaints.length}\n\nDRIVERS | PAYOUT | EXPORT | APPROVE [phone] | BROADCAST [msg] | WARN [phone]` }); continue; }
            if (lower === 'drivers') { let s = '👑 *DRIVERS*\n\n'; if (!Object.keys(DB.drivers).length) s += 'No drivers.'; for (const [p, d] of Object.entries(DB.drivers)) s += `${d.approved ? '✅' : '⏳'} ${d.name} - ${p}\n${d.car} ${d.plate} | ${d.area} | ${d.status} | Trips:${d.trips} | Wallet:R${d.wallet} | Owes:R${d.owes}\n\n`; await sock.sendMessage(from, { text: s }); continue; }
            if (lower === 'payout') { let s = `💰 *PAYOUTS - ${PAYOUT_DAY}*\n\n`; let any = false; for (const [p, d] of Object.entries(DB.drivers)) if (d.wallet > 0) { s += `${d.name} - ${p}: R${d.wallet} (Owes R${d.owes})\n`; any = true; } if (!any) s += 'No payouts.'; else s += `\nPay via Payshap ${PAYSHAP}\nThen: PAID [phone]`; await sock.sendMessage(from, { text: s }); continue; }
            if (upper.startsWith('PAID ')) { const t = upper.replace('PAID ', '').replace(/\s/g, '').replace('+', ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].wallet = 0; DB.drivers[c].owes = 0; save(); await sock.sendMessage(from, { text: `✅ Paid ${DB.drivers[c].name}` }); } continue; }
            if (upper.startsWith('APPROVE ')) { const t = upper.replace('APPROVE ', '').replace(/\s/g, '').replace('+', ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].approved = true; save(); await sock.sendMessage(from, { text: `✅ Approved ${DB.drivers[c].name}` }); await sock.sendMessage(c + '@s.whatsapp.net', { text: `🎉 *APPROVED!* Type *ONLINE*` }); } continue; }
            if (upper === 'EXPORT') { const csv = `Phone,Name,Car,Plate,Area,Trips,Wallet,Owes,Status\n` + Object.entries(DB.drivers).map(([p, d]) => `${p},${d.name},${d.car},${d.plate},${d.area},${d.trips},${d.wallet},${d.owes},${d.status}`).join('\n'); await sock.sendMessage(from, { text: `📄 *EXPORT*\n\n${csv}` }); continue; }
            if (upper.startsWith('BROADCAST ')) { const msg = text.substring(10); let n = 0; for (const p of Object.keys(DB.drivers)) { await sock.sendMessage(p + '@s.whatsapp.net', { text: `📢 *${COMPANY}*\n\n${msg}` }); n++; } await sock.sendMessage(from, { text: `✅ Sent to ${n} drivers.` }); continue; }
            if (upper.startsWith('WARN ')) { const t = upper.replace('WARN ', '').replace(/\s/g, ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].warnings += 1; if (DB.drivers[c].warnings >= 2) { DB.drivers[c].suspended = true; DB.drivers[c].status = 'OFFLINE'; } save(); await sock.sendMessage(from, { text: `✅ Warned ${DB.drivers[c].name}` }); } continue; }
            if (upper.startsWith('UNSUSPEND ')) { const t = upper.replace('UNSUSPEND ', '').replace(/\s/g, ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].suspended = false; DB.drivers[c].warnings = 0; save(); await sock.sendMessage(from, { text: `✅ Unsuspended ${DB.drivers[c].name}` }); } continue; }
          }
          if (lower === 'driver' || lower.includes('become a driver')) { clients[phone] = { step: 'driver_name' }; await sock.sendMessage(from, { text: `🚗 *Welcome Driver!*\n\nWhat is your full name?` }); continue; }
          if (clients[phone]?.step === 'driver_name') { driver.name = text; user.name = text; clients[phone].step = 'driver_id'; save(); await sock.sendMessage(from, { text: `✅ Name: ${text}\n\nID NUMBER?` }); continue; }
          if (clients[phone]?.step === 'driver_id') { driver.idNumber = text; clients[phone].step = 'driver_licence'; save(); await sock.sendMessage(from, { text: `✅ ID saved.\n\nLICENCE NUMBER?` }); continue; }
          if (clients[phone]?.step === 'driver_licence') { driver.licence = text; clients[phone].step = 'driver_car'; save(); await sock.sendMessage(from, { text: `✅ Licence saved.\n\nWhat CAR?` }); continue; }
          if (clients[phone]?.step === 'driver_car') { driver.car = text; clients[phone].step = 'driver_plate'; save(); await sock.sendMessage(from, { text: `✅ Car: ${text}\n\nPLATE NUMBER?` }); continue; }
          if (clients[phone]?.step === 'driver_plate') { driver.plate = upper; clients[phone].step = 'driver_area'; save(); await sock.sendMessage(from, { text: `✅ Plate: ${upper}\n\nAREA?\n1. Ga-Marishane\n2. Jane Furse\n3. Sekhukhune\n4. Surroundings` }); continue; }
          if (clients[phone]?.step === 'driver_area') { const areas = { '1': 'Ga-Marishane', '2': 'Jane Furse', '3': 'Sekhukhune', '4': 'Surroundings' }; driver.area = areas[text] || text; clients[phone].step = 'driver_women'; save(); await sock.sendMessage(from, { text: `✅ Area: ${driver.area}\n\nFemale driver? YES or NO` }); continue; }
          if (clients[phone]?.step === 'driver_women') { driver.women = lower === 'yes'; driver.approved = false; delete clients[phone]; save(); await sock.sendMessage(from, { text: `✅ *Registration Done!*\nWait for approval.\nSupport: ${BOOKING_NUMBER}` }); await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: `🆕 NEW DRIVER ${driver.name} ${phone} ${driver.car} ${driver.plate} Approve: APPROVE ${phone}` }); continue; }
          if (lower === 'online') { if (!driver.approved) { await sock.sendMessage(from, { text: `❌ Not approved yet.` }); continue; } if (driver.suspended) { await sock.sendMessage(from, { text: `⛔ SUSPENDED.` }); continue; } driver.status = 'ONLINE'; save(); await sock.sendMessage(from, { text: `🟢 *ONLINE* (${driver.area})` }); continue; }
          if (lower === 'offline') { driver.status = 'OFFLINE'; save(); await sock.sendMessage(from, { text: 'OFFLINE.' }); continue; }
          if (lower === 'status') { await sock.sendMessage(from, { text: `👨‍✈️ *STATUS*\n${driver.name} | ${driver.area} | ${driver.status}\nTrips:${driver.trips} Wallet:R${driver.wallet} Owes:R${driver.owes}` }); continue; }
          if (lower === 'earnings') { await sock.sendMessage(from, { text: `💰 *EARNINGS*\nTrips:${driver.trips} Earned:R${driver.wallet} Owes:R${driver.owes}` }); continue; }
          if (upper.startsWith('CASH ')) { const amt = parseInt(upper.replace('CASH ', '').replace('R', '')); if (!isNaN(amt)) { driver.owes += Math.round(amt * COMMISSION); save(); await sock.sendMessage(from, { text: `💵 Cash R${amt} recorded. Owes R${driver.owes}` }); } continue; }
          if (upper.startsWith('ACCEPT ') || (upper.startsWith('YES ') && driver.approved)) { let trip = null; const parts = upper.split(' '); if (parts.length > 1 && DB.trips[parts[1]]) trip = DB.trips[parts[1]]; else trip = Object.values(DB.trips).find(t => t.status === 'WAITING'); if (!trip) { await sock.sendMessage(from, { text: `No waiting trip.` }); continue; } trip.status = 'ACCEPTED'; trip.driver = phone; save(); await sock.sendMessage(from, { text: `✅ *ACCEPTED #${trip.id}*\nGo to: ${trip.from}\nPrice: R${trip.price}\n*START ${trip.code}* in car` }); await sock.sendMessage(trip.rider + '@s.whatsapp.net', { text: `🚕 *Driver Found!*\n${driver.name} | ${driver.car} ${driver.plate}\nPrice: R${trip.price}\nCode: *${trip.code}*\nType *SHARE* to share.` }); continue; }
          if (upper.startsWith('START ')) { const code = upper.replace('START ', '').trim(); const trip = Object.values(DB.trips).find(t => t.code === code && t.driver === phone && t.status === 'ACCEPTED'); if (!trip) { await sock.sendMessage(from, { text: `❌ Wrong code.` }); continue; } trip.status = 'ON_TRIP'; trip.startedAt = Date.now(); save(); await sock.sendMessage(from, { text: `🚕 *STARTED* On arrival: *DONE*` }); await sock.sendMessage(trip.rider + '@s.whatsapp.net', { text: `🚕 *STARTED*` }); continue; }
          if (upper === 'done' || upper.startsWith('COMPLETE ')) { let trip = null; if (upper.startsWith('COMPLETE ')) trip = DB.trips[upper.split(' ')[1]]; else trip = Object.values(DB.trips).find(t => t.driver === phone && t.status === 'ON_TRIP'); if (!trip) { await sock.sendMessage(from, { text: `No active trip.` }); continue; } const mins = (Date.now() - (trip.startedAt || Date.now())) / 60000; if (trip.distanceKm > 5 && mins < 2) await sock.sendMessage(OWNER + '@s.whatsapp.net', { text: `🚨 FRAUD ${driver.name} ${trip.distanceKm}km in ${Math.round(mins)}min` }); trip.status = 'COMPLETED'; const isFree = trip.isFree; if (!isFree) { const o = Math.round(trip.price * COMMISSION); driver.wallet += trip.price - o; driver.trips += 1; DB.ledger.ownerTotal += o; DB.ledger.driverTotal += trip.price - o; } else { DB.ledger.freeTrips += 1; driver.trips += 1; } save(); await sock.sendMessage(from, { text: `✅ *DONE* Earned R${trip.price - Math.round(trip.price * COMMISSION)} Wallet R${driver.wallet}` }); const ru = getUser(trip.rider); ru.lastDriver = phone; ru.ratingPending = true; ru.lastTrip = trip.id; ru.points = (ru.points || 0) + 10; save(); await sock.sendMessage(trip.rider + '@s.whatsapp.net', { text: `✅ *DONE* Paid R${trip.price}\nPay: Payshap ${PAYSHAP} or Cash\nRate 1-5 | Tip: *TIP 20*` }); continue; }
          if (upper.startsWith('ARRIVED ')) { const t = DB.trips[upper.split(' ')[1]]; if (t) { await sock.sendMessage(t.rider + '@s.whatsapp.net', { text: `📍 *Driver ARRIVED* PIN: ${t.code}` }); await sock.sendMessage(from, { text: `✅ Customer notified.` }); } continue; }
          if (upper.startsWith('RATE ')) { const parts = upper.split(' '); const t = DB.trips[parts[1]]; const score = parseInt(parts[2]); if (t && t.driver && score >= 1 && score <= 5) { DB.drivers[t.driver].rating = score; save(); await sock.sendMessage(from, { text: `Thanks ${score}⭐!` }); } continue; }
          if (lower === 'cancel') { for (const id in DB.trips) { if (DB.trips[id].rider === phone && DB.trips[id].status === 'WAITING') { DB.trips[id].status = 'CANCELLED'; save(); await sock.sendMessage(from, { text: `✅ Cancelled ${id}.` }); } } delete clients[phone]; continue; }
          if (lower === 'contact' || lower === 'info') { await sock.sendMessage(from, { text: `📞 *CONTACT*\nWhatsApp: ${BOOKING_NUMBER}\nEmail: ${EMAIL}\nHours: ${HOURS}\nPayshap: ${PAYSHAP} (${BANK_NAME} ${BANK_ACC})` }); continue; }
          if (lower === 'prices' || lower === 'price') { await sock.sendMessage(from, { text: `💰 *PRICES*\nR${PER_KM}/km | Min R${MIN_FARE} | XL +30% | PREMIUM 1.8x | BIKE 0.6x | SHARED 0.6x\nSurge peak 1.2x | Night 1.15x\nPay: Payshap ${PAYSHAP}` }); continue; }
          if (user.ratingPending && ['1', '2', '3', '4', '5'].includes(text)) { user.ratingPending = false; save(); await sock.sendMessage(from, { text: `⭐ Thanks ${text}/5! Type *Hi* again.` }); continue; }
          if (loc || liveLoc) { const lat = loc?.degreesLatitude || liveLoc?.degreesLatitude; const lon = loc?.degreesLongitude || liveLoc?.degreesLongitude; if (clients[phone]?.step === 'pickup') { clients[phone].pickup = `Live Location`; clients[phone].pickupGPS = { lat, lon }; clients[phone].step = 'dropoff'; await sock.sendMessage(from, { text: `✅ Got location 📍\n\nWhere to?` }); continue; } if (clients[phone]?.step === 'dropoff') { clients[phone].dropoff = `Location Pin`; clients[phone].dropoffGPS = { lat, lon }; await askPassengers(phone, from); continue; } clients[phone] = { step: 'dropoff', pickup: `Live Location`, pickupGPS: { lat, lon } }; await sock.sendMessage(from, { text: `Hi! Got location 📍\n\nWhere to?` }); continue; }
          if (!clients[phone] && (lower.includes('hi') || lower.includes('hello') || lower.includes('sawubona') || lower.includes('dumela') || lower.includes('taxi') || lower.includes('ride') || lower === 'hey')) { clients[phone] = { step: 'pickup' }; await sock.sendMessage(from, { text: `Hi, welcome to Monthele Rides 🚕\n${SLOGAN}\n📞 ${BOOKING_NUMBER}\n\nWhere are you?\nType location or send pin 📍\n\nTry: *BIKE* *SHARED* *PREMIUM* *AIRPORT* *PROMO FIRST*` }); continue; }
          if (clients[phone]?.step === 'pickup') { const p = findPlace(text); clients[phone].pickup = text; clients[phone].pickupGPS = p; clients[phone].step = 'dropoff'; await sock.sendMessage(from, { text: `Thank you. Where would you like to go?` }); continue; }
          if (clients[phone]?.step === 'dropoff') { const p = findPlace(text); clients[phone].dropoff = text; clients[phone].dropoffGPS = p; await askPassengers(phone, from); continue; }
          if (clients[phone]?.step === 'passengers') {
            if (text === '1') clients[phone].type = clients[phone].type || 'GO'; else if (text === '2') clients[phone].type = 'XL'; else if (text === '3') clients[phone].type = 'PARCEL'; else { await sock.sendMessage(from, { text: `Reply 1, 2 or 3.` }); continue; }
            let km = 10; if (clients[phone].pickupGPS && clients[phone].dropoffGPS) km = haversine(clients[phone].pickupGPS, clients[phone].dropoffGPS); else if (clients[phone].pickupGPS || clients[phone].dropoffGPS) km = 12;
            km = Math.max(2, Math.round(km * 1.3 * 10) / 10); clients[phone].km = km;
            const v3 = calcFareV3(km, clients[phone].type || 'GO', { shared: clients[phone].shared });
            let fare = v3.fare; let surgeMsg = v3.surge > 1 ? `\n⚡ Surge ${v3.surge}x (Peak). Reply WAIT for -15%` : '';
            if (clients[phone].promo && PROMOS[clients[phone].promo] !== undefined) { const pr = PROMOS[clients[phone].promo]; fare = pr < 1 ? Math.round(fare * (1 - pr)) : Math.max(20, fare - pr); surgeMsg += `\n🎁 Promo ${clients[phone].promo} applied!`; }
            if (clients[phone].airport) fare = 450;
            clients[phone].fare = fare; clients[phone].step = 'confirm';
            await sock.sendMessage(from, { text: `Thank you.\n\n📍 From: ${clients[phone].pickup}\n🏁 To: ${clients[phone].dropoff}\n📏 ~${km} km\n🚕 Type: Monthele ${clients[phone].type || 'GO'}${clients[phone].shared ? ' SHARED' : ''}\n💰 Fare: R${fare}${surgeMsg}\nPay: Payshap ${PAYSHAP} or Cash\n\nReply YES to confirm.\nOffer: *I HAVE R${Math.round(fare * 0.9)}*\nWomen: *WOMEN* | Later: *LATER* | Wait: *WAIT*` }); continue;
          }
          if (clients[phone]?.step === 'confirm') {
            if (lower === 'women') { clients[phone].women = true; await sock.sendMessage(from, { text: `✅ Women Driver. Reply YES.` }); continue; }
            if (lower === 'later') { clients[phone].step = 'schedule'; await sock.sendMessage(from, { text: `When? Example: *Tomorrow 7am*` }); continue; }
            if (lower === 'wait') { const old = clients[phone].fare; const nf = Math.round(old * 0.85); clients[phone].fare = nf; await sock.sendMessage(from, { text: `✅ Wait & Save! New R${nf} (was R${old}). Reply YES.` }); continue; }
            if (lower.startsWith('i have r') || lower.startsWith('i have ')) { const offered = parseInt(text.replace(/[^0-9]/g, '')); const min = Math.round(clients[phone].fare * 0.85); if (!offered || offered < min) { await sock.sendMessage(from, { text: `Lowest R${min}. Fare R${clients[phone].fare}. Reply YES.` }); continue; } clients[phone].offer = offered; clients[phone].fare = offered; await sock.sendMessage(from, { text: `✅ Offer R${offered} noted. Reply YES.` }); continue; }
            if (lower === 'yes' || lower === 'confirm') {
              const c = clients[phone]; const willBeFree = ((user.trips + 1) % FREE_EVERY === 0); const tripId = String(DB.nextTripId++); const code = String(Math.floor(1000 + Math.random() * 9000)); const price = willBeFree ? 0 : c.fare;
              DB.trips[tripId] = { id: tripId, rider: phone, riderName: user.name, driver: '', from: c.pickup, to: c.dropoff, price, status: 'WAITING', code, distanceKm: c.km, isFree: willBeFree, createdAt: Date.now(), type: c.type || 'GO', women: c.women || false, schedule: c.schedule || 'Now', offer: c.offer || null, pickupGPS: c.pickupGPS, dropGPS: c.dropoffGPS };
              user.trips += 1; user.lastTrip = tripId; delete clients[phone]; save();
              const online = Object.entries(DB.drivers).filter(([p, d]) => d.status === 'ONLINE' && d.approved && !d.suspended && (!c.women || d.women));
              if (!online.length) { await sock.sendMessage(from, { text: `😔 *No driver online.*\nTry in 10 mins.` }); continue; }
              await sock.sendMessage(from, { text: willBeFree ? `🎉 *50TH FREE!* #${tripId} *R0* Code *${code}*` : `✅ *Booking ${tripId}*\n📍 ${c.pickup} → ${c.dropoff}\n💰 R${price}\nCode *${code}*\n⏳ Finding driver...\nType *SHARE* to share.` });
              for (const [p, d] of online) await sock.sendMessage(p + '@s.whatsapp.net', { text: `🚕 *NEW TRIP #${tripId}*\nFrom: ${c.pickup}${c.pickupGPS ? `\nGPS: ${gmap(c.pickupGPS)}` : ''}\nTo: ${c.dropoff}${c.dropoffGPS ? `\nGPS: ${gmap(c.dropoffGPS)}` : ''}\n~${c.km}km R${price}\n*ACCEPT ${tripId}*` });
              continue;
            }
            await sock.sendMessage(from, { text: `Reply YES or CANCEL.` }); continue;
          }
          if (clients[phone]?.step === 'schedule') { clients[phone].schedule = text; clients[phone].step = 'confirm'; await sock.sendMessage(from, { text: `✅ Scheduled: ${text}\nReply YES.` }); continue; }
          if (lower === 'help' || lower === 'menu') { await sock.sendMessage(from, { text: `🚕 *MONTHELE RIDES - ${SLOGAN}*\n📞 ${BOOKING_NUMBER} | 📧 ${EMAIL}\n\nHi! Type *Hi* to book.\n*BIKE* *SHARED* *PREMIUM* *AIRPORT* *PROMO FIRST*\nDriver: *DRIVER* | Owner: *REPORT*` }); continue; }
          if (!clients[phone]) await sock.sendMessage(from, { text: `Hi! Type *Hi* to book. Support: ${BOOKING_NUMBER}` });
        } catch (e) { console.log('Msg error:', e.message); }
      }
    });
    isStarting = false;
  } catch (e) { console.error('Start error:', e); isStarting = false; setTimeout(startBot, 5000); }
}
startBot();