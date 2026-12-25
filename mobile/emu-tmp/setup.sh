set -eux
mkdir -p /tmp/emu/out /tmp/emu/apk
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
sudo udevadm control --reload-rules; sudo udevadm trigger --name-match=kvm; ls -l /dev/kvm
SM="$ANDROID_HOME/cmdline-tools/latest/bin"
dl() { gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$1/zip" > "/tmp/emu/$2.zip"; mkdir -p "/tmp/emu/apk/$2"; unzip -q -o "/tmp/emu/$2.zip" -d "/tmp/emu/apk/$2"; }
(yes | "$SM/sdkmanager" --licenses > /dev/null 2>&1 || true; "$SM/sdkmanager" --install emulator platform-tools "system-images;android-36;google_apis;x86_64" > /tmp/emu/out/sdk.log 2>&1) &
P1=$!
(npm ci --omit=dev --ignore-scripts > /dev/null 2>&1; mkdir -p /tmp/emu/pw && cd /tmp/emu/pw && npm init -y > /dev/null && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.56 > /dev/null 2>&1) &
P2=$!
dl "$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/artifacts" --jq '.artifacts[]|select(.name=="mobile-android")|.id')" neu
curl -sfL --create-dirs -o /tmp/emu/apk/v450/a.apk https://github.com/LixNix-Swap-Org/manga-shelf/releases/download/v4.5.0/manga-shelf-4.5.0-android.apk
curl -sfL --create-dirs -o /tmp/emu/apk/beta7/a.apk https://github.com/LixNix-Swap-Org/manga-shelf/releases/download/v4.6.0-beta.7/manga-shelf-4.6.0-beta.7-android.apk
wait $P1; wait $P2
find /tmp/emu/apk -name '*.apk' -exec sha256sum {} + | tee /tmp/emu/out/apks.txt
export ANDROID_AVD_HOME=/tmp/emu/avd; mkdir -p $ANDROID_AVD_HOME
echo no | "$SM/avdmanager" create avd -n s25 -k "system-images;android-36;google_apis;x86_64" -d pixel_7_pro
ls -R /tmp/emu/avd | head; ls frontend/public | head -30
