// ============================================================
// MONTHELE RIDES - FULL BOT - BAILEYS + PAIRING
// Ga-Marishane, Sekhukhune, Limpopo & Surroundings
// Booking: 0650279030 | Email: selaomore@gmail.com
// Payshap / Standard Bank: 0799688463
// Stay The Course
// ============================================================
const express = require('express');
const fs = require('fs');
const path = require('path');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3000;

const OWNER = '27650279030';
const BOOKING_NUMBER = '0650279030';
const PAYSHAP = '0799688463';
const BANK_ACC = '0799688463';
const BANK_NAME = 'Standard Bank';
const EMAIL = 'selaomore@gmail.com';
const EMERGENCY = '112';
const COMPANY = 'Monthele Rides';
const SLOGAN = 'Stay The Course';
const AREA = 'Ga-Marishane, Sekhukhune, Limpopo';
const HOURS = '06:00 - 22:00 Daily';
const PAYOUT_DAY = 'Friday 18:00';
const PRICE_PER_KM = 10;
const MIN_FARE = 30;
const CANCEL_FEE = 20;
const OWNER_CUT = 0.20;
const FREE_EVERY = 50;

const AREA_KM = { 'GA-MARISHANE': 3, 'MARISHANE': 3, 'JANE FURSE': 8, 'SEKHUKHUNE': 15, 'BURGERSFORT': 35, 'POLOKWANE': 80, 'MOKOPANE': 60, 'GROBLERSDAL': 45 };

// ---------- DB ----------
const DB_PATH = path.join(__dirname, 'db.json');
const BACKUP_PATH = path.join(__dirname, 'db_backup.json');
let DB = { users: {}, drivers: {}, trips: {}, complaints: [], ledger: { ownerTotal: 0, driverTotal: 0, freeTrips: 0 }, nextTripId: 1000 };
try { if (fs.existsSync(DB_PATH)) { DB = { ...DB, ...JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) }; } } catch (e) {}
function save() { try { fs.writeFileSync(DB_PATH, JSON.stringify(DB, null, 2)); } catch (e) {} }
setInterval(() => { try { fs.writeFileSync(BACKUP_PATH, JSON.stringify(DB, null, 2)); } catch (e) {} }, 60 * 60 * 1000);
function getUser(p) { if (!DB.users[p]) DB.users[p] = { step: 'START', name: '', agreed: false, trips: 0, location: '', drop: '', price: 0, distanceKm: 0, driver: '', code: '', pendingTrip: '', ratingPending: false, lastDriver: '', lastMsg: 0 }; return DB.users[p]; }
function getDriver(p) { if (!DB.drivers[p]) DB.drivers[p] = { name: '', idNumber: '', licence: '', plate: '', car: '', area: '', status: 'OFFLINE', location: '', warnings: 0, owes: 0, wallet: 0, trips: 0, suspended: false, approved: false }; return DB.drivers[p]; }

