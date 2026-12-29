// MONTHELE RIDES v11 - WhatsApp village operating system (Baileys + Supabase)
// Supabase is master. Bot memory is a cache only. Run monthele_schema_v2.sql first.
'use strict';
require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const express = require('express');
const QRCode = require('qrcode');
const pino = require('pino');
const { createClient } = require('@supabase/supabase-js');
let baileys = null; // Baileys 7 is ESM only, loaded with dynamic import()

// ---------- CONFIG (secrets only from environment, never in code) ----------
const ENV = process.env;
// Hardcoded numbers (keep this repo PRIVATE on GitHub)
const BOT_NUMBER = '27650279030'; // the robot WhatsApp number 0650279030
const OWNER = '27799688463';      // owner number 0799688463
const OWNER_PIN = String(ENV.OWNER_PIN || '');
const SB_URL = ENV.SUPABASE_URL || 'https://gkqrzomlmanwiqxgkmse.supabase.co', SB_KEY = ENV.SUPABASE_SECRET_KEY;
const PORT = ENV.PORT || 3000;
const AUTH_DIR = ENV.AUTH_DIR || 'auth_info';
const BRAND = 'Monthele Rides';
const SLOGAN = 'Stay The Course';
const log = (...a) => { try { console.log(new Date().toISOString(), ...a); } catch (e) {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const R = n => 'R' + (Number.isInteger(r2(n)) ? r2(n) : r2(n).toFixed(2));
const DEFAULT_EXTRA_PRICES = {
  driver_credit_limit: 200, offer_seconds: 45, max_offers: 5, night_start: 21, night_end: 5,
  noshow_wait_min: 10, max_noshows: 3, rate_limit_per_min: 25
};

// ---------- SUPABASE ----------
let sb = null;
function initDb() {
    if (!SB_KEY) throw new Error('SUPABASE_SECRET_KEY missing in Render environment');
  sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function q(p) { const { data, error } = await p; if (error) { log('db error', error.message); throw error; } return data; }

// ---------- TIME (South Africa UTC+2) ----------
function sast(ts) { const d = new Date((ts || Date.now()) + 7200000); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), dow: d.getUTCDay() }; }
const pad = n => String(n).padStart(2, '0');
const dayKey = ts => { const s = sast(ts); return s.y + '-' + pad(s.mo + 1) + '-' + pad(s.d); };
function weekStartISO() { const s = sast(); const back = (s.dow + 6) % 7; return new Date(Date.UTC(s.y, s.mo, s.d - back, -2, 0, 0)).toISOString(); }
function dayStartISO() { const s = sast(); return new Date(Date.UTC(s.y, s.mo, s.d, -2, 0, 0)).toISOString(); }

// ---------- CACHES: prices + switches ----------
let PR = {}, prAt = 0, SW = {}, swAt = 0;
async function prices(force) {
  if (!force && Date.now() - prAt < 60000 && Object.keys(PR).length) return PR;
  const rows = await q(sb.from('prices').select('key,value'));
  PR = {}; rows.forEach(r => { PR[r.key] = Number(r.value); }); prAt = Date.now(); return PR;
}
async function switches(force) {
  if (!force && Date.now() - swAt < 20000 && Object.keys(SW).length) return SW;
  const rows = await q(sb.from('feature_switches').select('*'));
  SW = {}; rows.forEach(r => { SW[r.key] = r; }); swAt = Date.now(); return SW;
}
async function isOn(key) { const s = await switches(); return !!(s[key] && s[key].enabled); }
async function seedMissingPrices() {
  const rows = Object.entries(DEFAULT_EXTRA_PRICES).map(([key, value]) => ({ key, value, note: 'bot default' }));
  await sb.from('prices').upsert(rows, { onConflict: 'key', ignoreDuplicates: true });
}

// ---------- FARE ENGINE (pure, unit tested) ----------
const rad = x => x * Math.PI / 180;
function haversine(a, b, c, d) {
  const dLat = rad(c - a), dLon = rad(d - b);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}
function isNight(P, hour) { const s = P.night_start ?? 21, e = P.night_end ?? 5; return s > e ? (hour >= s || hour < e) : (hour >= s && hour < e); }
function roundTo(n, step) { return Math.round(n / step) * step; }
function rideFares(P, km, hour) {
  const raw = P.base + P.per_km * km;
  const privateBase = Math.max(P.min_private, raw);
  const sharedBase = Math.max(P.min_shared, privateBase / P.shared_div);
  const night = isNight(P, hour);
  const m = night ? 1 + P.night_pct : 1;
  const f = x => Math.round(x * m);
  return {
    km, night,
    private: f(privateBase), shared: f(sharedBase),
    grant: f(Math.max(P.min_grant, sharedBase * P.grant_mult)),
    empty: f(Math.max(P.min_empty, sharedBase * P.empty_mult)),
    group: f(privateBase * P.group_mult), vip: f(privateBase * P.vip_mult),
    breakdown: { private: `${R(P.base)} + ${km} km x ${R(P.per_km)} = ${R(raw)}${raw < P.min_private ? ' (minimum ' + R(P.min_private) + ')' : ''}`, shared: `Private / ${P.shared_div}` }
  };
}
function parcelFare(P, km, size) {
  let v = P.parcel_base + Math.max(0, km - P.parcel_free_km) * P.parcel_per_km;
  if (size === 'MEDIUM') v += P.parcel_medium_add;
  return Math.max(P.parcel_min, roundTo(v, P.round_to || 5));
}
function roadKm(P, a, b, learned) {
  if (learned) return Math.round(learned * 10) / 10;
  return Math.round(haversine(a.lat, a.lon, b.lat, b.lon) * P.road_factor * 10) / 10;
}

// ---------- TEXT ----------
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const upper = s => String(s || '').trim().toUpperCase();
const mapLink = (lat, lon) => (lat == null ? '' : `https://maps.google.com/?q=${lat},${lon}`);
const FOOT = '\n0 Back  9 Cancel  HELP person';
function normPhone(s) { let d = String(s || '').replace(/\D/g, ''); if (d.length === 10 && d[0] === '0') return '27' + d.slice(1); return d; }

const GUIDE = {
  riderBefore: `Welcome to ${BRAND}. ${SLOGAN}.\nHow it works:\n1 Choose what you need\n2 Say where from and where to\n3 See the price first\n4 Book. You get a PIN\nWe use your location only to find your driver and keep you safe.\nReply 1 to agree and start.`,
  riderAfter: `You are in.\nTo ride: 1 Pick up place, 2 Where to, 3 Choose price, 4 Book.\nGive the PIN to the driver when you start.\nDuring a trip: 1 Cancel, 2 SOS, 3 Share.\nAfter a trip: rate 1-5.\nSend HOW any time to see this again.`,
  driverBefore: `${BRAND} is a partnership. You keep most of every fare.\nYou will need: ID, licence, PrDP, a photo of your car, roadworthy, and consent for a background check.\nThe owner approves you before you can go online.\nWe will ask you 4 short questions now.`,
  driverAfter: `You are approved. Welcome partner.\n1 Send ONLINE, then share your location\n2 You get an offer. Reply 1 ACCEPT or 2 DECLINE\n3 ARRIVED when you reach the pickup\n4 START and type the rider PIN\n5 DONE at the drop-off\nCash trip: you owe commission, pay by Friday.\nDrunk or abusive rider: reply CANCEL, no penalty.\nSOS alerts the owner. HOW shows this again.`
};
const OWNER_HELP = {
  ROOT: 'OWNER\n1 LIVE (trips)\n2 DRIVERS\n3 RIDERS\n4 MONEY\n5 PRICING\n6 BROADCAST\n7 SAFETY\n8 REPORT\n9 SYSTEM\nSend HELP <word> e.g. HELP MONEY',
  LIVE: 'LIVE - active trips\nDRIVERS - all drivers\nTRIP <id> - trip file',
  DRIVERS: 'PENDING - waiting approval\nAPPROVE <phone>\nSUSPEND <phone>\nUNSUSPEND <phone>\nDRIVER <phone> - file',
  RIDERS: 'RIDER <phone> - file\nBLACKLIST <phone> <reason>\nUNBLACKLIST <phone>',
  MONEY: 'PIN <code> - unlock money 5 min\nDEBT - drivers who owe\nPAYOUTS - requested\nPAYOUTDONE <id> (PIN)\nPAYOUTFAIL <id> (PIN)\nCREDIT <phone> <amt> <note> (PIN)\nBANKOK <phone>\nWALLET <phone>',
  PRICING: 'PRICES - show all\nPRICE <key> <value>\nSWITCH <key> ON|OFF\nSWITCHES - list\nkeys: base, per_km, min_private, shared_div, night_pct, commission',
  BROADCAST: 'BROADCAST DRIVERS <text>\nBROADCAST RIDERS <text>',
  SAFETY: 'INCIDENTS - open list\nTICKETS - open list\nCLOSE <ticket id>\nDOCS - expiring documents',
  REPORT: 'REPORT - today\nREPORT WEEK',
  SYSTEM: 'STATUS - bot health\nTESTMODE ON|OFF'
};

// ---------- WHATSAPP SEND (queued, humanised) ----------
let sock = null, connected = false;
const sendQ = [];
let sending = false;
const jidOf = p => String(p).replace(/\D/g, '') + '@s.whatsapp.net';
async function outboxSave(phone, body) { try { await sb.from('outbox').insert({ phone, body }); } catch (e) {} }
function send(phone, body) { sendQ.push({ phone: String(phone).replace(/\D/g, ''), body }); pump(); }
async function pump() {
  if (sending) return; sending = true;
  try {
    while (sendQ.length) {
      const m = sendQ[0];
      if (!connected || !sock) { await outboxSave(m.phone, m.body); sendQ.shift(); continue; }
      try {
        await sock.sendPresenceUpdate('composing', jidOf(m.phone)).catch(() => {});
        await sleep(350 + Math.min(1200, m.body.length * 6));
        await sock.sendMessage(jidOf(m.phone), { text: m.body });
        sendQ.shift(); await sleep(400);
      } catch (e) { log('send fail', m.phone, e.message); await outboxSave(m.phone, m.body); sendQ.shift(); }
    }
  } finally { sending = false; }
}
async function flushOutbox() {
  if (!connected) return;
  const rows = await q(sb.from('outbox').select('*').eq('sent', false).order('id').limit(30)).catch(() => []);
  for (const r of rows) { await sb.from('outbox').update({ sent: true }).eq('id', r.id); send(r.phone, r.body); }
}
const toOwner = t => send(OWNER, t);

// ---------- AUDIT / EVENTS ----------
async function audit(actor, action, target, detail) { try { await sb.from('audit_logs').insert({ actor, action, target: target == null ? null : String(target), detail: detail || null }); } catch (e) { log('audit fail', e.message); } }
async function ev(tripId, event, actor, data) { try { await sb.from('trip_events').insert({ trip_id: tripId, event, actor, data: data || null }); } catch (e) {} }

// ---------- SESSIONS (Supabase backed, restart safe) ----------
const SESS = new Map();
async function getSess(phone) {
  if (SESS.has(phone)) return SESS.get(phone);
  const row = await q(sb.from('sessions').select('*').eq('phone', phone).maybeSingle()).catch(() => null);
  const s = { step: row ? row.step : 'menu', data: row ? row.data || {} : {} };
  SESS.set(phone, s); return s;
}
async function setSess(phone, step, data) {
  const s = await getSess(phone); s.step = step;
  if (data !== undefined) s.data = data;
  SESS.set(phone, s);
  sb.from('sessions').upsert({ phone, step: s.step, data: s.data, updated_at: new Date().toISOString() }).then(() => {}, () => {});
}

// ---------- WALLET (only through post_wallet_tx) ----------
async function postTx(phone, type, ownerType, amount, tripId, key, note, by) {
  const { data, error } = await sb.rpc('post_wallet_tx', { p_phone: phone, p_owner_type: ownerType, p_type: type, p_amount: r2(amount), p_trip: tripId || null, p_key: key || null, p_note: note || null, p_by: by || 'bot' });
  if (error) { log('wallet error', error.message); throw error; }
  return Number(data);
}
async function balanceOf(phone, ownerType) {
  const w = await q(sb.from('wallets').select('balance').eq('owner_phone', phone).eq('owner_type', ownerType).maybeSingle());
  return w ? Number(w.balance) : 0;
}

// ---------- PEOPLE ----------
const getRider = p => q(sb.from('riders').select('*').eq('phone', p).maybeSingle());
const getDriver = p => q(sb.from('drivers').select('*').eq('phone', p).maybeSingle());
async function isBlacklisted(p) { return !!(await q(sb.from('blacklist').select('phone').eq('phone', p).maybeSingle()).catch(() => null)); }

// ---------- PLACES (Supabase is master) ----------
async function findPlaces(text) {
  const n = norm(text).slice(0, 60);
  if (n.length < 2) return [];
  const out = new Map();
  const ex = await q(sb.from('places').select('*').eq('norm', n).limit(5)).catch(() => []);
  ex.forEach(p => out.set(p.id, p));
  const al = await q(sb.from('place_aliases').select('place_id').eq('alias_norm', n).limit(5)).catch(() => []);
  if (al.length) { const ps = await q(sb.from('places').select('*').in('id', al.map(a => a.place_id))).catch(() => []); ps.forEach(p => out.set(p.id, p)); }
  if (out.size < 5) {
    const like = await q(sb.from('places').select('*').ilike('norm', `%${n}%`).order('use_count', { ascending: false }).limit(6)).catch(() => []);
    like.forEach(p => { if (out.size < 5) out.set(p.id, p); });
  }
  return [...out.values()].slice(0, 5);
}
async function learnPlace(name, lat, lon, by) {
  const n = norm(name) || 'pin location';
  return q(sb.from('places').upsert({ name: String(name).slice(0, 80), norm: n, lat, lon, source: 'learned', created_by: by }, { onConflict: 'norm,lat,lon' }).select().maybeSingle()).catch(() => null);
}
async function bumpPlace(id) { try { const p = await q(sb.from('places').select('use_count').eq('id', id).single()); await sb.from('places').update({ use_count: (p.use_count || 0) + 1 }).eq('id', id); } catch (e) {} }
async function learnedRoadKm(a, b) {
  if (!a.id || !b.id) return null;
  const r = await q(sb.from('road_distances').select('road_km').eq('from_place', a.id).eq('to_place', b.id).maybeSingle()).catch(() => null);
  return r ? Number(r.road_km) : null;
}

// ---------- MENUS (built from feature_switches, numbers always clean) ----------
const RIDER_ACTIONS = {
  ride_private: { label: 'Book a ride', svc: 'RIDE' },
  parcel: { label: 'Send a parcel', svc: 'PARCEL' },
  price_check: { label: 'Check price', svc: 'PRICE' },
  my_trips: { label: 'My trips', fn: 'trips' },
  support: { label: 'Support', fn: 'support' }
};
async function riderMenuList() {
  const s = await switches();
  return Object.values(s).filter(x => x.enabled && x.audience === 'rider' && RIDER_ACTIONS[x.key])
    .sort((a, b) => (a.menu_order ?? 99) - (b.menu_order ?? 99)).map(x => x.key);
}
async function showRiderMenu(phone, pre) {
  const list = await riderMenuList();
  const old = await getSess(phone);
  const lines = list.map((k, i) => `${i + 1} ${RIDER_ACTIONS[k].label}`);
  await setSess(phone, 'menu', { menu: list, mode: old.data && old.data.mode });
  send(phone, (pre ? pre + '\n\n' : '') + `${BRAND}\n${lines.join('\n')}\n\nReply with a number.\nHELP person`);
}

// ---------- PLACE ASK STEPS ----------
const PROMPT = {
  pickup: 'Where must we fetch you?\nType the place or send a location pin.\nExample: Marishane Clinic',
  drop: 'Where to?\nType the place or send a location pin.\nExample: Jane Furse Plaza',
  size: 'How big is the parcel?\n1 Small under 5kg\n2 Medium 5-15kg\n3 Large (we quote with a photo)\nExample: 1'
};
const PREV = { drop: 'pickup', tier: 'drop', size: 'drop', confirm: 'tier' };
async function askStep(phone, step, d) { await setSess(phone, step, d); send(phone, PROMPT[step] + FOOT); }
async function handlePlaceText(phone, s, kind, text, loc) {
  let place = null;
  if (loc) {
    const name = s.data.pendingName || loc.name || 'Pin location';
    const row = await learnPlace(name, loc.lat, loc.lon, phone);
    place = { id: row ? row.id : null, name, lat: loc.lat, lon: loc.lon };
    delete s.data.pendingName;
  } else {
    const found = await findPlaces(text);
    if (!found.length) {
      s.data.pendingName = String(text).slice(0, 80);
      await setSess(phone, kind + '_pin', s.data);
      return send(phone, `I do not know "${s.data.pendingName}" yet.\nSend its location pin: tap + then Location.\nOr type another name.` + FOOT);
    }
    if (found.length > 1 || norm(found[0].name) !== norm(text)) {
      s.data.options = found.map(p => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon }));
      await setSess(phone, kind + '_choose', s.data);
      return send(phone, 'Which one?\n' + found.map((p, i) => `${i + 1} ${p.name}`).join('\n') + '\nExample: 1' + FOOT);
    }
    place = { id: found[0].id, name: found[0].name, lat: found[0].lat, lon: found[0].lon };
  }
  await placeChosen(phone, s, kind, place);
}
async function placeChosen(phone, s, kind, place) {
  if (place.id) bumpPlace(place.id);
  s.data[kind] = place; delete s.data.options;
  if (kind === 'pickup') return askStep(phone, 'drop', s.data);
  if (s.data.svc === 'PARCEL') return askStep(phone, 'size', s.data);
  return quoteRide(phone, s);
}

