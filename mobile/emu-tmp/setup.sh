set -eux
mkdir -p /tmp/emu/out /tmp/emu/apk
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
sudo udevadm control --reload-rules; sudo udevadm trigger --name-match=kvm; ls -l /dev/kvm
SM="$ANDROID_HOME/cmdline-tools/latest/bin"
git fetch -q --depth 1 origin tag v4.5.0 tag v4.6.0
(yes | "$SM/sdkmanager" --licenses > /dev/null 2>&1 || true; "$SM/sdkmanager" --install emulator platform-tools "system-images;android-36;google_apis;x86_64" > /tmp/emu/out/sdk.log 2>&1) &
P1=$!
(mkdir -p /tmp/emu/pw && cd /tmp/emu/pw && npm init -y > /dev/null && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.56 > /dev/null 2>&1) &
P2=$!
for v in 4.5.0 4.6.0; do
  git worktree add -q "/tmp/emu/server-$v" "v$v"; (cd "/tmp/emu/server-$v" && npm ci --omit=dev --ignore-scripts > /dev/null 2>&1)
  curl -sfL --create-dirs -o "/tmp/emu/apk/$v/a.apk" "https://github.com/LixNix-Swap-Org/manga-shelf/releases/download/v$v/manga-shelf-$v-android.apk"
done
wait $P1; wait $P2
sha256sum /tmp/emu/apk/*/a.apk | tee /tmp/emu/out/apks.txt
export ANDROID_AVD_HOME=/tmp/emu/avd; mkdir -p $ANDROID_AVD_HOME
echo no | "$SM/avdmanager" create avd -n s25 -k "system-images;android-36;google_apis;x86_64" -d pixel_7_pro