// ---------- SEND ----------
let sock = null;
async function send(to, body) {
  if (!sock || !body) return;
  try {
    const jid = to.includes('@') ? to : to + '@s.whatsapp.net';
    await sock.sendMessage(jid, { text: body });
  } catch (e) { console.log('Send fail', e.message); }
}
function mainMenu() { return `🚕 *${COMPANY}* - ${SLOGAN}\n${AREA} & Surroundings\n📞 ${BOOKING_NUMBER}\n📧 ${EMAIL}\n🕐 ${HOURS}\n\nChoose:\n1️⃣ Book a Ride\n2️⃣ Driver Menu\n3️⃣ Prices / Info\n4️⃣ SOS Emergency\n5️⃣ My Trips / Help\n6️⃣ Contact / Terms\n\nReply *1*, *2*, *3*, *4*, *5* or *6*`; }
function contactMsg() { return `📞 *CONTACT - ${COMPANY}*\n\nWhatsApp / Booking: ${BOOKING_NUMBER}\nEmail: ${EMAIL}\nArea: ${AREA} & Surroundings\nHours: ${HOURS}\n\n💰 Payment:\nPayshap: ${PAYSHAP} (${BANK_NAME})\nBank: ${BANK_NAME} - ${BANK_ACC}\n\nEmergency: ${EMERGENCY}\nType *Hi* for menu.`; }
function termsMsg() { return `📜 *TERMS - ${COMPANY}*\n\n1. Pay driver via Payshap ${PAYSHAP} or Cash\n2. Give Boarding Code only when in car\n3. Cancel after driver accepted = R${CANCEL_FEE} fee\n4. Every 50th trip FREE\n5. Be respectful - 2 warnings = suspend\n6. Hours: ${HOURS}\n7. Payouts: ${PAYOUT_DAY}\n\nType *AGREE* to accept and continue.\nType *Hi* for menu.`; }
function calcDistance(a, b, c, d) { const R = 6371; const dLat = (c - a) * Math.PI / 180; const dLon = (d - b) * Math.PI / 180; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a * Math.PI / 180) * Math.cos(c * Math.PI / 180) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)); }
function calcPrice(km) { return Math.max(MIN_FARE, Math.round(km * PRICE_PER_KM)); }
function estimateKm(from, to) {
  const f = (from || '').toUpperCase(); const t = (to || '').toUpperCase();
  for (const k of Object.keys(AREA_KM)) if (t.includes(k)) return AREA_KM[k];
  for (const k of Object.keys(AREA_KM)) if (f.includes(k) && t.includes('GA-MARISHANE')) return AREA_KM[k];
  return 5;
}
function isOpen() { const h = new Date().getHours(); return h >= 6 && h < 22; }

// ---------- WEB ----------
app.get('/', (req, res) => res.send(`✅ ${COMPANY} LIVE - ${SLOGAN} - ${BOOKING_NUMBER} - ${EMAIL}`));
app.get('/health', (req, res) => res.json({ status: 'ok', company: COMPANY, area: AREA, booking: BOOKING_NUMBER, email: EMAIL, payshap: PAYSHAP, bank: BANK_ACC }));

async function handleLocation(from, lat, lon) {
  const user = getUser(from); const driver = getDriver(from);
  if (DB.drivers[from] && driver.approved) { driver.location = `${lat},${lon}`; save(); await send(from, `📍 Location saved.\nYou are ${driver.status}.`); return; }
  if (user.step === 'WAIT_PICKUP_LOC') { user.location = `${lat},${lon}`; user.pickupLat = lat; user.pickupLon = lon; user.step = 'WAIT_DROP_LOC'; save(); await send(from, `✅ Pickup saved.\n\nNow send *DROP-OFF* location or type place name.\nExample: *Ga-Marishane Clinic*`); return; }
  if (user.step === 'WAIT_DROP_LOC') { user.drop = `${lat},${lon}`; user.dropLat = lat; user.dropLon = lon; const km = (user.pickupLat && user.dropLat) ? calcDistance(user.pickupLat, user.pickupLon, user.dropLat, user.dropLon) : 5; user.price = calcPrice(km); user.distanceKm = Math.round(km * 10) / 10; user.step = 'CONFIRM'; save(); await send(from, `📏 Distance: ~${user.distanceKm} km\n💰 Price: *R${user.price}*\n\nFrom: ${user.location}\nTo: ${user.drop}\n\nReply *1* CONFIRM\nReply *0* CANCEL`); return; }
  await send(from, `📍 Received.\nType *Hi* to start.`);
}