// ---------- QUOTE / BOOK ----------
async function quoteRide(phone, s) {
  const P = await prices(); const d = s.data;
  const learned = await learnedRoadKm(d.pickup, d.drop);
  d.km = roadKm(P, d.pickup, d.drop, learned);
  const f = rideFares(P, d.km, sast().h);
  d.fares = f;
  const shared = await isOn('ride_shared');
  let t = `${d.pickup.name} to ${d.drop.name}\n${d.km} km\n\n1 Private ${R(f.private)} - leave now\n   ${f.breakdown.private}`;
  if (shared) t += `\n2 Shared ${R(f.shared)} - wait for others`;
  if (d.svc === 'PRICE') return showRiderMenu(phone, t + '\n\nThis was a price check only.');
  t += `\n\nChoose.\nExample: 1` + FOOT;
  await setSess(phone, 'tier', d);
  send(phone, t);
}
async function quoteParcel(phone, s, size) {
  const P = await prices(); const d = s.data;
  const learned = await learnedRoadKm(d.pickup, d.drop);
  d.km = roadKm(P, d.pickup, d.drop, learned); d.size = size;
  d.price = parcelFare(P, d.km, size); d.tier = 'PRIVATE';
  await setSess(phone, 'confirm', d);
  send(phone, `Parcel ${size.toLowerCase()}\n${d.pickup.name} to ${d.drop.name}\n${d.km} km\nPrice ${R(d.price)}\nPay cash to the driver.\nThe receiver gets a PIN.\n\n1 Book now\n2 Change\nExample: 1` + FOOT);
}
const genPin = () => String(crypto.randomInt(1000, 10000));
async function createTrip(phone, d) {
  const P = await prices();
  const snapshot = { prices: { base: P.base, per_km: P.per_km, min_private: P.min_private, shared_div: P.shared_div, parcel_base: P.parcel_base, parcel_per_km: P.parcel_per_km, night_pct: P.night_pct, commission: P.commission }, km: d.km, night: isNight(P, sast().h), version: Date.now() };
  const row = await q(sb.from('trips').insert({
    service: d.svc, tier: d.tier, status: 'WAITING', rider_phone: phone,
    pickup_name: d.pickup.name, pickup_lat: d.pickup.lat, pickup_lon: d.pickup.lon,
    drop_name: d.drop.name, drop_lat: d.drop.lat, drop_lon: d.drop.lon,
    km: d.km, price: d.price, fare_snapshot: snapshot, commission_rate: P.commission,
    pay_method: 'CASH', start_pin: genPin(), delivery_pin: d.svc === 'PARCEL' ? genPin() : null, note: d.size || null
  }).select().single());
  await ev(row.id, 'CREATED', phone, { price: d.price });
  return row;
}

