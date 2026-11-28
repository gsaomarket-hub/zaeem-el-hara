#!/usr/bin/env bash
set -e

echo "=== تحديث أيقونة التطبيق وشاشة البداية من صورك المرفوعة ==="

# البحث عن ملف الأيقونة
ICON_FILE=""
if [ -f "icon 2.png" ]; then
  ICON_FILE="icon 2.png"
elif [ -f "icon2.png" ]; then
  ICON_FILE="icon2.png"
elif [ -f "icon.png" ]; then
  ICON_FILE="icon.png"
elif [ -f "public/assets/icons/icon 2.png" ]; then
  ICON_FILE="public/assets/icons/icon 2.png"
elif [ -f "public/assets/icons/icon.png" ]; then
  ICON_FILE="public/assets/icons/icon.png"
fi

# البحث عن ملف شاشة البداية (الأولوية لـ Splash screen.png)
SPLASH_FILE=""
if [ -f "Splash screen.png" ]; then
  SPLASH_FILE="Splash screen.png"
elif [ -f "Splash screen.jpg" ]; then
  SPLASH_FILE="Splash screen.jpg"
elif [ -f "splash screen.png" ]; then
  SPLASH_FILE="splash screen.png"
elif [ -f "Splash_screen.png" ]; then
  SPLASH_FILE="Splash_screen.png"
elif [ -f "splash_screen.png" ]; then
  SPLASH_FILE="splash_screen.png"
elif [ -f "Splash.png" ]; then
  SPLASH_FILE="Splash.png"
elif [ -f "splash.png" ]; then
  SPLASH_FILE="splash.png"
elif [ -f "1.jpg" ]; then
  SPLASH_FILE="1.jpg"
elif [ -f "1.jfif" ]; then
  SPLASH_FILE="1.jfif"
elif [ -f "1.png" ]; then
  SPLASH_FILE="1.png"
elif [ -f "splash.jpg" ]; then
  SPLASH_FILE="splash.jpg"
elif [ -f "splash.jfif" ]; then
  SPLASH_FILE="splash.jfif"
elif [ -f "public/assets/Splash screen.png" ]; then
  SPLASH_FILE="public/assets/Splash screen.png"
elif [ -f "public/assets/splash.jpg" ]; then
  SPLASH_FILE="public/assets/splash.jpg"
else
  # بحث مرن عن أي ملف يحمل اسم splash screen
  FOUND=$(find . -maxdepth 2 -iname "*splash*screen*" -type f 2>/dev/null | head -n 1)
  if [ -n "$FOUND" ]; then
    SPLASH_FILE="$FOUND"
  fi
fi

if [ -n "$ICON_FILE" ]; then
  echo "تم العثور على الأيقونة: $ICON_FILE"
  mkdir -p public/assets/icons
  convert "$ICON_FILE" public/assets/icons/icon.png
  convert "$ICON_FILE" public/assets/icons/icon.jpg
  convert "$ICON_FILE" -resize 64x64 public/favicon.png

  # مقاسات أيقونات أندرويد
  declare -A DENSITIES=( ["mdpi"]="48:108" ["hdpi"]="72:162" ["xhdpi"]="96:216" ["xxhdpi"]="144:324" ["xxxhdpi"]="192:432" )
  for d in "${!DENSITIES[@]}"; do
    IFS=":" read -r s fg <<< "${DENSITIES[$d]}"
    DIR="android/app/src/main/res/mipmap-$d"
    mkdir -p "$DIR"
    convert "$ICON_FILE" -resize "${s}x${s}!" "$DIR/ic_launcher.png"
    convert "$ICON_FILE" -resize "${s}x${s}!" "$DIR/ic_launcher_round.png"
    convert "$ICON_FILE" -resize "${fg}x${fg}!" "$DIR/ic_launcher_foreground.png"
  done
  echo "✅ تم تحديث الأيقونات في أندرويد والويب بنجاح."
else
  echo "⚠️ لم يتم العثور على ملف الأيقونة بعد."
fi

if [ -n "$SPLASH_FILE" ]; then
  echo "تم العثور على شاشة البداية: $SPLASH_FILE"
  mkdir -p public/assets
  cp -f "$SPLASH_FILE" public/assets/splash.png
  cp -f "$SPLASH_FILE" public/assets/splash.jpg
  cp -f "$SPLASH_FILE" public/assets/splash_official.png
  cp -f "$SPLASH_FILE" public/assets/splash_official.jpg
  cp -f "$SPLASH_FILE" "public/assets/Splash screen.png"

  # مقاسات شاشات التحميل لأندرويد بالطول (Portrait)
  declare -A PORT_SIZES=(
    ["port-mdpi"]="320x480"
    ["port-hdpi"]="480x800"
    ["port-xhdpi"]="720x1280"
    ["port-xxhdpi"]="960x1600"
    ["port-xxxhdpi"]="1280x1920"
  )
  for d in "${!PORT_SIZES[@]}"; do
    sz="${PORT_SIZES[$d]}"
    DIR="android/app/src/main/res/drawable-$d"
    mkdir -p "$DIR"
    convert "$SPLASH_FILE" -resize "${sz}^" -gravity center -extent "$sz" "$DIR/splash.png"
  done

  # مقاسات شاشات التحميل لأندرويد بالعرض (Landscape)
  declare -A LAND_SIZES=(
    ["land-mdpi"]="480x320"
    ["land-hdpi"]="800x480"
    ["land-xhdpi"]="1280x720"
    ["land-xxhdpi"]="1600x960"
    ["land-xxxhdpi"]="1920x1280"
  )
  for d in "${!LAND_SIZES[@]}"; do
    sz="${LAND_SIZES[$d]}"
    DIR="android/app/src/main/res/drawable-$d"
    mkdir -p "$DIR"
    convert "$SPLASH_FILE" -resize "${sz}^" -gravity center -extent "$sz" "$DIR/splash.png"
  done

  mkdir -p android/app/src/main/res/drawable
  convert "$SPLASH_FILE" -resize "720x1280^" -gravity center -extent "720x1280" android/app/src/main/res/drawable/splash.png
  echo "✅ تم تحديث شاشة التحميل الافتتاحية في أندرويد والويب بنجاح."
else
  echo "⚠️ لم يتم العثور على ملف شاشة البداية بعد."
fi

mkdir -p public/shared
cp -r shared/* public/shared/ 2>/dev/null || true
cp node_modules/socket.io/client-dist/socket.io.min.js public/socket.io.min.js 2>/dev/null || true

npx cap sync android
echo "🎉 تمت المزامنة بنجاح!"