async function handleText(from, text, upper) {
  const user = getUser(from); const driver = getDriver(from); const isOwner = (from === OWNER);
  if (upper === 'SOS' || upper === 'EMERGENCY') {
    await send(from, `🚨 *SOS RECEIVED*\n\nWe alerted support + nearby drivers.\nCall *${EMERGENCY}* now if in danger.\nSupport: ${BOOKING_NUMBER} | ${EMAIL}`);
    await send(OWNER, `🚨 SOS\nFrom: ${from}\nTime: ${new Date().toLocaleString('en-ZA')}\nCall NOW: ${from}`);
    for (const [p, d] of Object.entries(DB.drivers)) if (d.status === 'ONLINE' && !d.suspended) await send(p, `🚨 SOS from rider ${from}. Help!`);
    return;
  }
  if (upper === 'CONTACT' || upper === 'INFO' || upper === '6') { await send(from, contactMsg()); return; }
  if (upper === 'TERMS') { await send(from, termsMsg()); return; }
  if (upper === 'AGREE') { user.agreed = true; user.step = 'START'; save(); await send(from, `✅ Thank you! You agreed to Terms.\n\n` + mainMenu()); return; }
  if (upper.startsWith('COMPLAINT ')) { const c = text.substring(10); DB.complaints.push({ from, text: c, time: new Date().toISOString() }); save(); await send(from, `✅ Complaint received. Support will contact you.\nRef: ${BOOKING_NUMBER} | ${EMAIL}`); await send(OWNER, `⚠️ COMPLAINT\nFrom: ${from}\n${c}`); return; }
  if (upper.startsWith('LOST ')) { const item = text.substring(5); await send(from, `✅ Lost item noted: ${item}\nWe will ask your last driver.\nSupport: ${BOOKING_NUMBER}`); if (user.lastDriver) await send(user.lastDriver, `🔍 *LOST ITEM*\nRider ${from} lost: ${item}\nPlease check your car.`); await send(OWNER, `🔍 LOST ITEM\nRider: ${from} | Item: ${item} | Driver: ${user.lastDriver || 'none'}`); return; }
  if (upper === 'CANCEL' || upper === 'CANCEL TRIP') {
    if (user.pendingTrip && DB.trips[user.pendingTrip]) {
      const t = DB.trips[user.pendingTrip];
      if (t.status === 'ACCEPTED') { await send(from, `⚠️ Driver already accepted.\nCancel fee: R${CANCEL_FEE} (goes to driver).\nReply *YES CANCEL* to confirm or *NO* to keep trip.`); user.step = 'CONFIRM_CANCEL'; save(); return; }
      if (t.status === 'WAITING') { t.status = 'CANCELLED'; user.step = 'START'; user.pendingTrip = ''; save(); await send(from, `❌ Trip cancelled - No fee (no driver yet).\nType *Hi* again.`); return; }
    }
    user.step = 'START'; save(); await send(from, `❌ Cancelled.\nType *Hi* for menu.`); return;
  }
  if (upper === 'YES CANCEL' && user.step === 'CONFIRM_CANCEL') {
    const t = DB.trips[user.pendingTrip]; if (t && t.driver) { const d = DB.drivers[t.driver]; if (d) { d.wallet += CANCEL_FEE; await send(t.driver, `⚠️ Rider cancelled trip #${t.id}. You get R${CANCEL_FEE} cancel fee.`); } t.status = 'CANCELLED'; } user.step = 'START'; user.pendingTrip = ''; save(); await send(from, `❌ Trip cancelled. R${CANCEL_FEE} fee applies.\nPay via Payshap ${PAYSHAP}`); return;
  }
  if (upper === 'NO' && user.step === 'CONFIRM_CANCEL') { user.step = 'START'; save(); await send(from, `✅ Trip kept. Driver is still coming.`); return; }
  if (isOwner) {
    if (upper === 'DASH' || upper === 'DASHBOARD') { const on = Object.values(DB.drivers).filter(d => d.status === 'ONLINE').length; await send(from, `📊 *DASHBOARD - ${COMPANY}*\n\nDrivers: ${Object.keys(DB.drivers).length} (Online: ${on})\nTrips: ${Object.keys(DB.trips).length}\nEarnings 20%: R${DB.ledger.ownerTotal}\nPayouts: R${DB.ledger.driverTotal}\nFree: ${DB.ledger.freeTrips}\nComplaints: ${DB.complaints.length}\n📧 ${EMAIL}\n\nDRIVERS | PAYOUT | EXPORT | APPROVE [phone] | BROADCAST [msg] | WARN [phone]`); return; }
    if (upper === 'DRIVERS') { let m = `👨‍✈️ *DRIVERS*\n\n`; if (!Object.keys(DB.drivers).length) m += `No drivers.`; for (const [p, d] of Object.entries(DB.drivers)) m += `${d.approved ? '✅' : '⏳'} ${d.name} - ${p}\n${d.car} ${d.plate} | ${d.area || ''} | ${d.status} | Trips:${d.trips} | Wallet:R${d.wallet} | Owes:R${d.owes} | Warn:${d.warnings}/2\nID:${d.idNumber || ''} Lic:${d.licence || ''}\n\n`; await send(from, m); return; }
    if (upper === 'PAYOUT') { let m = `💰 *PAYOUTS - ${PAYOUT_DAY}*\n\n`; let any = false; for (const [p, d] of Object.entries(DB.drivers)) if (d.wallet > 0) { m += `${d.name} - ${p}: R${d.wallet} (Owes R${d.owes})\n`; any = true; } if (!any) m += `No payouts.`; else m += `\nPay via Payshap ${PAYSHAP} / ${BANK_NAME} ${BANK_ACC}\nThen: PAID [phone]`; await send(from, m); return; }
    if (upper.startsWith('PAID ')) { const t = upper.replace('PAID ', '').replace(/\s/g, '').replace('+', ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].wallet = 0; DB.drivers[c].owes = 0; save(); await send(from, `✅ Paid ${DB.drivers[c].name}`); await send(c, `✅ *PAYOUT DONE* - Paid. Wallet cleared. ${SLOGAN}`); } else await send(from, `❌ Not found`); return; }
    if (upper.startsWith('APPROVE ')) { const t = upper.replace('APPROVE ', '').replace(/\s/g, '').replace('+', ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].approved = true; save(); await send(from, `✅ Approved ${DB.drivers[c].name}`); await send(c, `🎉 *APPROVED!* Welcome to ${COMPANY}!\nType *ONLINE* + send Live Location.`); } else await send(from, `❌ Driver must type Hi then 2 first`); return; }
    if (upper === 'EXPORT') { const csv = `Phone,Name,Car,Plate,Area,Trips,Wallet,Owes,Status\n` + Object.entries(DB.drivers).map(([p, d]) => `${p},${d.name},${d.car},${d.plate},${d.area},${d.trips},${d.wallet},${d.owes},${d.status}`).join('\n'); await send(from, `📄 *EXPORT*\n\n${csv}\n\nEmail: ${EMAIL}`); return; }
    if (upper.startsWith('BROADCAST ')) { const msg = text.substring(10); let n = 0; for (const p of Object.keys(DB.drivers)) { await send(p, `📢 *${COMPANY}*\n\n${msg}`); n++; } await send(from, `✅ Sent to ${n} drivers.`); return; }
    if (upper.startsWith('WARN ')) { const t = upper.replace('WARN ', '').replace(/\s/g, ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].warnings += 1; if (DB.drivers[c].warnings >= 2) { DB.drivers[c].suspended = true; DB.drivers[c].status = 'OFFLINE'; await send(c, `⛔ SUSPENDED - 2 warnings. Contact ${BOOKING_NUMBER}`); } else await send(c, `⚠️ Warning ${DB.drivers[c].warnings}/2`); save(); await send(from, `✅ Warned ${DB.drivers[c].name}`); } return; }
    if (upper.startsWith('UNSUSPEND ')) { const t = upper.replace('UNSUSPEND ', '').replace(/\s/g, ''); const c = t.startsWith('27') ? t : '27' + t.replace(/^0/, ''); if (DB.drivers[c]) { DB.drivers[c].suspended = false; DB.drivers[c].warnings = 0; save(); await send(from, `✅ Unsuspended ${DB.drivers[c].name}`); await send(c, `✅ UNSUSPENDED. Type *ONLINE*`); } return; }
  }
  if (['HI', 'HELLO', 'HEY', 'MENU', '0', 'START', 'DUMELA', 'THOBELA'].includes(upper)) {
    if (!user.agreed && !isOwner) { await send(from, `👋 Dumela! Welcome to *${COMPANY}*\n${AREA} & Surroundings\n📞 ${BOOKING_NUMBER}\n\n` + termsMsg()); return; }
    user.step = 'START'; user.ratingPending = false; save(); await send(from, mainMenu()); return;
  }
  if (user.ratingPending) {
    if (['1', '2', '3', '4', '5'].includes(text)) {
      user.ratingPending = false; user.step = 'START'; save();
      await send(from, `⭐ Thanks for rating ${text}/5!\nType *Hi* to book again.\n${SLOGAN} - ${BOOKING_NUMBER}`);
      if (parseInt(text) <= 2 && user.lastDriver) { const d = DB.drivers[user.lastDriver]; if (d) { d.warnings += 1; if (d.warnings >= 2) { d.suspended = true; d.status = 'OFFLINE'; await send(user.lastDriver, `⛔ SUSPENDED - 2 warnings. Contact ${BOOKING_NUMBER}`); await send(OWNER, `⛔ Driver ${d.name} suspended`); } else await send(user.lastDriver, `⚠️ Warning 1/2 - Low rating.`); save(); } }
      return;
    }
  }
  if (upper === '5' && user.step === 'START') { await send(from, `📋 *MY TRIPS / HELP*\nTrips: ${user.trips}\n\n• MY TRIPS\n• CONTACT\n• COMPLAINT [text] - Report issue\n• LOST [item] - Lost item\n• CANCEL - Cancel booking\n• SOS - Emergency`); return; }
  if (upper === 'MY TRIPS') { const my = Object.values(DB.trips).filter(t => t.rider === from || t.driver === from).slice(-5); if (!my.length) { await send(from, `No trips yet.\nType *Hi* then *1*`); return; } let m = `📋 *LAST 5*\n\n`; my.forEach(t => m += `#${t.id} | ${t.from} → ${t.to} | R${t.price} | ${t.status}\n`); await send(from, m); return; }
  if (upper === '2' && user.step === 'START') { user.step = 'DRIVER_MENU'; save(); await send(from, `👨‍✈️ *DRIVER MENU - ${COMPANY}*\n${AREA}\n\nNew: *REGISTER*\nApproved: *ONLINE* / *OFFLINE*\n• STATUS • MY TRIPS • CASH [amount]\n\nType *REGISTER*`); return; }
  if (upper === 'REGISTER' && user.step === 'DRIVER_MENU') { user.step = 'REG_NAME'; save(); await send(from, `📝 *DRIVER REGISTRATION*\n\nFULL NAME?`); return; }
  if (user.step === 'REG_NAME') { driver.name = text; user.name = text; user.step = 'REG_ID'; save(); await send(from, `✅ Name: ${text}\n\nID NUMBER? (13 digits)`); return; }
  if (user.step === 'REG_ID') { driver.idNumber = text; user.step = 'REG_LICENCE'; save(); await send(from, `✅ ID saved.\n\nDRIVER LICENCE NUMBER?`); return; }
  if (user.step === 'REG_LICENCE') { driver.licence = text; user.step = 'REG_CAR'; save(); await send(from, `✅ Licence saved.\n\nWhat CAR? Example: *Toyota Corolla*`); return; }
  if (user.step === 'REG_CAR') { driver.car = text; user.step = 'REG_PLATE'; save(); await send(from, `✅ Car: ${text}\n\nPLATE NUMBER?`); return; }
  if (user.step === 'REG_PLATE') { driver.plate = upper; user.step = 'REG_AREA'; save(); await send(from, `✅ Plate: ${upper}\n\nWhich AREA do you drive?\n1. Ga-Marishane\n2. Jane Furse\n3. Sekhukhune\n4. Surroundings\n\nReply *1*, *2*, *3* or *4*`); return; }
  if (user.step === 'REG_AREA') {
    const areas = { '1': 'Ga-Marishane', '2': 'Jane Furse', '3': 'Sekhukhune', '4': 'Surroundings' };
    driver.area = areas[text] || text; user.step = 'START'; driver.approved = false; save();
    await send(from, `✅ *Registration Done!*\n\nName: ${driver.name}\nCar: ${driver.car} | ${driver.plate}\nArea: ${driver.area}\nID: ${driver.idNumber}\nLicence: ${driver.licence}\n\n⏳ Wait for approval from ${COMPANY} team.\nSupport: ${BOOKING_NUMBER} | ${EMAIL}`);
    await send(OWNER, `🆕 NEW DRIVER\nName: ${driver.name}\nPhone: ${from}\nCar: ${driver.car} ${driver.plate}\nArea: ${driver.area}\nID: ${driver.idNumber} Lic: ${driver.licence}\nApprove: APPROVE ${from}`);
    return;
  }
  if (upper === 'ONLINE') { if (!DB.drivers[from] || !driver.approved) { await send(from, `❌ Not approved yet. Type *REGISTER* first.`); return; } if (driver.suspended) { await send(from, `⛔ SUSPENDED. Contact ${BOOKING_NUMBER}`); return; } driver.status = 'ONLINE'; save(); await send(from, `🟢 *ONLINE* (${driver.area})\nSend Live Location now.`); return; }
  if (upper === 'OFFLINE') { if (DB.drivers[from]) { driver.status = 'OFFLINE'; save(); await send(from, `🔴 OFFLINE.`); } return; }
  if (upper === 'STATUS') { if (DB.drivers[from]) await send(from, `👨‍✈️ *MY STATUS*\n\nName: ${driver.name}\nArea: ${driver.area}\nStatus: ${driver.status}\nTrips: ${driver.trips}\nWallet: R${driver.wallet}\nOwes 20%: R${driver.owes}\nWarnings: ${driver.warnings}/2\n\nPay Owes: Payshap ${PAYSHAP} (${BANK_NAME} ${BANK_ACC})\nPayout: ${PAYOUT_DAY}`); else await send(from, `Not driver. Type *2* then *REGISTER*`); return; }
  if (upper.startsWith('CASH ')) { const amt = parseInt(upper.replace('CASH ', '').replace('R', '')); if (!isNaN(amt) && DB.drivers[from]) { const owes = Math.round(amt * OWNER_CUT); driver.owes += owes; save(); await send(from, `💵 Cash R${amt} recorded.\nOwe 20%: R${owes}\nTotal Owes: R${driver.owes}\nPay: Payshap ${PAYSHAP}`); await send(OWNER, `💵 ${driver.name} CASH R${amt} Owes R${owes}`); } return; }
  if ((upper === 'YES' || upper.startsWith('YES ')) && DB.drivers[from] && driver.approved) {
    let trip = null;
    const parts = upper.split(' ');
    if (parts.length > 1 && DB.trips[parts[1]]) trip = DB.trips[parts[1]];
    else trip = Object.values(DB.trips).find(t => t.status === 'WAITING');
    if (!trip) { await send(from, `No waiting trip.\nType *YES 1001* with trip number from alert.`); return; }
    trip.status = 'ACCEPTED'; trip.driver = from; save();
    await send(from, `✅ *ACCEPTED Trip #${trip.id}*\nGo to: ${trip.from}\nRider: ${trip.rider} (${DB.users[trip.rider]?.name || ''})\nPrice: R${trip.price}\nWhen in car: *START ${trip.code}*`);
    await send(trip.rider, `✅ *DRIVER FOUND!*\nDriver: ${driver.name}\nCar: ${driver.car} - ${driver.plate}\nArea: ${driver.area}\nPrice: R${trip.price}\nCode: *${trip.code}*\nGive code when you get in.\nSupport: ${BOOKING_NUMBER}`); return;
  }
  if (upper.startsWith('START ')) { const code = upper.replace('START ', '').trim(); const trip = Object.values(DB.trips).find(t => t.code === code && t.driver === from && t.status === 'ACCEPTED'); if (!trip) { await send(from, `❌ Wrong code.`); return; } trip.status = 'ON_TRIP'; trip.startedAt = Date.now(); save(); await send(from, `🚕 *STARTED* Drive safe. On arrival: *DONE*`); await send(trip.rider, `🚕 *STARTED* Driver ${driver.name} driving you.`); return; }
  if (upper === 'DONE') {
    const trip = Object.values(DB.trips).find(t => t.driver === from && t.status === 'ON_TRIP');
    if (!trip) { await send(from, `No active trip.`); return; }
    const mins = (Date.now() - (trip.startedAt || Date.now())) / 60000;
    if (trip.distanceKm > 5 && mins < 2) await send(OWNER, `🚨 FRAUD ${driver.name} did ${trip.distanceKm}km in ${Math.round(mins)}min Trip ${trip.id}`);
    trip.status = 'COMPLETED'; const isFree = trip.isFree;
    if (!isFree) { const o = Math.round(trip.price * OWNER_CUT); const d = trip.price - o; driver.wallet += d; driver.trips += 1; DB.ledger.ownerTotal += o; DB.ledger.driverTotal += d; } else { DB.ledger.freeTrips += 1; driver.trips += 1; }
    save();
    await send(from, isFree ? `✅ *DONE - FREE*` : `✅ *DONE* Earned R${trip.price - Math.round(trip.price * OWNER_CUT)} Wallet R${driver.wallet} Owes R${driver.owes}`);
    const ru = getUser(trip.rider); ru.lastDriver = from; ru.ratingPending = true; ru.step = 'START'; save();
    await send(trip.rider, isFree ? `🎉 *DONE - FREE!* 50th FREE!\nRate 1-5: *5*` : `✅ *DONE* Paid R${trip.price}\nPay: Payshap ${PAYSHAP} or Cash\nRate 1-5: *5*`);
    await send(OWNER, `✅ Trip ${trip.id} DONE Rider:${trip.rider} Driver:${driver.name} R${trip.price} ${isFree ? '(FREE)' : ''}`);
    return;
  }
  if (upper === '1' && user.step === 'START') {
    if (!isOpen()) { await send(from, `😔 *CLOSED*\nWe operate ${HOURS}.\nTry again tomorrow 06:00.\nEmergency: ${EMERGENCY}`); return; }
    if (!user.name) { user.step = 'ASK_NAME'; save(); await send(from, `👋 Dumela! Welcome to *${COMPANY}*\n\nWhat is your NAME?`); return; }
    user.step = 'WAIT_PICKUP_LOC'; save(); await send(from, `📍 *BOOK A RIDE*\nHi ${user.name}!\nSend *PICKUP* location (📎 → Location) or type: *Ga-Marishane Plaza*`); return;
  }
  if (user.step === 'ASK_NAME') { user.name = text; user.step = 'WAIT_PICKUP_LOC'; save(); await send(from, `✅ Thanks ${text}!\n\nSend *PICKUP* location or type place:`); return; }
  if (user.step === 'WAIT_PICKUP_LOC' && text.length > 2 && upper !== '1') { user.location = text; user.pickupLat = null; user.step = 'WAIT_DROP_LOC'; save(); await send(from, `✅ Pickup: ${text}\n\nNow *DROP-OFF*:`); return; }
  if (user.step === 'WAIT_DROP_LOC' && text.length > 2) { user.drop = text; const km = (user.pickupLat && user.dropLat) ? calcDistance(user.pickupLat, user.pickupLon, user.dropLat, user.dropLon) : estimateKm(user.location, user.drop); user.price = calcPrice(km); user.distanceKm = Math.round(km * 10) / 10; user.step = 'CONFIRM'; save(); await send(from, `📏 ~${user.distanceKm} km\n💰 *R${user.price}*\nFrom: ${user.location}\nTo: ${user.drop}\n\n*1* CONFIRM | *0* CANCEL`); return; }
  if (upper === '1' && user.step === 'CONFIRM') {
    const willBeFree = ((user.trips + 1) % FREE_EVERY === 0);
    const tripId = String(DB.nextTripId++); const code = String(Math.floor(1000 + Math.random() * 9000)); const price = willBeFree ? 0 : user.price;
    DB.trips[tripId] = { id: tripId, rider: from, riderName: user.name, driver: '', from: user.location, to: user.drop, price, status: 'WAITING', code, distanceKm: user.distanceKm, isFree: willBeFree, createdAt: Date.now() };
    user.pendingTrip = tripId; user.code = code; user.trips += 1; user.step = 'WAITING_DRIVER'; save();
    const online = Object.entries(DB.drivers).filter(([p, d]) => d.status === 'ONLINE' && d.approved && !d.suspended);
    if (!online.length) { await send(from, `😔 *No driver online now.*\nTry in 10 mins.\nSupport: ${BOOKING_NUMBER}`); user.step = 'START'; save(); return; }
    await send(from, willBeFree ? `🎉 *50TH FREE!* Trip #${tripId} *R0 FREE!* Code *${code}*\nSearching driver...` : `🔍 *Searching...* Trip #${tripId} R${price} Code *${code}*`);
    for (const [p, d] of online) await send(p, `🚕 *NEW TRIP #${tripId}*\nRider: ${user.name} (${from})\nFrom: ${user.location}\nTo: ${user.drop}\n~${user.distanceKm}km R${price} ${willBeFree ? '(FREE)' : ''}\n*YES ${tripId}* to accept | *START ${code}* in car`);
    setTimeout(async () => { const t = DB.trips[tripId]; if (t && t.status === 'WAITING') await send(from, `⏳ Still searching... Type *CANCEL* or wait.\nSupport: ${BOOKING_NUMBER}`); }, 5 * 60 * 1000);
    return;
  }
  if (upper === '0' && ['CONFIRM', 'WAIT_PICKUP_LOC', 'WAIT_DROP_LOC'].includes(user.step)) { user.step = 'START'; save(); await send(from, `❌ Cancelled.\nType *Hi* again.`); return; }
  if (upper === '3' && user.step === 'START') { await send(from, `💰 *PRICES - ${COMPANY}*\nR${PRICE_PER_KM}/km | Min R${MIN_FARE}\n50th FREE | Cancel after accept R${CANCEL_FEE}\nArea: ${AREA}\n📞 ${BOOKING_NUMBER}\n📧 ${EMAIL}\n\nGa-Marishane internal ~3km = R30\nGa-Marishane → Jane Furse ~8km = R80\nGa-Marishane → Sekhukhune ~15km = R150\n\nPayment: Payshap ${PAYSHAP} (${BANK_NAME} ${BANK_ACC})\nHours: ${HOURS} | Payout: ${PAYOUT_DAY}\nType *Hi* to book.`); return; }
  if (upper === '4' && user.step === 'START') { await send(from, `🚨 *SOS* Type *SOS* anytime.\nWe alert support + drivers + call ${EMERGENCY}.\nSupport: ${BOOKING_NUMBER}`); return; }
  if (upper === 'PAID') { await send(from, `✅ Thanks! Noted.\nType *Hi* for next ride.`); return; }
  await send(from, `Didn't understand.\nType *Hi* for menu.\n• *1* Book • *2* Driver • *SOS*\nSupport: ${BOOKING_NUMBER} | ${EMAIL}`);
}

