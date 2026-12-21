#!/bin/bash
# ============================================
# MONTHELE RIDES - monthele-bot
# Ga-Marishane, Sekhukhune, Limpopo
# Booking: 0650279030 | Email: selaomore@gmail.com
# Payshap / Standard Bank: 0799688463
# GitHub: selaomore / monthele-bot
# Stay The Course
# ============================================

# ---- CHANGE THESE 2 LINES ONLY IN STEP 3 ----
WHATSAPP_TOKEN="PASTE_YOUR_TOKEN_HERE"
PHONE_NUMBER_ID="PASTE_YOUR_ID_HERE"
# -----------------------------------
GITHUB_REPO="https://github.com/selaomore/monthele-bot.git"
BOT_NAME="monthele-bot"

echo "🚕 Starting Monthele Rides - monthele-bot..."

# 1. Update system
sudo apt update -y

# 2. Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs git

# 3. Check Node
node -v
npm -v

# 4. Install PM2 - keeps bot alive forever
sudo npm install -g pm2

# 5. Get your code from GitHub
if [ -d "monthele-bot" ]; then
  echo "Removing old folder..."
  rm -rf monthele-bot
fi
git clone $GITHUB_REPO
cd monthele-bot

# 6. Install bot packages
npm install

# 7. Save your secrets
export WHATSAPP_TOKEN="$WHATSAPP_TOKEN"
export PHONE_NUMBER_ID="$PHONE_NUMBER_ID"
export VERIFY_TOKEN="monthele123"
export PORT="3000"

echo "WHATSAPP_TOKEN=$WHATSAPP_TOKEN" > .env
echo "PHONE_NUMBER_ID=$PHONE_NUMBER_ID" >> .env
echo "VERIFY_TOKEN=monthele123" >> .env
echo "PORT=3000" >> .env

# 8. Open firewall
sudo ufw allow 3000/tcp || true
sudo iptables -I INPUT -p tcp --dport 3000 -j ACCEPT || true

# 9. Start bot forever
pm2 delete monthele-bot || true
pm2 start index.js --name monthele-bot
pm2 save
pm2 startup || true

echo ""
echo "✅ DONE! Monthele Rides - monthele-bot is LIVE!"
echo "🚕 Booking: 0650279030"
echo "📧 Email: selaomore@gmail.com"
echo "💰 Payshap: 0799688463"
echo "Check: pm2 status"
echo "Logs: pm2 logs monthele-bot"
echo "Stay The Course"