// ---------- DISPATCH (restart safe: driven by DB rows) ----------
async function eligibleDrivers(trip) {
  const P = await prices();
  const ds = await q(sb.from('drivers').select('*').eq('approval', 'APPROVED').eq('status', 'ONLINE').eq('blocked', false));
  const out = [];
  for (const dr of ds) {
    if ((trip.offered_to || []).includes(dr.phone)) continue;
    const bal = await balanceOf(dr.phone, 'driver');
    if (-bal > P.driver_credit_limit) continue;
    let dist = 9999;
    if (dr.last_lat != null && trip.pickup_lat != null) {
      dist = haversine(dr.last_lat, dr.last_lon, trip.pickup_lat, trip.pickup_lon);
      if (!dr.last_loc_at || Date.now() - new Date(dr.last_loc_at).getTime() > 30 * 60000) dist += 500;
    }
    out.push({ dr, dist });
  }
  return out.sort((a, b) => a.dist - b.dist);
}
async function offerNext(tripId) {
  const trip = await q(sb.from('trips').select('*').eq('id', tripId).single());
  if (trip.status !== 'WAITING') return;
  const P = await prices();
  const prev = (trip.offered_to || []).slice(-1)[0];
  if (prev) send(prev, `Offer #${trip.id} expired.`);
  const el = await eligibleDrivers(trip);
  if ((trip.offered_to || []).length >= P.max_offers || !el.length) {
    await sb.from('trips').update({ status: 'NO_DRIVER' }).eq('id', trip.id).eq('status', 'WAITING');
    await ev(trip.id, 'NO_DRIVER', 'bot');
    send(trip.rider_phone, 'Sorry, no driver is free now.\nTry again in a few minutes, or send HELP for a person.');
    toOwner(`ALERT: no driver for trip #${trip.id} ${trip.pickup_name} to ${trip.drop_name}`);
    return;
  }
  const pick = el[0].dr;
  const upd = await q(sb.from('trips').update({ offered_to: [...(trip.offered_to || []), pick.phone] }).eq('id', trip.id).eq('status', 'WAITING').select());
  if (!upd.length) return;
  await ev(trip.id, 'OFFER', pick.phone);
  const keep = r2(trip.price * (1 - pick.commission_rate));
  send(pick.phone, `NEW ${trip.service === 'PARCEL' ? 'PARCEL' : 'RIDE'} #${trip.id}\nFrom: ${trip.pickup_name}\nTo: ${trip.drop_name}\n${trip.km} km  ${R(trip.price)}  you keep ${R(keep)}\nCash trip.\n\n1 ACCEPT\n2 DECLINE`);
}
let ticking = false;
async function dispatchTick() {
  if (ticking || !connected) return; ticking = true;
  try {
    const P = await prices();
    const trips = await q(sb.from('trips').select('*').eq('status', 'WAITING').limit(25));
    for (const t of trips) {
      const age = Date.now() - new Date(t.updated_at).getTime();
      if (!(t.offered_to || []).length || age > P.offer_seconds * 1000) await offerNext(t.id).catch(e => log('offer fail', e.message));
    }
    const arrived = await q(sb.from('trips').select('*').eq('status', 'ARRIVED').limit(25));
    for (const t of arrived) {
      const wait = (Date.now() - new Date(t.arrived_at).getTime()) / 60000;
      if (wait > P.noshow_wait_min && !(t.fare_snapshot && t.fare_snapshot.noshow_prompted)) {
        await sb.from('trips').update({ fare_snapshot: { ...(t.fare_snapshot || {}), noshow_prompted: true } }).eq('id', t.id);
        send(t.driver_phone, `Rider not here after ${P.noshow_wait_min} min.\nReply NOSHOW to cancel with a fee, or keep waiting.`);
      }
    }
  } catch (e) { log('tick fail', e.message); } finally { ticking = false; }
}

// ---------- TRIP ACTIONS ----------
async function activeTripOfRider(p) {
  const r = await q(sb.from('trips').select('*').eq('rider_phone', p).in('status', ['WAITING', 'ACCEPTED', 'ARRIVED', 'ON_TRIP']).order('id', { ascending: false }).limit(1));
  return r[0] || null;
}
async function activeTripOfDriver(p) {
  const r = await q(sb.from('trips').select('*').eq('driver_phone', p).in('status', ['ACCEPTED', 'ARRIVED', 'ON_TRIP']).order('id', { ascending: false }).limit(1));
  return r[0] || null;
}
async function offeredToDriver(p) {
  const r = await q(sb.from('trips').select('*').eq('status', 'WAITING').is('driver_phone', null).order('id', { ascending: false }).limit(20));
  return r.find(t => (t.offered_to || []).slice(-1)[0] === p) || null;
}
async function driverAccept(d, trip) {
  const upd = await q(sb.from('trips').update({ driver_phone: d.phone, status: 'ACCEPTED' }).eq('id', trip.id).eq('status', 'WAITING').is('driver_phone', null).select());
  if (!upd.length) return send(d.phone, 'Sorry, that trip is gone.');
  await sb.from('drivers').update({ status: 'BUSY' }).eq('phone', d.phone);
  await ev(trip.id, 'ACCEPTED', d.phone);
  let eta = '';
  if (d.last_lat != null && trip.pickup_lat != null) {
    const mins = Math.max(2, Math.round(haversine(d.last_lat, d.last_lon, trip.pickup_lat, trip.pickup_lon) * 1.3 / 35 * 60));
    eta = `\nArrives in about ${mins} min.`;
  }
  const veh = await q(sb.from('vehicles').select('*').eq('driver_phone', d.phone).eq('active', true).limit(1)).catch(() => []);
  const v = veh[0] || {};
  send(trip.rider_phone, `Driver found.\n${d.name}\n${[v.colour, v.make_model].filter(Boolean).join(' ')} ${v.plate || ''}${eta}\nYour PIN: ${trip.start_pin}\nGive it to the driver when you start.\n\n1 Cancel  2 SOS  3 Share trip`);
  send(d.phone, `Accepted #${trip.id}.\nPickup: ${trip.pickup_name}\n${mapLink(trip.pickup_lat, trip.pickup_lon)}${trip.service === 'PARCEL' ? '\nParcel: ask for the delivery PIN at drop-off.' : ''}\n\n1 ARRIVED\n2 CANCEL (safe reasons)`);
}
async function driverRate(d) {
  const P = await prices();
  if (!(await isOn('commission_game'))) return d.commission_rate || P.commission;
  const c = await q(sb.from('trips').select('id').eq('driver_phone', d.phone).eq('status', 'COMPLETED').gte('completed_at', weekStartISO())).catch(() => []);
  const cx = await q(sb.from('trips').select('id').eq('cancel_by', d.phone).gte('updated_at', weekStartISO())).catch(() => []);
  return (c.length >= P.top_trips_week && cx.length === 0) ? P.commission_top : (d.commission_rate || P.commission);
}
async function finishTrip(d, trip) {
  const rate = await driverRate(d);
  const commission = r2(trip.price * rate);
  const upd = await q(sb.from('trips').update({ status: 'COMPLETED', completed_at: new Date().toISOString(), commission, commission_rate: rate, pay_status: 'PAID' }).eq('id', trip.id).eq('status', 'ON_TRIP').select());
  if (!upd.length) return send(d.phone, 'Trip already closed.');
  await postTx(d.phone, 'COMMISSION', 'driver', -commission, trip.id, `trip-${trip.id}-commission`, 'Cash trip commission', 'bot');
  await sb.from('drivers').update({ status: 'ONLINE', trips_total: (d.trips_total || 0) + 1 }).eq('phone', d.phone);
  await ev(trip.id, 'COMPLETED', d.phone, { commission });
  const bal = await balanceOf(d.phone, 'driver');
  send(d.phone, `Done #${trip.id}. Cash collected ${R(trip.price)}.\nCommission ${R(commission)}. You keep ${R(trip.price - commission)}.\nWallet ${bal < 0 ? 'owes ' + R(-bal) : R(bal)}.`);
  send(trip.rider_phone, `Receipt #${trip.id}\n${trip.pickup_name} to ${trip.drop_name}\n${trip.km} km  ${R(trip.price)} cash\nDriver ${d.name}\n\nRate your trip 1-5\nExample: 5`);
  await setSess(trip.rider_phone, 'rate', { tripId: trip.id });
  const P = await prices();
  if (-bal > P.driver_credit_limit) send(d.phone, `Your wallet owes ${R(-bal)}. Please pay commission to keep getting trips.`);
}
async function cancelTrip(trip, by, reason) {
  const P = await prices();
  const moving = ['ACCEPTED', 'ARRIVED'].includes(trip.status);
  const fee = (by === trip.rider_phone && moving) ? P.cancel_fee : 0;
  const upd = await q(sb.from('trips').update({ status: 'CANCELLED', cancel_by: by, cancel_reason: reason || null, cancel_fee: fee }).eq('id', trip.id).in('status', ['WAITING', 'ACCEPTED', 'ARRIVED']).select());
  if (!upd.length) return null;
  await ev(trip.id, 'CANCELLED', by, { reason, fee });
  if (trip.driver_phone) await sb.from('drivers').update({ status: 'ONLINE' }).eq('phone', trip.driver_phone);
  if (by === trip.rider_phone) {
    const r = await getRider(by); if (r) await sb.from('riders').update({ cancels: r.cancels + 1 }).eq('phone', by);
    if (trip.driver_phone) send(trip.driver_phone, `Trip #${trip.id} cancelled by rider.${fee ? ' Cancel fee ' + R(fee) + ' noted.' : ''}`);
  }
  return fee;
}
async function reassignAfterDriverCancel(trip, d, reason) {
  await sb.from('trips').update({ status: 'WAITING', driver_phone: null }).eq('id', trip.id).in('status', ['ACCEPTED', 'ARRIVED']);
  await sb.from('drivers').update({ status: 'ONLINE', cancels: (d.cancels || 0) + 1 }).eq('phone', d.phone);
  await ev(trip.id, 'DRIVER_CANCEL', d.phone, { reason });
  send(trip.rider_phone, 'Your driver cannot come. We are finding another driver.');
  offerNext(trip.id).catch(() => {});
}