// ---------- BAILEYS + PAIRING ----------
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  sock = makeWASocket({ logger: pino({ level: 'silent' }), auth: state });
  sock.ev.on('creds.update', saveCreds);
  let pairingAsked = false;
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr && !pairingAsked && !state.creds.registered) {
      pairingAsked = true;
      try {
        const code = await sock.requestPairingCode('27650279030');
        console.log('=== PAIRING CODE FOR 065: ' + code + ' ===');
        console.log('WhatsApp > Linked Devices > Link with phone number');
      } catch (e) { console.log('Pairing fail', e.message); pairingAsked = false; }
    }
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Connection closed, reconnecting:', shouldReconnect);
      if (shouldReconnect) setTimeout(() => startBot(), 3000);
    } else if (connection === 'open') { console.log('BOT CONNECTED ✅'); }
  });
  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;
    const fromJid = msg.key.remoteJid;
    if (fromJid.includes('@g.us')) return;
    const from = fromJid.replace('@s.whatsapp.net', '');
    const user = getUser(from);
    const now = Date.now();
    if (now - user.lastMsg < 1000) return; user.lastMsg = now; save();
    if (msg.message.locationMessage) { await handleLocation(from, msg.message.locationMessage.degreesLatitude, msg.message.locationMessage.degreesLongitude); return; }
    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
    if (!text) return;
    await handleText(from, text.trim(), text.trim().toUpperCase());
  });
}
app.listen(PORT, () => { console.log(`🚕 ${COMPANY} on ${PORT} - ${SLOGAN}`); });
startBot();
