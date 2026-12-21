// MONTHELE RIDES - CLEAN WORKING VERSION - PAIRING CODE
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');

const OWNER_NUMBER = '27654521450'; // Owner - change if needed
const PAIR_NUMBER = '27654521450'; // Number to pair - WITHOUT + , e.g 2765...
const AUTH_FOLDER = 'auth_clean';

let sock = null;
let pairingTimer = null;
let pairingAsked = false;
let bookings = {}; // in-memory bookings
let drivers = {}; // phone -> {name, available}
let clients = {}; // phone -> {name, step, booking}

async function startBot() {
  console.log('=== STARTING MONTHELE RIDES ===');
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);
  const { version } = await fetchLatestBaileysVersion();
  console.log('Baileys version:', version);

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    auth: state,
    browser: ['Monthele Rides', 'Chrome', '1.0'],
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  // FORCE PAIRING CODE - every 15 sec until registered
  const tryPairing = async () => {
    try {
      if (sock && !sock.authState.creds.registered && !pairingAsked) {
        console.log('>>> REQUESTING PAIRING CODE FOR ' + PAIR_NUMBER + ' <<<');
        const code = await sock.requestPairingCode(PAIR_NUMBER);
        console.log('========================================');
        console.log('=== PAIRING CODE FOR ' + PAIR_NUMBER + ': ' + code + ' ===');
        console.log('=== Go WhatsApp > Linked Devices > Link with phone number ===');
        console.log('========================================');
        pairingAsked = true;
        // Ask again in 60 sec if still not linked (code expires)
        setTimeout(() => { pairingAsked = false; }, 60000);
      }
    } catch (e) {
      console.log('Pairing error, will retry:', e.message);
      pairingAsked = false;
    }
  };

  if (pairingTimer) clearInterval(pairingTimer);
  pairingTimer = setInterval(tryPairing, 15000);
  setTimeout(tryPairing, 5000); // first try after 5 sec

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;
    console.log('Connection:', connection);

    if (connection === 'open') {
      console.log('=== ✅ CONNECTED - BOT IS LIVE ===');
      if (pairingTimer) clearInterval(pairingTimer);
      pairingAsked = false;
      // Tell owner bot is live
      try { await sock.sendMessage(OWNER_NUMBER + '@s.whatsapp.net', { text: '✅ Monthele Rides Bot is ONLINE' }); } catch {}
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Closed, code:', code, 'Reason:', lastDisconnect?.error?.message);
      if (code === DisconnectReason.loggedOut) {
        console.log('LOGGED OUT - deleting auth and restarting');
        try { fs.rmSync(AUTH_FOLDER, { recursive: true, force: true }); } catch {}
        pairingAsked = false;
        setTimeout(startBot, 3000);
      } else {
        console.log('Reconnecting in 3 sec...');
        setTimeout(startBot, 3000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages) {
      if (!m.message || m.key.fromMe) continue;
      const from = m.key.remoteJid;
      if (!from.endsWith('@s.whatsapp.net')) continue;
      const phone = from.split('@')[0];
      const text = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
      if (!text) continue;
      const lower = text.toLowerCase();
      console.log('MSG from', phone, ':', text);

      // CLIENT MENU
      if (lower === 'hi' || lower === 'hello' || lower === 'menu' || lower === '1') {
        await sock.sendMessage(from, { text: `🚕 *MONTHELE RIDES* 🚕\n\nWelcome! Choose:\n\n1️⃣ Book a Ride - type *BOOK*\n2️⃣ Become a Driver - type *DRIVER*\n3️⃣ Help - type *HELP*\n\nReply with BOOK to start.` });
        continue;
      }
      if (lower === 'book') {
        clients[phone] = { step: 'pickup' };
        await sock.sendMessage(from, { text: `📍 *BOOK A RIDE*\n\nWhere are you? Send your pickup location.\nExample: *Mbombela, Sonheuwel*` });
        continue;
      }
      if (clients[phone]?.step === 'pickup') {
        clients[phone].pickup = text; clients[phone].step = 'dropoff';
        await sock.sendMessage(from, { text: `✅ Pickup: ${text}\n\nWhere are you going? Send drop-off location.` });
        continue;
      }
      if (clients[phone]?.step === 'dropoff') {
        clients[phone].dropoff = text;
        const id = 'R' + Math.floor(1000 + Math.random() * 9000);
        bookings[id] = { id, client: phone, pickup: clients[phone].pickup, dropoff: text, status: 'waiting' };
        delete clients[phone];
        await sock.sendMessage(from, { text: `✅ *BOOKING ${id} CREATED*\n\n📍 From: ${bookings[id].pickup}\n🏁 To: ${bookings[id].dropoff}\n⏳ Waiting for a driver...\n\nWe will notify you when a driver accepts.` });
        // Notify owner + all drivers
        try { await sock.sendMessage(OWNER_NUMBER + '@s.whatsapp.net', { text: `🔔 *NEW BOOKING ${id}*\n📍 ${bookings[id].pickup} → ${bookings[id].dropoff}\nClient: ${phone}\nDrivers reply: *ACCEPT ${id}*` }); } catch {}
        for (const dPhone in drivers) {
          if (drivers[dPhone].available) {
            try { await sock.sendMessage(dPhone + '@s.whatsapp.net', { text: `🔔 *NEW RIDE ${id}*\n📍 ${bookings[id].pickup} → ${bookings[id].dropoff}\nReply *ACCEPT ${id}* to take it.` }); } catch {}
          }
        }
        continue;
      }
      if (lower.startsWith('accept ')) {
        const id = lower.split(' ')[1]?.toUpperCase();
        if (bookings[id] && bookings[id].status === 'waiting') {
          bookings[id].status = 'accepted'; bookings[id].driver = phone;
          await sock.sendMessage(from, { text: `✅ You accepted *${id}*\nClient: ${bookings[id].client}\n📍 ${bookings[id].pickup} → ${bookings[id].dropoff}\nCall client when you arrive.` });
          try { await sock.sendMessage(bookings[id].client + '@s.whatsapp.net', { text: `🚕 *DRIVER FOUND for ${id}*\nDriver: ${phone}\nHe will contact you soon.` }); } catch {}
        } else {
          await sock.sendMessage(from, { text: `❌ Booking ${id} not available.` });
        }
        continue;
      }
      if (lower === 'driver') {
        drivers[phone] = { available: true };
        await sock.sendMessage(from, { text: `🚗 *DRIVER REGISTERED*\n\nYou are now ONLINE.\nYou will get new ride alerts.\nTo accept: *ACCEPT R1234*\nTo go offline: *OFFLINE*` });
        continue;
      }
      if (lower === 'offline') {
        if (drivers[phone]) drivers[phone].available = false;
        await sock.sendMessage(from, { text: `You are now OFFLINE.` });
        continue;
      }
      if (lower === 'help') {
        await sock.sendMessage(from, { text: `🆘 *HELP*\n\nBOOK - Book a ride\nDRIVER - Become driver\nMENU - Main menu\nOwner: ${OWNER_NUMBER}` });
        continue;
      }
    }
  });
}

startBot().catch(e => { console.error('Fatal:', e); setTimeout(startBot, 5000); });