// ---------- SAFETY ----------
async function sos(phone, trip) {
  const dr = trip && trip.driver_phone ? await getDriver(trip.driver_phone) : null;
  const rider = await getRider(phone);
  await sb.from('incidents').insert({ trip_id: trip ? trip.id : null, reported_by: phone, kind: 'SOS', detail: 'SOS pressed', last_lat: dr ? dr.last_lat : null, last_lon: dr ? dr.last_lon : null });
  toOwner(`SOS from ${phone}${trip ? ' trip #' + trip.id : ''}\n${trip ? trip.pickup_name + ' to ' + trip.drop_name : ''}\nDriver: ${dr ? dr.name + ' ' + dr.phone : '-'}\n${dr && dr.last_lat != null ? mapLink(dr.last_lat, dr.last_lon) : ''}`);
  if (rider && rider.emergency_contact) send(rider.emergency_contact, `Emergency alert from ${phone} on ${BRAND}. Please call them now.\n${dr && dr.last_lat != null ? mapLink(dr.last_lat, dr.last_lon) : ''}`);
  await audit(phone, 'SOS', trip ? trip.id : null, null);
}

// ---------- RATE LIMIT + DEDUPE ----------
const RL = new Map(); const SEEN = new Set();
function limited(phone, max) {
  const now = Date.now(); const a = (RL.get(phone) || []).filter(t => now - t < 60000); a.push(now); RL.set(phone, a);
  return a.length > max;
}

