#!/bin/bash
# مشغّل "زعيم الحارة" — لأجهزة Mac و Linux
cd "$(dirname "$0")"

clear
echo ""
echo "  ════════════════════════════════"
echo "        🎲  زعيم الحارة  🎲"
echo "  ════════════════════════════════"
echo ""

# تحقّق من وجود Node.js
if ! command -v node >/dev/null 2>&1; then
  echo "  ❌ Node.js غير مثبّت على جهازك."
  echo ""
  echo "  حمّله من هنا ثم أعد تشغيل هذا الملف:"
  echo "  👉  https://nodejs.org  (اختر النسخة LTS)"
  echo ""
  read -p "  اضغط Enter للإغلاق..."
  exit 1
fi

echo "  ✅ Node.js موجود ($(node -v))"
echo ""

# ثبّت الاعتماديات أول مرة فقط
if [ ! -d node_modules ]; then
  echo "  ⏳ تجهيز اللعبة لأول مرة (دقيقة تقريباً)..."
  npm install --silent
  echo "  ✅ جاهزة"
  echo ""
fi

echo "  🚀 جارٍ التشغيل..."
echo ""
node server/index.js
