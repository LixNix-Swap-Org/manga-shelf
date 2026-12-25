set -ux
export ANDROID_AVD_HOME=/tmp/emu/avd; export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH" NODE_PATH=/tmp/emu/pw/node_modules
npm run -s seed -- --data-dir /tmp/emu/data > /tmp/emu/out/seed.log 2>&1
mkdir -p /tmp/emu/data/uploads; cp "$(find frontend/public -name '*512*.png' | head -1)" /tmp/emu/data/uploads/eigenes-cover.png
node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/tmp/emu/data/manga.db');console.log(d.prepare(\"update mangas set cover_image='/uploads/eigenes-cover.png' where title='Dandadan'\").run().changes)"
node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/tmp/emu/data/manga.db');const f=d.prepare(\"select v.id,v.volume_number n,m.title t from volumes v join mangas m on m.id=v.manga_id where v.status='Fehlt' order by v.id limit 1\").get();const h=d.prepare(\"select v.id,v.volume_number n,m.title t from volumes v join mangas m on m.id=v.manga_id where v.status='Vorhanden' order by v.id limit 1\").get();d.prepare('update volumes set isbn=? where id=?').run('9783551748614',f.id);d.prepare('update volumes set isbn=? where id=?').run('9783551748621',h.id);console.log('ISBN',JSON.stringify([f,h]))"
DATA_DIR=/tmp/emu/data PORT=3900 HOST=127.0.0.1 node index.js > /tmp/emu/out/server.log 2>&1 &
emulator -help-camera-back > /tmp/emu/out/camera-help.txt 2>&1; emulator -avd s25 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -camera-back imagefile:$PWD/mobile/emu-tmp/ean.png -memory 4096 -cores 4 > /tmp/emu/out/emulator.log 2>&1 &
S=$(date +%s); timeout 90 adb wait-for-device || { tail -20 /tmp/emu/out/emulator.log; exit 1; }
timeout 240 bash -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 3; done'; echo "Boot $(( $(date +%s) - S )) s"
adb root; sleep 4; adb wait-for-device; adb shell "setprop persist.sys.locale de-DE; setprop sys.boot_completed 0; setprop ctl.restart zygote"
timeout 200 bash -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 3; done'; sleep 8; adb shell getprop persist.sys.locale
adb shell getprop ro.build.version.release; adb shell dumpsys package com.google.android.webview | grep -m1 versionName
adb shell settings put global window_animation_scale 0; adb shell settings put global transition_animation_scale 0; adb shell settings put secure immersive_mode_confirmations confirmed
adb logcat -c
timeout 600 node mobile/emu-tmp/run.js 2>&1 | tee /tmp/emu/out/run.log
adb logcat -d > /tmp/emu/out/logcat.txt; grep -E "FATAL|ANR in|de.mangashelf.app.*(Exception|crash)|AndroidRuntime" /tmp/emu/out/logcat.txt | head -40
exit 0