// ---------- INBOUND ----------
function extract(msg) {
  let m = msg.message; if (!m) return {};
  try { if (baileys.normalizeMessageContent) m = baileys.normalizeMessageContent(m) || m; } catch (e) {}
  const text = m.conversation || (m.extendedTextMessage && m.extendedTextMessage.text) || (m.imageMessage && m.imageMessage.caption) || '';
  const lm = m.locationMessage || m.liveLocationMessage;
  const loc = lm ? { lat: lm.degreesLatitude, lon: lm.degreesLongitude, name: lm.name || lm.address || '' } : null;
  return { text: String(text).trim(), loc, image: !!m.imageMessage, raw: msg };
}
async function senderPhone(msg) {
  const k = msg.key;
  const cand = [k.remoteJidAlt, k.participantAlt, k.remoteJid].filter(Boolean).find(j => /@s\.whatsapp\.net$/.test(j));
  if (cand) return cand.split('@')[0].split(':')[0];
  try {
    const lid = [k.remoteJid, k.participant].find(j => j && /@lid$/.test(j));
    const map = sock && sock.signalRepository && sock.signalRepository.lidMapping;
    if (lid && map && map.getPNForLID) { const pn = await map.getPNForLID(lid); if (pn) return String(pn).split('@')[0].split(':')[0]; }
  } catch (e) {}
  return null;
}
async function onMessage(msg) {
  if (!msg.message || msg.key.fromMe) return;
  const jid = msg.key.remoteJid || '';
  if (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;
  const id = msg.key.id; if (SEEN.has(id)) return; SEEN.add(id); if (SEEN.size > 3000) SEEN.clear();
  const phone = await senderPhone(msg);
  if (!phone) { log('no phone for', jid); return; }
  const P = await prices();
  if (limited(phone, P.rate_limit_per_min)) return;
  if (await isBlacklisted(phone)) return;
  const x = extract(msg);
  const isOwner = phone === OWNER;
  if (!isOwner && (await isOn('test_mode'))) return;
  try {
    if (isOwner && (await ownerRoute(phone, x))) return;
    const dr = await getDriver(phone);
    const sess = await getSess(phone);
    const riderMode = !!(sess.data && sess.data.mode === 'rider');
    if (dr && riderMode && upper(x.text) === 'DRIVER') { await setSess(phone, 'menu', {}); return send(phone, 'Driver mode. Send 1 for ONLINE.'); }
    if (dr && dr.approval !== 'PENDING' && !riderMode) return await driverRoute(phone, dr, x, sess);
    if (sess.step && sess.step.startsWith('d_')) return await driverRegister(phone, x, sess);
    if (upper(x.text) === 'DRIVER' && !dr) return await driverRegister(phone, x, sess);
    if (dr && dr.approval === 'PENDING') return send(phone, 'Your driver application is with the owner. We will message you when approved.\nHELP person');
    return await riderRoute(phone, x, sess);
  } catch (e) {
    log('route error', e.stack || e.message);
    send(phone, 'Sorry, something went wrong. Send 9 to start again, or HELP for a person.');
  }
}

// ---------- RIDER ----------
async function riderRoute(phone, x, sess) {
  const text = upper(x.text);
  const rider = await getRider(phone);
  if (!rider) {
    if (sess.step === 'consent' && text === '1') {
      await sb.from('riders').insert({ phone, popia_consent_at: new Date().toISOString(), referral_code: 'M' + phone.slice(-6) });
      send(phone, GUIDE.riderAfter);
      return showRiderMenu(phone);
    }
    await setSess(phone, 'consent', {});
    return send(phone, GUIDE.riderBefore);
  }
  if (rider.blocked) return;
  if (text === 'HOW' || text === 'TRAIN') return send(phone, GUIDE.riderAfter);
  if (text === 'HELP') { await sb.from('tickets').insert({ phone, topic: 'HELP', body: 'Rider asked for a person' }); toOwner(`HELP request from rider ${phone}`); return send(phone, 'A person will message you soon.'); }
  if (text === 'DELETE MY DATA') { toOwner(`POPIA delete request from ${phone}`); await sb.from('tickets').insert({ phone, topic: 'POPIA', body: 'Delete my data' }); return send(phone, 'Request received. The owner will confirm within 7 days.'); }

  if (sess.step === 'rate') {
    const n = parseInt(text, 10);
    if (n >= 1 && n <= 5) {
      const t = await q(sb.from('trips').select('*').eq('id', sess.data.tripId).single());
      await sb.from('trips').update({ rider_rating: n }).eq('id', t.id);
      await sb.from('ratings').insert({ trip_id: t.id, from_phone: phone, to_phone: t.driver_phone, stars: n });
      const dd = await getDriver(t.driver_phone); if (dd) await sb.from('drivers').update({ rating_sum: dd.rating_sum + n, rating_count: dd.rating_count + 1 }).eq('phone', dd.phone);
      await setSess(phone, 'after_rate', { trip: t });
      return send(phone, 'Thank you.\n1 Rebook the same trip\n2 Menu');
    }
    if (text === '9' || text === '0') return showRiderMenu(phone);
    return send(phone, 'Rate 1 to 5.\nExample: 5');
  }
  if (sess.step === 'after_rate') {
    if (text === '1') {
      const t = sess.data.trip;
      const d = { svc: t.service === 'PARCEL' ? 'PARCEL' : 'RIDE', pickup: { name: t.pickup_name, lat: t.pickup_lat, lon: t.pickup_lon }, drop: { name: t.drop_name, lat: t.drop_lat, lon: t.drop_lon } };
      await setSess(phone, 'tmp', d);
      return d.svc === 'PARCEL' ? askStep(phone, 'size', d) : quoteRide(phone, await getSess(phone));
    }
    return showRiderMenu(phone);
  }

  const active = await activeTripOfRider(phone);
  if (active && !['share_num', 'cancel_confirm'].includes(sess.step)) return riderTripMenu(phone, active, text);
  if (sess.step === 'share_num') {
    const n = normPhone(x.text);
    if (n.length >= 11 && active) {
      const dr = active.driver_phone ? await getDriver(active.driver_phone) : null;
      send(n, `${phone} shared a ${BRAND} trip with you.\n${active.pickup_name} to ${active.drop_name}\nDriver ${dr ? dr.name : '-'}\n${dr && dr.last_lat != null ? mapLink(dr.last_lat, dr.last_lon) : ''}`);
      await setSess(phone, 'menu', {});
      return send(phone, 'Shared.');
    }
    if (text === '0' || text === '9') { await setSess(phone, 'menu', {}); return send(phone, 'OK.'); }
    return send(phone, 'Type the number to share with.\nExample: 0721234567');
  }
  if (sess.step === 'cancel_confirm') {
    if (text === '1' && active) {
      const fee = await cancelTrip(active, phone, 'rider');
      await showRiderMenu(phone, fee ? `Cancelled. Cancel fee ${R(fee)} applies.` : 'Cancelled.');
    } else await showRiderMenu(phone, 'Trip kept.');
    return;
  }

  if (text === '9') return showRiderMenu(phone, 'Cancelled.');
  if (['MENU', 'HI', 'HELLO', 'START', 'HEY'].includes(text)) return showRiderMenu(phone);
  const s = sess; const step = s.step || 'menu';
  if (text === '0') {
    if (step === 'menu') return showRiderMenu(phone);
    const base = step.replace(/_choose|_pin/, '');
    const to = base === 'pickup' ? null : (base === 'drop' ? 'pickup' : PREV[base]);
    return to ? askStep(phone, to, s.data) : showRiderMenu(phone);
  }
  if (step === 'menu') {
    const list = (s.data && s.data.menu) || await riderMenuList();
    const key = list[parseInt(text, 10) - 1];
    if (!key) return showRiderMenu(phone);
    const a = RIDER_ACTIONS[key];
    if (a.fn === 'trips') return myTrips(phone);
    if (a.fn === 'support') { await sb.from('tickets').insert({ phone, topic: 'SUPPORT', body: 'Rider opened support' }); toOwner(`Support request from rider ${phone}`); return send(phone, 'A person will message you soon.'); }
    return askStep(phone, 'pickup', { svc: a.svc, mode: s.data && s.data.mode });
  }
  if (step === 'pickup' || step === 'drop') return handlePlaceText(phone, s, step, x.text, x.loc);
  if (step === 'pickup_pin' || step === 'drop_pin') return handlePlaceText(phone, s, step.replace('_pin', ''), x.loc ? '' : x.text, x.loc);
  if (step === 'pickup_choose' || step === 'drop_choose') {
    const kind = step.replace('_choose', '');
    const o = (s.data.options || [])[parseInt(text, 10) - 1];
    if (o) return placeChosen(phone, s, kind, o);
    return handlePlaceText(phone, s, kind, x.loc ? '' : x.text, x.loc);
  }
  if (step === 'tier') {
    const f = s.data.fares; const shared = await isOn('ride_shared');
    if (text === '1') { s.data.tier = 'PRIVATE'; s.data.price = f.private; }
    else if (text === '2' && shared) { s.data.tier = 'SHARED'; s.data.price = f.shared; }
    else return send(phone, 'Reply 1' + (shared ? ' or 2' : '') + '.\nExample: 1' + FOOT);
    await setSess(phone, 'confirm', s.data);
    return send(phone, `${s.data.tier === 'PRIVATE' ? 'Private' : 'Shared seat'} ${R(s.data.price)}\n${s.data.pickup.name} to ${s.data.drop.name}\nPay cash to the driver.\n\n1 Book now\n2 Change\nExample: 1` + FOOT);
  }
  if (step === 'size') {
    if (text === '1') return quoteParcel(phone, s, 'SMALL');
    if (text === '2') return quoteParcel(phone, s, 'MEDIUM');
    if (text === '3') { await sb.from('tickets').insert({ phone, topic: 'LARGE_PARCEL', body: `${s.data.pickup.name} to ${s.data.drop.name}` }); toOwner(`Large parcel quote request from ${phone}`); await showRiderMenu(phone); return send(phone, 'Send a photo of the item. A person will quote you.'); }
    return send(phone, PROMPT.size + FOOT);
  }
  if (step === 'confirm') {
    if (text === '1') {
      const trip = await createTrip(phone, s.data);
      await setSess(phone, 'menu', { mode: s.data.mode });
      send(phone, `Booked #${trip.id}. Finding your driver.\nYour PIN: ${trip.start_pin}\n${trip.delivery_pin ? 'Receiver PIN: ' + trip.delivery_pin + ' (give to the person receiving)\n' : ''}9 to cancel.`);
      offerNext(trip.id).catch(e => log('offer fail', e.message));
      return;
    }
    if (text === '2') return askStep(phone, 'pickup', { svc: s.data.svc, mode: s.data.mode });
    return send(phone, 'Reply 1 to book or 2 to change.' + FOOT);
  }
  return showRiderMenu(phone);
}
async function riderTripMenu(phone, trip, text) {
  if (trip.status === 'WAITING') {
    if (text === '9' || text === '1' || text === 'CANCEL') { await cancelTrip(trip, phone, 'rider'); return showRiderMenu(phone, 'Cancelled.'); }
    return send(phone, `Finding a driver for #${trip.id}.\n9 Cancel`);
  }
  if (text === '1' || text === 'CANCEL' || text === '9') { await setSess(phone, 'cancel_confirm', {}); const P = await prices(); return send(phone, `Cancel the trip? ${trip.status === 'ON_TRIP' ? 'You are on the trip.' : 'A cancel fee of ' + R(P.cancel_fee) + ' applies.'}\n1 Yes cancel\n2 No keep`); }
  if (text === '2' || text === 'SOS') { await sos(phone, trip); return send(phone, 'SOS sent to the owner and your emergency contact. Stay safe.'); }
  if (text === '3' || text === 'SHARE') { await setSess(phone, 'share_num', {}); return send(phone, 'Type the number to share your trip with.\nExample: 0721234567'); }
  return send(phone, `Trip #${trip.id}: ${trip.status.replace('_', ' ')}\nYour PIN: ${trip.start_pin}\n1 Cancel  2 SOS  3 Share trip`);
}
async function myTrips(phone) {
  const r = await q(sb.from('trips').select('id,status,pickup_name,drop_name,price,created_at').eq('rider_phone', phone).order('id', { ascending: false }).limit(5));
  if (!r.length) return send(phone, 'No trips yet. Send MENU to book.');
  send(phone, 'Your last trips\n' + r.map(t => `#${t.id} ${dayKey(new Date(t.created_at).getTime())} ${t.pickup_name} to ${t.drop_name} ${R(t.price)} ${t.status}`).join('\n') + '\n\nMENU to book');
}

// ---------- DRIVER REGISTRATION ----------
const DOCS = [['ID', 'Send a photo of your ID.'], ['LICENCE', 'Send a photo of your driving licence.'], ['PRDP', 'Send a photo of your PrDP.'], ['CAR', 'Send a photo of your car showing the number plate.']];
async function saveDoc(phone, kind, msg) {
  const buf = await baileys.downloadMediaMessage(msg, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage });
  const bucket = kind === 'CAR' ? 'car-photos' : 'driver-docs';
  const p = `${phone}/${kind}-${Date.now()}.jpg`;
  const { error } = await sb.storage.from(bucket).upload(p, buf, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  await sb.from('documents').insert({ owner_phone: phone, owner_type: kind === 'CAR' ? 'vehicle' : 'driver', doc_type: kind, storage_path: bucket + '/' + p });
}
async function driverRegister(phone, x, sess) {
  const text = x.text; const T = upper(text);
  if (T === '9') { await setSess(phone, 'menu', {}); return send(phone, 'Cancelled.'); }
  if (!sess.step || !sess.step.startsWith('d_')) {
    await setSess(phone, 'd_name', {});
    send(phone, GUIDE.driverBefore);
    return send(phone, 'What is your full name?\nExample: Thabo Mokoena');
  }
  const d = sess.data;
  if (sess.step === 'd_name') { if (text.length < 3) return send(phone, 'Type your full name.'); d.name = text.slice(0, 60); await setSess(phone, 'd_plate', d); return send(phone, 'Car number plate?\nExample: CA 123 GP'); }
  if (sess.step === 'd_plate') { d.plate = T.slice(0, 15); await setSess(phone, 'd_car', d); return send(phone, 'Car make, colour and seats?\nExample: Toyota Quantum white 4'); }
  if (sess.step === 'd_car') { d.car = text.slice(0, 60); await setSess(phone, 'd_consent', d); return send(phone, 'Do you agree to a licence and criminal record check, and that we keep your documents and your location while online?\n1 Yes I agree\n9 Cancel'); }
  if (sess.step === 'd_consent') {
    if (T !== '1') return send(phone, 'Reply 1 to agree or 9 to cancel.');
    await sb.from('drivers').upsert({ phone, name: d.name, approval: 'PENDING', popia_consent_at: new Date().toISOString(), vetting_consent_at: new Date().toISOString() });
    await sb.from('vehicles').upsert({ driver_phone: phone, make_model: d.car, plate: d.plate }, { onConflict: 'plate' }).then(() => {}, e => log('vehicle', e.message));
    d.docIdx = 0; await setSess(phone, 'd_docs', d);
    return send(phone, DOCS[0][1] + '\nExample: take a clear photo and send.');
  }
  if (sess.step === 'd_docs') {
    if (!x.image) return send(phone, DOCS[d.docIdx][1]);
    try { await saveDoc(phone, DOCS[d.docIdx][0], x.raw); } catch (e) { log('doc fail', e.message); return send(phone, 'Photo failed. Please send it again.'); }
    d.docIdx++;
    if (d.docIdx >= DOCS.length) {
      await setSess(phone, 'menu', {});
      toOwner(`NEW DRIVER: ${d.name} ${phone} ${d.plate}\nAPPROVE ${phone}`);
      return send(phone, 'Thank you. The owner will check your documents and message you.');
    }
    await setSess(phone, 'd_docs', d);
    return send(phone, `Got it. ${d.docIdx} of ${DOCS.length}.\n${DOCS[d.docIdx][1]}`);
  }
}

// ---------- DRIVER ----------
async function driverRoute(phone, dr, x, sess) {
  const T = upper(x.text);
  if (x.loc) { await sb.from('drivers').update({ last_lat: x.loc.lat, last_lon: x.loc.lon, last_loc_at: new Date().toISOString() }).eq('phone', phone); if (!x.text) return; }
  if (dr.approval !== 'APPROVED') return send(phone, 'Your account is not active. Send HELP for the owner.');
  if (T === 'HOW' || T === 'TRAIN') return send(phone, GUIDE.driverAfter);
  if (T === 'RIDER') { await setSess(phone, 'menu', { mode: 'rider' }); return send(phone, 'Rider mode. Send DRIVER to go back.'); }
  if (T === 'HELP') { await sb.from('tickets').insert({ phone, topic: 'DRIVER_HELP', body: 'Driver asked for a person' }); toOwner(`HELP from driver ${dr.name} ${phone}`); return send(phone, 'The owner will contact you.'); }
  const trip = await activeTripOfDriver(phone);
  const offer = trip ? null : await offeredToDriver(phone);

  if (sess.step === 'start_pin' && trip) {
    if (T === '0' || T === '9') { await setSess(phone, 'menu', {}); return send(phone, 'OK.'); }
    if (T === trip.start_pin) {
      await sb.from('trips').update({ status: 'ON_TRIP', started_at: new Date().toISOString() }).eq('id', trip.id).eq('status', 'ARRIVED');
      await ev(trip.id, 'STARTED', phone); await setSess(phone, 'menu', {});
      send(trip.rider_phone, 'Trip started. 2 SOS  3 Share trip');
      return send(phone, `Started #${trip.id}.\nDrop-off: ${trip.drop_name}\n${mapLink(trip.drop_lat, trip.drop_lon)}\n\n1 DONE when you arrive`);
    }
    return send(phone, 'Wrong PIN. Ask the rider for the 4-digit PIN.');
  }
  if (sess.step === 'deliv_pin' && trip) {
    if (T === trip.delivery_pin) { await setSess(phone, 'menu', {}); return finishTrip(dr, trip); }
    if (T === '0' || T === '9') { await setSess(phone, 'menu', {}); return send(phone, 'OK.'); }
    return send(phone, 'Wrong delivery PIN. Ask the receiver.');
  }
  if (sess.step === 'cashout') {
    await setSess(phone, 'menu', {});
    if (T !== '1') return send(phone, 'OK.');
    const bal = await balanceOf(phone, 'driver'); const P = await prices();
    if (bal < P.cashout_min) return send(phone, 'Balance too low.');
    const p = await q(sb.from('payouts').insert({ driver_phone: phone, amount: bal }).select().single());
    await postTx(phone, 'PAYOUT', 'driver', -bal, null, `payout-${p.id}`, 'Cashout request', 'bot');
    toOwner(`PAYOUT #${p.id} ${dr.name} ${R(bal)}\nPAYOUTDONE ${p.id} (PIN first)`);
    return send(phone, `Cashout of ${R(bal)} requested. The owner pays on Friday.`);
  }

  if (trip) {
    if (T === '1' || T === 'ARRIVED') {
      if (trip.status === 'ACCEPTED') { await sb.from('trips').update({ status: 'ARRIVED', arrived_at: new Date().toISOString() }).eq('id', trip.id).eq('status', 'ACCEPTED'); await ev(trip.id, 'ARRIVED', phone); send(trip.rider_phone, `Your driver has arrived. PIN ${trip.start_pin}. Give it to the driver.`); return send(phone, 'Rider told.\n1 START (then type the rider PIN)'); }
      if (trip.status === 'ARRIVED') { await setSess(phone, 'start_pin', {}); return send(phone, 'Type the rider 4-digit PIN.'); }
      if (trip.status === 'ON_TRIP') { if (trip.service === 'PARCEL') { await setSess(phone, 'deliv_pin', {}); return send(phone, 'Type the receiver delivery PIN.'); } return finishTrip(dr, trip); }
    }
    if (T === 'START' && trip.status === 'ARRIVED') { await setSess(phone, 'start_pin', {}); return send(phone, 'Type the rider 4-digit PIN.'); }
    if (T === 'DONE' && trip.status === 'ON_TRIP') { if (trip.service === 'PARCEL') { await setSess(phone, 'deliv_pin', {}); return send(phone, 'Type the receiver delivery PIN.'); } return finishTrip(dr, trip); }
    if (T === 'NOSHOW' && trip.status === 'ARRIVED') {
      const P = await prices();
      await sb.from('trips').update({ status: 'NO_SHOW', cancel_fee: P.noshow_fee, cancel_by: phone }).eq('id', trip.id).eq('status', 'ARRIVED');
      await sb.from('drivers').update({ status: 'ONLINE' }).eq('phone', phone);
      const r = await getRider(trip.rider_phone); if (r) await sb.from('riders').update({ no_shows: r.no_shows + 1, blocked: r.no_shows + 1 >= P.max_noshows }).eq('phone', r.phone);
      send(trip.rider_phone, `Trip cancelled: no-show. Fee ${R(P.noshow_fee)} applies.`);
      return send(phone, `No-show recorded. Fee ${R(P.noshow_fee)} noted.`);
    }
    if ((T === '2' || T === 'CANCEL') && trip.status !== 'ON_TRIP') { await reassignAfterDriverCancel(trip, dr, 'driver'); return send(phone, 'Cancelled. No penalty for safety reasons. You are ONLINE again.'); }
    if (T === 'SOS') { await sos(phone, trip); return send(phone, 'SOS sent to the owner.'); }
    return send(phone, `Trip #${trip.id}: ${trip.status.replace('_', ' ')}\n${trip.status === 'ACCEPTED' ? '1 ARRIVED  2 CANCEL' : trip.status === 'ARRIVED' ? '1 START  NOSHOW' : '1 DONE  SOS'}`);
  }
  if (offer) {
    if (T === '1' || T === 'ACCEPT') return driverAccept(dr, offer);
    if (T === '2' || T === 'DECLINE') { await sb.from('drivers').update({ declines: dr.declines + 1 }).eq('phone', phone); send(phone, 'Declined.'); return offerNext(offer.id); }
    return send(phone, `Offer #${offer.id} waiting.\n1 ACCEPT  2 DECLINE`);
  }
  const online = dr.status === 'ONLINE';
  if (T === '1' || T === 'ONLINE' || T === 'OFFLINE') {
    if (T === 'OFFLINE' || (T === '1' && online)) { await sb.from('drivers').update({ status: 'OFFLINE' }).eq('phone', phone); return send(phone, 'You are OFFLINE.'); }
    const bal = await balanceOf(phone, 'driver'); const P = await prices();
    if (-bal > P.driver_credit_limit) return send(phone, `Your wallet owes ${R(-bal)}. Pay commission first, then send ONLINE.`);
    await sb.from('drivers').update({ status: 'ONLINE', online_since: new Date().toISOString() }).eq('phone', phone);
    return send(phone, 'You are ONLINE.\nShare your location so we can match you: tap + then Location.');
  }
  if (T === '2' || T === 'EARNINGS') {
    const t = await q(sb.from('trips').select('price,commission').eq('driver_phone', phone).eq('status', 'COMPLETED').gte('completed_at', dayStartISO()));
    const w = await q(sb.from('trips').select('price,commission').eq('driver_phone', phone).eq('status', 'COMPLETED').gte('completed_at', weekStartISO()));
    const sum = a => a.reduce((s, r) => s + Number(r.price) - Number(r.commission || 0), 0);
    return send(phone, `Earnings\nToday ${t.length} trips ${R(sum(t))}\nThis week ${w.length} trips ${R(sum(w))}`);
  }
  if (T === '3' || T === 'WALLET') { const b = await balanceOf(phone, 'driver'); return send(phone, b < 0 ? `Wallet: you owe ${R(-b)} commission.` : `Wallet: ${R(b)}.\nSend CASHOUT to withdraw (minimum R100).`); }
  if (T === '4' || T === 'SUPPORT') { await sb.from('tickets').insert({ phone, topic: 'DRIVER_SUPPORT', body: 'Driver asked support' }); toOwner(`Support from driver ${dr.name} ${phone}`); return send(phone, 'The owner will contact you.'); }
  if (T === 'CASHOUT' || T === '5') {
    const b = await balanceOf(phone, 'driver'); const P = await prices();
    if (!dr.bank_verified) return send(phone, 'Your bank is not verified yet. Send HELP and the owner will do it.');
    if (b < P.cashout_min) return send(phone, `Minimum cashout is ${R(P.cashout_min)}. You have ${R(Math.max(0, b))}.`);
    await setSess(phone, 'cashout', {}); return send(phone, `Cash out ${R(b)}?\n1 Yes\n2 No`);
  }
  return send(phone, `${BRAND} driver\n1 ${online ? 'OFFLINE' : 'ONLINE'}\n2 EARNINGS\n3 WALLET\n4 SUPPORT\n5 CASHOUT\nYou are ${dr.status}.`);
}

// ---------- OWNER ----------
async function ownerRoute(phone, x) {
  const raw = x.text; if (!raw) return false;
  const T = upper(raw); const sess = await getSess(phone);
  const pend = sess.data && sess.data.pending;
  if (pend) {
    if (T === 'YES') { await setSess(phone, 'menu', { ...sess.data, pending: null }); await ownerExec(pend); return true; }
    if (T === 'NO' || T === '9') { await setSess(phone, 'menu', { ...sess.data, pending: null }); send(phone, 'Cancelled.'); return true; }
  }
  const w = raw.trim().split(/\s+/); const c = upper(w[0]); const a = w.slice(1);
  const pinOk = () => sess.data && sess.data.pinUntil && sess.data.pinUntil > Date.now();
  const confirm = async (obj, text) => { await setSess(phone, 'menu', { ...sess.data, pending: obj }); send(phone, `${text}\nReply YES to confirm, NO to cancel.`); };
  switch (c) {
    case 'HELP': send(phone, OWNER_HELP[upper(a[0] || 'ROOT')] || OWNER_HELP.ROOT); return true;
    case 'PIN':
      if (OWNER_PIN && a[0] === OWNER_PIN) { await setSess(phone, 'menu', { ...sess.data, pinUntil: Date.now() + 300000 }); send(phone, 'Money unlocked for 5 minutes.'); await audit(phone, 'PIN_OK'); }
      else { send(phone, 'Wrong PIN.'); await audit(phone, 'PIN_FAIL'); }
      return true;
    case 'STATUS': send(phone, `Bot connected: ${connected}\nQueue: ${sendQ.length}\nPrices: ${Object.keys(await prices()).length}\nTime: ${new Date().toISOString()}`); return true;
    case 'LIVE': { const t = await q(sb.from('trips').select('id,status,pickup_name,drop_name,driver_phone,price').in('status', ['WAITING', 'ACCEPTED', 'ARRIVED', 'ON_TRIP']).order('id', { ascending: false }).limit(15)); send(phone, t.length ? 'LIVE\n' + t.map(r => `#${r.id} ${r.status} ${r.pickup_name} to ${r.drop_name} ${R(r.price)} ${r.driver_phone || '-'}`).join('\n') : 'No live trips.'); return true; }
    case 'DRIVERS': { const d = await q(sb.from('drivers').select('name,phone,status,approval').order('status').limit(40)); send(phone, d.length ? 'DRIVERS\n' + d.map(r => `${r.name} ${r.phone} ${r.approval}/${r.status}`).join('\n') : 'No drivers.'); return true; }
    case 'PENDING': { const d = await q(sb.from('drivers').select('name,phone').eq('approval', 'PENDING')); const out = []; for (const r of d) { const docs = await q(sb.from('documents').select('id').eq('owner_phone', r.phone)); out.push(`${r.name} ${r.phone} docs ${docs.length}/4`); } send(phone, out.length ? 'PENDING\n' + out.join('\n') + '\nAPPROVE <phone>' : 'None pending.'); return true; }
    case 'APPROVE': case 'SUSPEND': case 'UNSUSPEND': { const p = normPhone(a[0]); if (!p) { send(phone, `${c} <phone>`); return true; } await confirm({ type: c, phone: p }, `${c} driver ${p}?`); return true; }
    case 'BLACKLIST': { const p = normPhone(a[0]); if (!p) { send(phone, 'BLACKLIST <phone> <reason>'); return true; } await confirm({ type: 'BLACKLIST', phone: p, reason: a.slice(1).join(' ') }, `Blacklist ${p}?`); return true; }
    case 'UNBLACKLIST': await sb.from('blacklist').delete().eq('phone', normPhone(a[0])); await audit(phone, 'UNBLACKLIST', a[0]); send(phone, 'Done.'); return true;
    case 'DRIVER': { const p = normPhone(a[0]); const d = p ? await getDriver(p) : null; if (!d) return false; const b = await balanceOf(p, 'driver'); send(phone, `${d.name} ${p}\n${d.approval} ${d.status}\nTrips ${d.trips_total} cancels ${d.cancels} declines ${d.declines}\nRating ${d.rating_count ? (d.rating_sum / d.rating_count).toFixed(1) : '-'}\nWallet ${R(b)}\nBank verified ${d.bank_verified}`); return true; }
    case 'RIDER': { const p = normPhone(a[0]); const r = p ? await getRider(p) : null; if (!r) { send(phone, 'Not found.'); return true; } send(phone, `${p}\nCancels ${r.cancels} no-shows ${r.no_shows}\nBlocked ${r.blocked}\nRating ${r.rating_count ? (r.rating_sum / r.rating_count).toFixed(1) : '-'}`); return true; }
    case 'TRIP': { const t = await q(sb.from('trips').select('*').eq('id', Number(a[0]) || 0).maybeSingle()); if (!t) { send(phone, 'Not found.'); return true; } const e = await q(sb.from('trip_events').select('event').eq('trip_id', t.id).order('id')); send(phone, `#${t.id} ${t.status} ${t.service}/${t.tier}\n${t.pickup_name} to ${t.drop_name} ${t.km}km ${R(t.price)}\nRider ${t.rider_phone}\nDriver ${t.driver_phone || '-'}\n${e.map(z => z.event).join(' > ')}`); return true; }
    case 'DEBT': { const d = await q(sb.from('v_driver_balance').select('*').gt('owes', 0).order('owes', { ascending: false })); send(phone, d.length ? 'DEBT\n' + d.map(r => `${r.name} ${r.phone} owes ${R(r.owes)}`).join('\n') : 'No debt.'); return true; }
    case 'WALLET': { const p = normPhone(a[0]); send(phone, `Driver wallet ${p}: ${R(await balanceOf(p, 'driver'))}`); return true; }
    case 'PAYOUTS': { const d = await q(sb.from('payouts').select('*').eq('status', 'REQUESTED')); send(phone, d.length ? 'PAYOUTS\n' + d.map(r => `#${r.id} ${r.driver_phone} ${R(r.amount)}`).join('\n') + '\nPAYOUTDONE <id> (PIN)' : 'No payouts waiting.'); return true; }
    case 'PAYOUTDONE': case 'PAYOUTFAIL': case 'CREDIT': {
      if (!pinOk()) { send(phone, 'Money action. Send PIN <code> first.'); return true; }
      if (c === 'CREDIT') { const p = normPhone(a[0]); const amt = Number(a[1]); if (!p || !isFinite(amt) || !amt) { send(phone, 'CREDIT <phone> <amount> <note>'); return true; } await confirm({ type: 'CREDIT', phone: p, amount: amt, note: a.slice(2).join(' ') }, `Adjust driver ${p} wallet by ${R(amt)}?`); return true; }
      await confirm({ type: c, id: Number(a[0]) }, `${c} #${a[0]}?`); return true;
    }
    case 'BANKOK': await confirm({ type: 'BANKOK', phone: normPhone(a[0]) }, `Mark bank verified for ${a[0]}?`); return true;
    case 'PRICES': { const p = await prices(true); send(phone, 'PRICES\n' + Object.entries(p).map(([k, v]) => `${k} ${v}`).join('\n')); return true; }
    case 'PRICE': { if (a.length < 2) { send(phone, 'PRICE <key> <value>'); return true; } const v = Number(a[1]); if (!isFinite(v)) { send(phone, 'Value must be a number.'); return true; } const p = await prices(); if (!(a[0] in p)) { send(phone, 'Unknown key. Send PRICES.'); return true; } await confirm({ type: 'PRICE', key: a[0], value: v }, `Change ${a[0]} from ${p[a[0]]} to ${v}? New bookings only.`); return true; }
    case 'SWITCHES': { const s = await switches(true); send(phone, 'SWITCHES\n' + Object.values(s).sort((x1, y1) => x1.launch_phase - y1.launch_phase).map(z => `${z.enabled ? 'ON ' : 'off'} ${z.key} (phase ${z.launch_phase})`).join('\n')); return true; }
    case 'SWITCH': { const k = a[0]; const v = upper(a[1]); if (!k || !['ON', 'OFF'].includes(v)) { send(phone, 'SWITCH <key> ON|OFF'); return true; } await confirm({ type: 'SWITCH', key: k, on: v === 'ON' }, `Turn ${k} ${v}?`); return true; }
    case 'TESTMODE': await confirm({ type: 'SWITCH', key: 'test_mode', on: upper(a[0]) === 'ON' }, `Test mode ${upper(a[0])}? Riders and drivers are ignored while ON.`); return true;
    case 'BROADCAST': { const who = upper(a[0]); const body = a.slice(1).join(' '); if (!['DRIVERS', 'RIDERS'].includes(who) || !body) { send(phone, 'BROADCAST DRIVERS|RIDERS <text>'); return true; } await confirm({ type: 'BROADCAST', who, body }, `Send to all ${who}:\n"${body}"`); return true; }
    case 'REPORT': await sendReport(upper(a[0]) === 'WEEK'); return true;
    case 'INCIDENTS': { const i = await q(sb.from('incidents').select('*').eq('status', 'OPEN').order('id', { ascending: false }).limit(10)); send(phone, i.length ? 'INCIDENTS\n' + i.map(r => `#${r.id} ${r.kind} ${r.reported_by} trip ${r.trip_id || '-'}`).join('\n') : 'No open incidents.'); return true; }
    case 'TICKETS': { const i = await q(sb.from('tickets').select('*').eq('status', 'OPEN').order('id', { ascending: false }).limit(10)); send(phone, i.length ? 'TICKETS\n' + i.map(r => `#${r.id} ${r.topic} ${r.phone}`).join('\n') + '\nCLOSE <id>' : 'No open tickets.'); return true; }
    case 'CLOSE': await sb.from('tickets').update({ status: 'CLOSED', closed_at: new Date().toISOString() }).eq('id', Number(a[0]) || 0); await audit(phone, 'CLOSE_TICKET', a[0]); send(phone, 'Closed.'); return true;
    case 'DOCS': { const d = await q(sb.from('v_expiring_documents').select('*').limit(20)); send(phone, d.length ? 'EXPIRING\n' + d.map(r => `${r.owner_phone} ${r.doc_type} ${r.expires_on}`).join('\n') : 'Nothing expiring in 30 days.'); return true; }
    default: return false;
  }
}
async function ownerExec(o) {
  try {
    switch (o.type) {
      case 'APPROVE': await sb.from('drivers').update({ approval: 'APPROVED', blocked: false }).eq('phone', o.phone); send(o.phone, GUIDE.driverAfter); break;
      case 'SUSPEND': await sb.from('drivers').update({ approval: 'SUSPENDED', status: 'OFFLINE' }).eq('phone', o.phone); send(o.phone, 'Your account is paused. Contact the owner.'); break;
      case 'UNSUSPEND': await sb.from('drivers').update({ approval: 'APPROVED' }).eq('phone', o.phone); send(o.phone, 'Your account is active again.'); break;
      case 'BLACKLIST': await sb.from('blacklist').upsert({ phone: o.phone, reason: o.reason, added_by: OWNER }); break;
      case 'BANKOK': await sb.from('drivers').update({ bank_verified: true }).eq('phone', o.phone); break;
      case 'PRICE': await sb.from('prices').update({ value: o.value, updated_by: OWNER }).eq('key', o.key); await prices(true); break;
      case 'SWITCH': await sb.from('feature_switches').update({ enabled: o.on, changed_by: OWNER, updated_at: new Date().toISOString() }).eq('key', o.key); await switches(true); break;
      case 'CREDIT': await postTx(o.phone, 'ADJUSTMENT', 'driver', o.amount, null, null, o.note, OWNER); break;
      case 'PAYOUTDONE': { await sb.from('payouts').update({ status: 'PAID', paid_at: new Date().toISOString(), approved_by: OWNER, approved_at: new Date().toISOString() }).eq('id', o.id); const p = await q(sb.from('payouts').select('*').eq('id', o.id).single()); send(p.driver_phone, `Payout of ${R(p.amount)} has been paid.`); break; }
      case 'PAYOUTFAIL': { const p = await q(sb.from('payouts').select('*').eq('id', o.id).single()); await sb.from('payouts').update({ status: 'FAILED' }).eq('id', o.id); await postTx(p.driver_phone, 'PAYOUT_REVERSAL', 'driver', p.amount, null, `payout-${o.id}-reversal`, 'Failed payout returned', OWNER); send(p.driver_phone, `Payout failed. ${R(p.amount)} is back in your wallet.`); break; }
      case 'BROADCAST': {
        const list = o.who === 'DRIVERS' ? await q(sb.from('drivers').select('phone').eq('approval', 'APPROVED')) : await q(sb.from('riders').select('phone').eq('blocked', false));
        list.forEach(r => send(r.phone, `${BRAND}: ${o.body}`)); toOwner(`Broadcast queued to ${list.length}.`); break;
      }
    }
    await audit(OWNER, o.type, o.phone || o.key || o.id || o.who, o);
    if (o.type !== 'BROADCAST') toOwner('Done: ' + o.type);
  } catch (e) { log('owner exec fail', e.message); toOwner('Failed: ' + e.message); }
}
async function sendReport(week) {
  const since = week ? weekStartISO() : dayStartISO();
  const t = await q(sb.from('trips').select('status,price,commission').gte('created_at', since));
  const done = t.filter(r => r.status === 'COMPLETED');
  const gross = done.reduce((s, r) => s + Number(r.price), 0), com = done.reduce((s, r) => s + Number(r.commission || 0), 0);
  const lost = t.filter(r => ['CANCELLED', 'NO_DRIVER', 'NO_SHOW'].includes(r.status)).length;
  const debt = await q(sb.from('v_driver_balance').select('owes').gt('owes', 0));
  const docs = await q(sb.from('v_expiring_documents').select('id'));
  const pend = await q(sb.from('drivers').select('phone').eq('approval', 'PENDING'));
  toOwner(`${week ? 'WEEK' : 'TODAY'} REPORT\nTrips ${t.length}, done ${done.length}, lost ${lost}\nGross ${R(gross)}\nCommission ${R(com)}\nDrivers owing ${R(debt.reduce((s, r) => s + Number(r.owes), 0))} (${debt.length})\nDrivers waiting approval ${pend.length}\nDocs expiring ${docs.length}`);
}
async function dailyJobs() {
  const s = sast(); if (s.h !== 7 || s.mi > 4) return;
  const row = await q(sb.from('sessions').select('data').eq('phone', '_sys').maybeSingle()).catch(() => null);
  if (row && row.data && row.data.lastReport === dayKey()) return;
  await sb.from('sessions').upsert({ phone: '_sys', step: 'sys', data: { lastReport: dayKey() } });
  await sendReport(false);
}

// ---------- WHATSAPP CONNECTION (old style: QR page + pairing code) ----------
let currentQR = null, lastCode = null, lastCodeAt = 0, codeBusy = false, retry = 0, starting = false, gen = 0;
let registered = false, lastConnectedAt = Date.now(), lastRestartAt = 0, restartTimer = null, pairTimer = null;
let setupProblem = 'starting';
function killSock() {
  const s = sock; sock = null; connected = false; if (!s) return;
  try { s.ev.removeAllListeners(); } catch (e) {}
  try { s.end(undefined); } catch (e) {}
  try { s.ws && s.ws.close(); } catch (e) {}
}
function clearPair() { if (pairTimer) { clearInterval(pairTimer); pairTimer = null; } }
function scheduleStart(ms) {
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = setTimeout(() => { restartTimer = null; startSock().catch(e => log('startSock', e.message)); }, ms);
}
async function refreshCode(s, state, g) {
  if (codeBusy || g !== gen || state.creds.registered) return;
  if (lastCode && Date.now() - lastCodeAt < 60000) return;
  codeBusy = true;
  try { lastCode = await s.requestPairingCode(BOT_NUMBER); lastCodeAt = Date.now(); log('pairing code ready'); }
  catch (e) { log('pair code', e.message); }
  finally { codeBusy = false; }
}
async function startSock() {
  if (starting) return; starting = true;
  const myGen = ++gen; lastRestartAt = Date.now();
  try {
    killSock(); clearPair();
    if (!baileys) baileys = await import('baileys');
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { state, saveCreds } = await baileys.useMultiFileAuthState(AUTH_DIR);
    const { version } = await baileys.fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    if (myGen !== gen) return;
    const s = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), browser: ['Monthele Rides', 'Chrome', '1.0'], markOnlineOnConnect: false, syncFullHistory: false });
    sock = s; registered = !!state.creds.registered;
    s.ev.on('creds.update', () => { saveCreds().catch(e => log('creds', e.message)); });
    pairTimer = setInterval(() => { if (!connected) refreshCode(s, state, myGen); }, 25000);
    s.ev.on('connection.update', async u => {
      try {
        if (myGen !== gen) return;
        const { connection, lastDisconnect, qr } = u;
        if (connection) log('wa', connection);
        if (qr) { currentQR = qr; await refreshCode(s, state, myGen); }
        if (connection === 'open') {
          connected = true; registered = true; currentQR = null; lastCode = null; lastConnectedAt = Date.now(); retry = 0; clearPair();
          log('WhatsApp connected'); flushOutbox().catch(() => {});
        }
        if (connection === 'close') {
          connected = false; clearPair();
          const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode;
          if (code === baileys.DisconnectReason.loggedOut) {
            try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch (e) {}
            registered = false; currentQR = null; lastCode = null;
            log('logged out - auth cleared, new pairing needed'); scheduleStart(3000);
          } else {
            let delay = Math.min(60000, 2000 * Math.pow(2, Math.min(retry++, 5))) + Math.floor(Math.random() * 1000);
            if (code === baileys.DisconnectReason.connectionReplaced) delay = Math.max(delay, 30000);
            log('closed', code, 'restart in', delay); scheduleStart(delay);
          }
        }
      } catch (e) { log('conn.update', e.message); }
    });
    s.ev.on('messages.upsert', ({ messages, type }) => {
      if (myGen !== gen || type !== 'notify') return;
      for (const m of messages) onMessage(m).catch(e => log('msg fail', e.message));
    });
  } catch (e) { log('startSock error', e.stack || e.message); scheduleStart(5000); }
  finally { starting = false; }
}

