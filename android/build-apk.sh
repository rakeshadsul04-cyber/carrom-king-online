#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="${ROOT_DIR}/android"
BUILD_DIR="${ANDROID_DIR}/build"
ASSETS_DIR="${ANDROID_DIR}/assets"
DIST_DIR="${ROOT_DIR}/dist"
OUT_APK="${DIST_DIR}/carrom-king-v1.1.1.apk"
KEYSTORE="${ANDROID_DIR}/carrom-king.keystore"

SDK_ROOT="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="${SDK_ROOT}/build-tools/35.0.0"
PLATFORM_JAR="${SDK_ROOT}/platforms/android-35/android.jar"

AAPT2="${BUILD_TOOLS}/aapt2"
D8="${BUILD_TOOLS}/d8"
ZIPALIGN="${BUILD_TOOLS}/zipalign"
APKSIGNER="${BUILD_TOOLS}/apksigner"

echo "1) Generating mipmap app icons..."
python3 "${ANDROID_DIR}/generate_icons.py"

echo "2) Staging offline web assets..."
rm -rf "${BUILD_DIR}" "${ASSETS_DIR}"
mkdir -p "${BUILD_DIR}/compiled_res" "${BUILD_DIR}/gen" "${BUILD_DIR}/classes" "${BUILD_DIR}/dex" "${ASSETS_DIR}/shared" "${DIST_DIR}"

cp "${ROOT_DIR}/public/index.html" "${ASSETS_DIR}/index.html"
cp "${ROOT_DIR}/public/styles.css" "${ASSETS_DIR}/styles.css"
cp "${ROOT_DIR}/public/qr.js" "${ASSETS_DIR}/qr.js"
cp "${ROOT_DIR}/public/audio.js" "${ASSETS_DIR}/audio.js"
cp "${ROOT_DIR}/public/client.js" "${ASSETS_DIR}/client.js"
cp "${ROOT_DIR}/shared/engine.js" "${ASSETS_DIR}/shared/engine.js"

echo "3) Compiling Android resources with aapt2..."
"${AAPT2}" compile --dir "${ANDROID_DIR}/res" -o "${BUILD_DIR}/compiled_res/res.zip"

echo "4) Linking base APK and generating R.java..."
"${AAPT2}" link \
  -o "${BUILD_DIR}/base.apk" \
  -I "${PLATFORM_JAR}" \
  --manifest "${ANDROID_DIR}/AndroidManifest.xml" \
  --java "${BUILD_DIR}/gen" \
  -A "${ASSETS_DIR}" \
  --min-sdk-version 24 \
  --target-sdk-version 35 \
  "${BUILD_DIR}/compiled_res/res.zip"

echo "5) Compiling Java sources..."
javac --release 11 \
  -cp "${PLATFORM_JAR}" \
  -d "${BUILD_DIR}/classes" \
  "${BUILD_DIR}/gen/com/carromking/game/R.java" \
  "${ANDROID_DIR}/src/com/carromking/game/MainActivity.java"

echo "6) Converting bytecode to DEX with d8..."
mapfile -t CLASS_FILES < <(find "${BUILD_DIR}/classes" -name '*.class' | sort)
"${D8}" \
  --min-api 24 \
  --lib "${PLATFORM_JAR}" \
  --output "${BUILD_DIR}/dex" \
  "${CLASS_FILES[@]}"

echo "7) Packing classes.dex into unaligned APK..."
python3 - "${BUILD_DIR}/base.apk" "${BUILD_DIR}/dex/classes.dex" "${BUILD_DIR}/unaligned.apk" <<'PY'
import shutil, sys, zipfile
base_apk, dex_path, out_apk = sys.argv[1], sys.argv[2], sys.argv[3]
shutil.copy2(base_apk, out_apk)
with zipfile.ZipFile(out_apk, "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(dex_path, "classes.dex")
PY

echo "8) Aligning APK with zipalign..."
"${ZIPALIGN}" -f -p 4 "${BUILD_DIR}/unaligned.apk" "${BUILD_DIR}/aligned.apk"

if [ ! -f "${KEYSTORE}" ]; then
  echo "9) Generating signing keystore..."
  keytool -genkeypair \
    -v \
    -keystore "${KEYSTORE}" \
    -storepass "carromking2026" \
    -keypass "carromking2026" \
    -alias "carromking" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Carrom King, OU=Game Studio, O=Carrom King, L=Mumbai, S=MH, C=IN" \
    -noprompt
fi

echo "10) Signing APK with apksigner..."
"${APKSIGNER}" sign \
  --ks "${KEYSTORE}" \
  --ks-pass pass:carromking2026 \
  --key-pass pass:carromking2026 \
  --ks-key-alias carromking \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "${OUT_APK}" \
  "${BUILD_DIR}/aligned.apk"

echo "11) Verifying APK signature and metadata..."
"${APKSIGNER}" verify --verbose --print-certs "${OUT_APK}"
"${AAPT2}" dump badging "${OUT_APK}" | head -n 12
ls -lh "${OUT_APK}"
echo "APK BUILD COMPLETE: ${OUT_APK}"
