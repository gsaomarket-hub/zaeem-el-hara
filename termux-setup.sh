#!/data/data/com.termux/files/usr/bin/bash
# ============================================================
#  زعيم الحارة — تجهيز وتشغيل اللعبة على هاتف أندرويد (Termux)
#  الاستخدام:  bash termux-setup.sh
# ============================================================

set -e
cd "$(dirname "$0")"

echo ""
echo "===================================="
echo "   زعيم الحارة - تجهيز الهاتف"
echo "===================================="
echo ""

# 1) تثبيت Node.js إن لم يكن موجوداً
if ! command -v node >/dev/null 2>&1; then
  echo "[1/4] تثبيت Node.js ..."
  pkg update -y
  pkg install -y nodejs-lts
else
  echo "[1/4] Node.js موجود: $(node -v)"
fi

# 2) تثبيت مكتبات اللعبة
if [ ! -d node_modules ]; then
  echo "[2/4] تثبيت مكتبات اللعبة (مرة واحدة فقط) ..."
  npm install --omit=dev
else
  echo "[2/4] المكتبات مثبّتة."
fi

# 3) منع أندرويد من إيقاف الخادم عند إطفاء الشاشة
echo "[3/4] تثبيت الخادم في الخلفية ..."
termux-wake-lock 2>/dev/null || true

# 4) إن كانت نسخة قديمة تعمل، أوقفها أولاً
if command -v pkill >/dev/null 2>&1; then
  pkill -f "node server/index.js" 2>/dev/null || true
  sleep 1
fi

echo "[4/4] العناوين المتاحة:"
echo ""
IPS=$(ip -4 addr 2>/dev/null | grep -oE 'inet [0-9.]+' | awk '{print $2}' | grep -v '^127\.') || true
if [ -n "$IPS" ]; then
  for ip in $IPS; do
    echo "   لأصدقائك:  http://$ip:3000"
  done
else
  echo "   (تعذّر قراءة عنوان الشبكة - شغّل الواي فاي أو نقطة الاتصال)"
fi
echo "   على هذا الهاتف:  http://localhost:3000"
echo ""
echo "لإيقاف اللعبة: اضغط Ctrl + C"
echo "===================================="
echo ""

node server/index.js