// ---------- WEB SERVER (QR page like the old bot, plus keep alive) ----------
const page = body => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${BRAND}</title></head><body style="font-family:sans-serif;text-align:center;padding:16px">${body}</body></html>`;
function web() {
  const app = express();
  app.get('/', (req, res) => res.send(`${BRAND} LIVE`));
  app.get('/ping', (req, res) => res.send('OK'));
  app.get('/health', (req, res) => res.json({ ok: !setupProblem, connected, registered, problem: setupProblem || null, uptime: Math.round(process.uptime()) }));
  app.get('/qr', async (req, res) => {
    try {
      if (connected) return res.send(page('<h1>ALREADY LINKED</h1>'));
      if (setupProblem && setupProblem !== 'starting') return res.send(page(`<h2>Database not ready</h2><p>${String(setupProblem).replace(/</g, '&lt;')}</p><script>setTimeout(()=>location.reload(),10000)</script>`));
      if (!currentQR && !lastCode) return res.send(page('<h2>Generating...</h2><script>setTimeout(()=>location.reload(),4000)</script>'));
      let h = '<h2>Link the robot number 0650279030</h2>';
      if (currentQR) h += `<p>Option 1: WhatsApp, Linked devices, Link a device, scan:</p><img src="${await QRCode.toDataURL(currentQR)}" style="width:300px">`;
      if (lastCode) h += `<p>Option 2: Linked devices, Link a device, Link with phone number instead, type this code:</p><h1 style="letter-spacing:4px">${String(lastCode).replace(/(.{4})(?=.)/, '$1-')}</h1>`;
      h += '<script>setTimeout(()=>location.reload(),20000)</script>';
      res.send(page(h));
    } catch (e) { res.status(500).send('error'); }
  });
  app.use((err, req, res, next) => { log('express', err.message); try { res.status(500).send('error'); } catch (e) {} });
  app.listen(PORT, '0.0.0.0', () => log('web on', PORT));
}

const REQUIRED_TABLES = ['prices', 'feature_switches', 'riders', 'drivers', 'vehicles', 'trips', 'trip_events', 'wallets', 'wallet_transactions', 'payouts', 'places', 'place_aliases', 'road_distances', 'sessions', 'outbox', 'audit_logs', 'tickets', 'incidents', 'ratings', 'documents', 'blacklist'];
async function checkSetup() {
  const missing = [];
  for (const t of REQUIRED_TABLES) { const { error } = await sb.from(t).select('*', { head: true, count: 'exact' }).limit(1); if (error) missing.push(`${t} (${error.message})`); }
  if (missing.length) return 'Database not ready. Run monthele_schema_v2.sql in the Supabase SQL Editor. Problems: ' + missing.slice(0, 5).join('; ');
  const { error: e2 } = await sb.rpc('post_wallet_tx', { p_phone: '_check', p_owner_type: 'rider', p_type: 'ADJUSTMENT', p_amount: 0, p_key: 'startup-check-' + Date.now(), p_note: 'startup check', p_by: 'bot' });
  if (e2) return 'Wallet function problem: ' + e2.message;
  return '';
}
async function main() {
  web();
  try { initDb(); } catch (e) { setupProblem = e.message; log('SETUP ERROR:', e.message); return; }
  let ok = false;
  while (!ok) {
    try { setupProblem = await checkSetup(); } catch (e) { setupProblem = 'Cannot reach Supabase: ' + e.message; }
    if (setupProblem) { log('SETUP ERROR:', setupProblem); await sleep(30000); } else ok = true;
  }
  await seedMissingPrices(); await prices(true); await switches(true);
  log('Database OK. Starting WhatsApp.');
  await startSock();
  setInterval(async () => {
    try { if (ENV.RENDER_EXTERNAL_URL && typeof fetch === 'function') await fetch(ENV.RENDER_EXTERNAL_URL + '/ping', { signal: AbortSignal.timeout(15000) }); } catch (e) {}
  }, 240000);
  setInterval(() => {
    try {
      if (registered && !connected && !starting && Date.now() - lastConnectedAt > 120000 && Date.now() - lastRestartAt > 120000) { log('watchdog restarting WhatsApp'); scheduleStart(500); }
    } catch (e) { log('watchdog', e.message); }
  }, 60000);
  setInterval(dispatchTick, 10000);
  setInterval(flushOutbox, 30000);
  setInterval(() => dailyJobs().catch(e => log('daily fail', e.message)), 60000);
}
process.on('SIGTERM', () => { log('SIGTERM'); setTimeout(() => process.exit(0), 300); });
process.on('SIGINT', () => { setTimeout(() => process.exit(0), 300); });
process.on('uncaughtException', e => log('uncaught', e && e.stack || e));
process.on('unhandledRejection', e => log('unhandled', e && e.stack || e));
if (require.main === module) main().catch(e => { console.error('FATAL', e.message); process.exit(1); });
module.exports = { rideFares, parcelFare, roadKm, haversine, norm, isNight };
