set -ux
export ANDROID_AVD_HOME=/tmp/emu/avd; export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH" NODE_PATH=/tmp/emu/pw/node_modules
emulator -avd s25 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 4096 -cores 4 > /tmp/emu/out/emulator.log 2>&1 &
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
