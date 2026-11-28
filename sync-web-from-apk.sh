#!/bin/sh
set -eu

# ============================================================
# مزامنة نسخة المتصفح (public/) مع نسخة الـ APK الموجودة في
# android/app/src/main/assets/public
#
# نسخة الـ APK تُبنى من هذا المجلد (بعد npx cap sync android)،
# لذلك عند تعديل ملفات الويب داخل نسخة الأندرويد وبناء APK منها،
# نشغّل هذا السكربت لنقل نفس الملفات إلى public/ وتحديث المتصفح.
#
# يتم استثناء ملفات Cordova التي تخص تطبيق الأندرويد فقط.
# ============================================================

SRC="android/app/src/main/assets/public"
DST="public"

if [ ! -d "$SRC" ]; then
  echo "خطأ: لم يتم العثور على مجلد أصول الـ APK: $SRC" >&2
  exit 1
fi

echo "→ مزامنة نسخة المتصفح من نسخة الـ APK…"

mkdir -p "$DST"

# حذف الملفات القديمة من نسخة المتصفح كي لا تبقى ملفات منتهية الصلاحية.
find "$DST" -mindepth 1 -delete

# نسخ كل ملفات الـ APK إلى المتصفح، عدا ملفات Cordova الخاصة بالتطبيق فقط.
tar cf - -C "$SRC" \
  --exclude=cordova.js \
  --exclude=cordova_plugins.js \
  --exclude=./cordova.js \
  --exclude=./cordova_plugins.js \
  . | tar xpf - -C "$DST"

# إعادة تحديث بيانات اللعبة من ملف المصدر shared/ أيضاً،
# حتى تبقى نسخة المتصفح مطابقة لنسخة الخادم ونسخة الـ APK معاً.
if [ -d "shared" ]; then
  mkdir -p "$DST/shared"
  rm -rf "$DST/shared.tmp"
  cp -r shared "$DST/shared.tmp"
  rm -rf "$DST/shared"
  mv "$DST/shared.tmp" "$DST/shared"
fi

# ملاحظة: لا نعيد توليد الأيقونة/شاشة البداية من الصور المصدرية هنا،
# حتى ننسخ ملفاتها كما هي موجودة في نسخة الـ APK بالضبط.
# عند تغيير الصور المصدرية يُشغَّل `npm run update:assets` أولاً وهو
# الذي يحضر ملفات الأيقونة/شاشة البداية في الأندرويد والويب معاً.

echo "✅ تم تحديث نسخة المتصفح لتطابق نسخة الـ APK."
