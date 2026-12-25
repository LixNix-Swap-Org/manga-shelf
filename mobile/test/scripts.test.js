// Mobile build scripts: prepare-web, version sync, signing, release checks and smoke arguments.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { injectBridgeTag, shouldCopy, parseArgs, prepareWeb, BRIDGE_TAG } = require('../scripts/prepare-web');
const { parseVersion, versionCode, patchGradle, patchPbxproj, patchPackageJson, syncVersion } = require('../scripts/sync-version');
const { signingPatch, withoutShareExtension, exportOptionsPlist, profileFits, toolEnv, IOS_SECRETS, IOS_SHARE_SECRET } = require('../scripts/build-ios');
const { SHARE_TARGET, SHARE_BUNDLE_ID, APP_GROUP } = require('../scripts/add-share-extension');
const { notes, detectSigning } = require('../../scripts/release/signing');
const { signingEnv, ANDROID_SECRETS, keytoolSha256, apksignerCerts, checkReleaseSignature } = require('../scripts/build-android');
const { secretsFrom, artifactName } = require('../scripts/lib');
const { iosSimulatorArgs, smokeArtifact } = require('../scripts/smoke');
const createKey = require('../scripts/create-android-key');

const MOBILE = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(MOBILE, rel), 'utf-8');
// Java/Swift source without comments, for checks that a call is absent
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/\/? .*$/gm, '');

// Capacitor reads the platform once at import, so each platform gets its own Node process
function bridgeOn(platform) {
  const setup = {
    android: 'globalThis.androidBridge = { postMessage() {} };',
    ios: 'globalThis.webkit = { messageHandlers: { bridge: { postMessage() {} } } };'
  }[platform] || '';
  const script = `${setup} const m = await import(${JSON.stringify(pathToFileURL(path.join(MOBILE, 'src/native-bridge.mjs')).href)});
    const b = m.createBridge(); console.log(JSON.stringify({ version: b.version, platform: b.platform, plugins: Object.keys(b.plugins),
      keychainAccess: b.constants.KeychainAccess }));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf-8' });
  return JSON.parse(out.trim().split('\n').pop());
}

describe('prepare-web', () => {
  const html = '<head>\n    <meta http-equiv="Content-Security-Policy" content="x">\n    <script type="module" crossorigin src="./assets/index.js"></script>\n</head>';

  it('puts the bridge before the first script, once', () => {
    const out = injectBridgeTag(html);
    assert.ok(out.indexOf(BRIDGE_TAG) < out.indexOf('type="module"'));
    assert.equal(injectBridgeTag(out), out);
    assert.throws(() => injectBridgeTag('<head></head>'), /kein <script>/);
  });

  it('skips the precompressed copies and reads its options', () => {
    assert.equal(shouldCopy('index-abc.js'), true);
    assert.equal(shouldCopy('index-abc.js.br'), false);
    assert.equal(shouldCopy('index-abc.js.gz'), false);
    assert.deepEqual(parseArgs(['--build']).build, true);
    assert.equal(parseArgs(['--from', '/tmp/x']).from, path.resolve('/tmp/x'));
    assert.throws(() => parseArgs(['--nope']), /Unbekannte Option/);
  });

  it('refuses a web build (no app CSP) and assembles www from an app build', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-mobile-'));
    try {
      const from = path.join(dir, 'dist-app');
      fs.mkdirSync(path.join(from, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(from, 'index.html'), html.replace('Content-Security-Policy', 'nothing'));
      await assert.rejects(prepareWeb({ from, wwwDir: path.join(dir, 'www') }), /kein App-Build/);
      fs.writeFileSync(path.join(from, 'index.html'), html);
      fs.writeFileSync(path.join(from, 'assets', 'index.js'), 'console.log(1)');
      fs.writeFileSync(path.join(from, 'assets', 'index.js.br'), 'x');
      const www = await prepareWeb({ from, wwwDir: path.join(dir, 'www') });
      assert.ok(fs.readFileSync(path.join(www, 'index.html'), 'utf-8').includes(BRIDGE_TAG));
      assert.ok(fs.existsSync(path.join(www, 'assets', 'index.js')));
      assert.ok(!fs.existsSync(path.join(www, 'assets', 'index.js.br')));
      const bridge = fs.readFileSync(path.join(www, 'native-bridge.js'), 'utf-8');
      assert.match(bridge, /mangashelfNative/);
      assert.doesNotMatch(bridge, /^\s*(import|export)\s/m);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('version sync', () => {
  it('derives versionCode / CURRENT_PROJECT_VERSION from the release version', () => {
    assert.equal(versionCode('2.19.1'), 2019001);
    assert.equal(versionCode('2.20.0'), 2020000);
    assert.ok(versionCode('3.0.0') > versionCode('2.999.999'));
    assert.equal(parseVersion('2.19.1-beta.1').name, '2.19.1');
    assert.throws(() => parseVersion('v2'), /Ungültige Version/);
    assert.throws(() => versionCode('1.1000.0'), /höchstens 999/);
  });

  it('patches build.gradle, project.pbxproj and package.json', () => {
    const gradle = 'defaultConfig {\n        versionCode 1\n        versionName "1.0"\n}';
    assert.equal(patchGradle(gradle, '2.19.1'), 'defaultConfig {\n        versionCode 2019001\n        versionName "2.19.1"\n}');
    assert.throws(() => patchGradle('nothing', '2.19.1'), /versionCode/);
    const pbx = 'A\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;\n\t\t\t\tMARKETING_VERSION = 1.0;\nB\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;\n\t\t\t\tMARKETING_VERSION = 1.0;';
    const out = patchPbxproj(pbx, '2.19.1');
    assert.equal(out.match(/MARKETING_VERSION = 2\.19\.1;/g).length, 2);
    assert.equal(out.match(/CURRENT_PROJECT_VERSION = 2019001;/g).length, 2);
    assert.equal(JSON.parse(patchPackageJson('{"name":"x","version":"0.0.1"}', '2.19.1')).version, '2.19.1');
  });

  it('the checked-in native projects carry the root version', () => {
    assert.deepEqual(syncVersion({ check: true }).changed, []);
  });

  it('names a missing native project, writes the files that exist', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-sync-'));
    try {
      const pkg = path.join(dir, 'package.json');
      fs.writeFileSync(pkg, '{"name":"x","version":"0.0.1"}');
      const files = { mobilePackage: pkg, gradle: path.join(dir, 'build.gradle') };
      assert.throws(() => syncVersion({ version: '2.19.1', files }), /build\.gradle fehlt \(npx cap add/);
      assert.equal(JSON.parse(fs.readFileSync(pkg, 'utf-8')).version, '2.19.1');
      assert.deepEqual(syncVersion({ version: '2.19.1', files: { mobilePackage: pkg } }), { version: '2.19.1', code: 2019001, changed: [] });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('signing', () => {
  it('needs every secret, else the unsigned fallback', () => {
    const full = { ANDROID_KEYSTORE_BASE64: 'a', ANDROID_KEYSTORE_PASSWORD: 'b', ANDROID_KEY_ALIAS: 'c', ANDROID_KEY_PASSWORD: 'd' };
    assert.deepEqual(secretsFrom(full, ANDROID_SECRETS), full);
    assert.equal(secretsFrom({ ...full, ANDROID_KEY_PASSWORD: ' ' }, ANDROID_SECRETS), null);
    assert.equal(secretsFrom({}, IOS_SECRETS), null);
    const env = signingEnv(full, '/tmp/release.keystore');
    assert.deepEqual(env, { MANGASHELF_KEYSTORE_FILE: '/tmp/release.keystore', MANGASHELF_STORE_PASSWORD: 'b', MANGASHELF_KEY_ALIAS: 'c', MANGASHELF_KEY_PASSWORD: 'd' });
  });

  it('passes signing through plain environment names that dash keeps, read by a signingConfigs block', () => {
    const env = signingEnv({ ANDROID_KEYSTORE_PASSWORD: 'b', ANDROID_KEY_ALIAS: 'c', ANDROID_KEY_PASSWORD: 'd' }, '/k');
    for (const name of Object.keys(env)) assert.match(name, /^[A-Z_][A-Z0-9_]*$/, `${name} is no shell identifier`);
    const gradle = read('android/app/build.gradle');
    for (const name of Object.keys(env)) assert.ok(gradle.includes(`System.getenv('${name}')`), `${name} not read in build.gradle`);
    assert.match(gradle, /signingConfigs \{[\s\S]*release \{[\s\S]*storeFile file\(releaseKeystore\)/);
    assert.match(gradle, /buildTypes \{\s*release \{\s*if \(releaseKeystore\) \{\s*signingConfig signingConfigs\.release/);
    assert.ok(gradle.indexOf('signingConfigs {') < gradle.indexOf('buildTypes {'));
  });

  it('accepts the APK only with the release certificate', () => {
    const sha = 'AB:'.repeat(31) + 'CD';
    assert.equal(keytoolSha256(`Alias name: manga\nCertificate fingerprints:\n\t SHA1: 00:11\n\t SHA256: ${sha}\n`), 'ab'.repeat(31) + 'cd');
    assert.equal(keytoolSha256('nichts'), null);
    const out = [
      'Signer #1 certificate DN: CN=Manga Shelf, O=Manga Shelf',
      `Signer #1 certificate SHA-256 digest: ${'ab'.repeat(31)}cd`,
      'Signer #1 certificate SHA-1 digest: 0011'
    ].join('\n');
    assert.deepEqual(apksignerCerts(out), [{ dn: 'CN=Manga Shelf, O=Manga Shelf', sha256: 'ab'.repeat(31) + 'cd' }]);
    assert.equal(checkReleaseSignature(out, 'ab'.repeat(31) + 'cd').length, 1);
    assert.throws(() => checkReleaseSignature(out, 'ff'.repeat(32)), /nicht mit dem Release-Schlüssel/);
    assert.throws(() => checkReleaseSignature('DOES NOT VERIFY', null), /ohne Signatur/);
    const debug = 'Signer #1 certificate DN: C=US, O=Android, CN=Android Debug\nSigner #1 certificate SHA-256 digest: 00';
    assert.throws(() => checkReleaseSignature(debug, null), /Debug-Schlüssel/);
  });

  it('reads the apksigner output of build-tools 37 ("V3.0 Signer: certificate …")', () => {
    const out = [
      'V3.0 Signer: certificate DN: CN=Manga Shelf, O=Manga Shelf',
      `V3.0 Signer: certificate SHA-256 digest: ${'ab'.repeat(31)}cd`,
      'V3.0 Signer: certificate SHA-1 digest: 0011'
    ].join('\n');
    assert.deepEqual(apksignerCerts(out), [{ dn: 'CN=Manga Shelf, O=Manga Shelf', sha256: 'ab'.repeat(31) + 'cd' }]);
    assert.equal(checkReleaseSignature(out, 'ab'.repeat(31) + 'cd').length, 1);
    const debug = 'V3.0 Signer: certificate DN: CN=Android Debug, O=Android, C=US\nV3.0 Signer: certificate SHA-256 digest: 48a2';
    assert.throws(() => checkReleaseSignature(debug, null), /Debug-Schlüssel/);
    const two = 'V3.1 Signer #1: certificate DN: CN=A\nV3.1 Signer #1: certificate SHA-256 digest: 01\n'
      + 'V3.1 Signer #2: certificate DN: CN=B\nV3.1 Signer #2: certificate SHA-256 digest: 02';
    assert.deepEqual(apksignerCerts(two), [{ dn: 'CN=A', sha256: '01' }, { dn: 'CN=B', sha256: '02' }]);
  });

  it('create-android-key: PKCS12 key without passwords on the command line, the four secrets in order', () => {
    const args = createKey.keytoolArgs('/x/rel.keystore', 'manga-shelf');
    assert.ok(args.includes('PKCS12'));
    assert.ok(args.includes('-storepass:env') && args.includes('-keypass:env'));
    assert.ok(!args.some((a) => /^pass:/.test(a)));
    const lines = createKey.secretLines(Uint8Array.from([1, 2, 3]), 'manga-shelf', 'pw');
    assert.deepEqual(lines, ['ANDROID_KEYSTORE_BASE64=AQID', 'ANDROID_KEYSTORE_PASSWORD=pw', 'ANDROID_KEY_ALIAS=manga-shelf', 'ANDROID_KEY_PASSWORD=pw']);
    assert.equal(createKey.parseArgs([]).alias, 'manga-shelf');
    assert.throws(() => createKey.parseArgs(['--alias', 'a b']), /Alias/);
  });

  it('create-android-key never replaces an existing keystore or secrets file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-key-'));
    const out = path.join(dir, 'rel.keystore');
    fs.writeFileSync(out, 'old');
    assert.throws(() => createKey.createAndroidKey({ out, alias: 'manga-shelf' }), /existiert schon/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'old');
    fs.rmSync(out);
    fs.writeFileSync(`${out}.secrets.txt`, 'old');
    assert.throws(() => createKey.createAndroidKey({ out, alias: 'manga-shelf' }), /existiert schon/);
    assert.ok(!fs.existsSync(out), 'nothing created next to an existing secrets file');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const hasKeytool = (() => {
    try { execFileSync('keytool', ['-help'], { stdio: 'ignore' }); return true; } catch (_) { return false; }
  })();

  it('create-android-key writes a PKCS12 key and the four secrets with mode 0600', { skip: hasKeytool ? false : 'keytool not installed' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-key-'));
    const out = path.join(dir, 'rel.keystore');
    const result = createKey.createAndroidKey({ out, alias: 'manga-shelf' });
    assert.match(result.sha256, /^[0-9a-f]{64}$/);
    for (const file of [out, result.secretsFile]) assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);
    const lines = fs.readFileSync(result.secretsFile, 'utf8').trim().split('\n');
    assert.deepEqual(lines.map((l) => l.split('=')[0]), ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD']);
    assert.equal(lines[1].slice('ANDROID_KEYSTORE_PASSWORD='.length), lines[3].slice('ANDROID_KEY_PASSWORD='.length));
    assert.equal(Buffer.from(lines[0].slice('ANDROID_KEYSTORE_BASE64='.length), 'base64').equals(fs.readFileSync(out)), true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('create-android-key leaves nothing behind when keytool cannot list the new key', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-key-'));
    const out = path.join(dir, 'sub', 'rel.keystore');
    const env = process.env.PATH;
    process.env.PATH = dir;
    try {
      assert.throws(() => createKey.createAndroidKey({ out, alias: 'manga-shelf' }));
    } finally {
      process.env.PATH = env;
    }
    assert.ok(!fs.existsSync(out) && !fs.existsSync(`${out}.secrets.txt`), 'no orphaned keystore');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('an unsigned Android build warns in Actions and the release text says the APK cannot update the app', () => {
    assert.match(read('scripts/build-android.js'), /::warning::\$\{UNSIGNED_CI_WARNING\}/);
    assert.match(notes(detectSigning({})), /Android \(APK\/AAB\): unsigned \(APK with a new debug key on every release/);
  });

  it('signs only the App target and exports with the given profile', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
    const patched = signingPatch(pbx, { team: 'ABCDE12345', profileUuid: 'uuid-1' });
    const count = (text, needle) => text.split(needle).length - 1;
    const appConfigs = count(pbx, 'PRODUCT_BUNDLE_IDENTIFIER = de.mangashelf.app;');
    assert.ok(appConfigs >= 2);
    assert.equal(count(patched, 'PROVISIONING_PROFILE_SPECIFIER = "uuid-1";'), appConfigs);
    assert.equal(count(patched, 'DEVELOPMENT_TEAM = ABCDE12345;'), appConfigs);
    assert.throws(() => signingPatch('x', { team: 't', profileUuid: 'u' }), /nicht im Xcode-Projekt/);
    const plist = exportOptionsPlist({ method: 'app-store-connect', team: 'T<1>', profileUuid: 'uuid-1' });
    assert.match(plist, /<key>de\.mangashelf\.app<\/key><string>uuid-1<\/string>/);
    assert.match(plist, /T&lt;1&gt;/);
  });

  it('signs the share extension with its own profile, matched by bundle id, and exports both profiles', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
    const count = (text, needle) => text.split(needle).length - 1;
    const profiles = { 'de.mangashelf.app': 'uuid-app', [SHARE_BUNDLE_ID]: 'uuid-share' };
    const patched = signingPatch(pbx, { team: 'ABCDE12345', profiles });
    const appConfigs = count(pbx, 'PRODUCT_BUNDLE_IDENTIFIER = de.mangashelf.app;');
    const shareConfigs = count(pbx, `PRODUCT_BUNDLE_IDENTIFIER = ${SHARE_BUNDLE_ID};`);
    assert.equal(shareConfigs, 2, 'Debug and Release');
    assert.equal(count(patched, 'PROVISIONING_PROFILE_SPECIFIER = "uuid-app";'), appConfigs);
    assert.equal(count(patched, 'PROVISIONING_PROFILE_SPECIFIER = "uuid-share";'), shareConfigs);
    assert.equal(count(patched, 'DEVELOPMENT_TEAM = ABCDE12345;'), appConfigs + shareConfigs);
    const appOnly = signingPatch(pbx, { team: 'T', profiles: { 'de.mangashelf.app': 'uuid-app' } });
    assert.equal(count(appOnly, 'PROVISIONING_PROFILE_SPECIFIER'), appConfigs, 'the extension keeps automatic signing');
    const plist = exportOptionsPlist({ method: 'app-store-connect', team: 'T', profiles });
    assert.match(plist, /<key>de\.mangashelf\.app<\/key><string>uuid-app<\/string><key>de\.mangashelf\.app\.ShareToMangaShelf<\/key><string>uuid-share<\/string>/);
    assert.ok(profileFits('ABCDE12345.de.mangashelf.app.ShareToMangaShelf', SHARE_BUNDLE_ID));
    assert.ok(profileFits('ABCDE12345.*', SHARE_BUNDLE_ID));
    assert.ok(!profileFits('ABCDE12345.de.mangashelf.app', SHARE_BUNDLE_ID), 'the app profile is no extension profile');
    assert.equal(IOS_SHARE_SECRET, 'IOS_SHARE_PROVISIONING_PROFILE_BASE64');
    assert.ok(!IOS_SECRETS.includes(IOS_SHARE_SECRET), 'optional: a signed build never fails for the missing profile');
  });

  it('a signed build without the extension profile leaves the extension and the App Group out', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
    const out = withoutShareExtension(pbx);
    const appTarget = (text) => /\/\* App \*\/ = \{\s*isa = PBXNativeTarget;[\s\S]*?\n\t\t\};/.exec(text)[0];
    assert.match(appTarget(pbx), /\/\* Embed Foundation Extensions \*\/,/);
    assert.match(appTarget(pbx), /\/\* PBXTargetDependency \*\/,/);
    assert.doesNotMatch(appTarget(out), /Embed Foundation Extensions|PBXTargetDependency/);
    assert.doesNotMatch(out, /CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/);
    assert.equal(pbx.split('\n').length - out.split('\n').length, 4, 'phase, dependency and two entitlement lines');
    assert.equal(withoutShareExtension(out), out);
    assert.match(signingPatch(out, { team: 'T', profileUuid: 'u' }), /PROVISIONING_PROFILE_SPECIFIER = "u";/);
  });

  it('the release text names the extension only when the step passes its secret', () => {
    const ios = { IOS_CERT_P12_BASE64: 'a', IOS_CERT_PASSWORD: 'b', IOS_PROVISIONING_PROFILE_BASE64: 'c', APPLE_TEAM_ID: 'd' };
    const line = (env) => notes(detectSigning(env), env).split('\n').find((l) => l.includes('iPhone'));
    assert.match(line(ios), /: signed$/);
    assert.match(line({ ...ios, [IOS_SHARE_SECRET]: '' }), /signed, without share extension \(iOS\)/);
    assert.match(line({ ...ios, [IOS_SHARE_SECRET]: 'p' }), /signed, with share extension \(iOS\)/);
    assert.match(line({ [IOS_SHARE_SECRET]: 'p' }), /: unsigned$/);
  });

  it('names artifacts and runs CocoaPods under UTF-8', () => {
    assert.equal(artifactName('2.19.1', 'android.apk'), 'manga-shelf-2.19.1-android.apk');
    assert.equal(toolEnv({ LANG: 'C' }).LANG, 'en_US.UTF-8');
    assert.equal(toolEnv({ LANG: 'de_DE.UTF-8' }).LANG, 'de_DE.UTF-8');
    assert.ok(iosSimulatorArgs('/tmp/dd').includes('CODE_SIGNING_ALLOWED=NO'));
  });
});

describe('native bridge', () => {
  it('version 5: AppLauncher everywhere, WebLogin and LocalNotifications in both apps, ShareIntent and AppUpdate on Android, SharedInbox on iOS', () => {
    const android = bridgeOn('android');
    assert.equal(android.version, 5);
    assert.equal(android.platform, 'android');
    for (const name of ['ShareIntent', 'AppUpdate', 'AppLauncher', 'WebLogin', 'LocalNotifications']) assert.ok(android.plugins.includes(name), name);
    assert.ok(!android.plugins.includes('SharedInbox'));
    const ios = bridgeOn('ios');
    assert.equal(ios.platform, 'ios');
    for (const name of ['SharedInbox', 'AppLauncher', 'WebLogin', 'LocalNotifications']) assert.ok(ios.plugins.includes(name), name);
    assert.ok(!ios.plugins.includes('ShareIntent'));
    assert.ok(!ios.plugins.includes('AppUpdate'));
    const other = bridgeOn('web');
    for (const name of ['ShareIntent', 'SharedInbox', 'WebLogin', 'LocalNotifications', 'AppUpdate']) assert.ok(!other.plugins.includes(name), name);
    assert.ok(other.plugins.includes('AppLauncher'));
  });

  it('exports the Keychain access levels by name only (whenUnlockedThisDeviceOnly = 1 for the watch secret)', () => {
    assert.deepEqual(bridgeOn('ios').keychainAccess, {
      whenUnlocked: 0, whenUnlockedThisDeviceOnly: 1, afterFirstUnlock: 2, afterFirstUnlockThisDeviceOnly: 3, whenPasscodeSetThisDeviceOnly: 4
    });
  });
});

describe('mangashelf-native plugin package', () => {
  const PLUGIN = 'plugins/mangashelf-native';
  const swift = (name) => read(`${PLUGIN}/ios/Sources/MangashelfNative/${name}.swift`);
  const java = (name) => read(`${PLUGIN}/android/src/main/java/de/mangashelf/nativeplugin/${name}.java`);
  const quoted = (text) => [...text.matchAll(/"([a-z.-]+\.com)"/g)].map((m) => m[1]).sort();

  it('a local file: dependency that cap sync wires into both projects', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.dependencies['mangashelf-native'], 'file:plugins/mangashelf-native');
    const plugin = JSON.parse(read(`${PLUGIN}/package.json`));
    assert.deepEqual(plugin.capacitor, { ios: { src: 'ios' }, android: { src: 'android' } });
    assert.match(read(`${PLUGIN}/MangashelfNative.podspec`), /s\.name = 'MangashelfNative'/);
    assert.match(read('ios/App/Podfile'), /pod 'MangashelfNative', :path => '\.\.\/\.\.\/plugins\/mangashelf-native'/);
    assert.match(read('ios/App/Podfile.lock'), /MangashelfNative \(from `\.\.\/\.\.\/plugins\/mangashelf-native`\)/);
    assert.match(read('android/capacitor.settings.gradle'), /project\(':mangashelf-native'\)\.projectDir = new File\('\.\.\/plugins\/mangashelf-native\/android'\)/);
    assert.match(read('android/app/capacitor.build.gradle'), /implementation project\(':mangashelf-native'\)/);
  });

  it('every Swift file names at most one @objc class, the plugin (cap sync lists only the first match per file)', () => {
    const dir = path.join(MOBILE, PLUGIN, 'ios/Sources/MangashelfNative');
    const found = fs.readdirSync(dir).flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf-8').matchAll(/@objc\(([A-Za-z0-9_-]+)\)/g)].map((m) => m[1]));
    assert.deepEqual(found.sort(), ['SharedInboxPlugin', 'WebLoginPlugin']);
    assert.match(swift('WebLoginPlugin'), /jsName = "WebLogin"/);
    assert.match(swift('SharedInboxPlugin'), /jsName = "SharedInbox"/);
    assert.match(java('WebLoginPlugin'), /@CapacitorPlugin\(name = "WebLogin"\)/);
  });

  it('Android AppUpdate: only release assets of this repository, checked before the system installer, never a path from JavaScript', () => {
    const src = java('AppUpdatePlugin');
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    assert.match(src, /@CapacitorPlugin\(name = "AppUpdate"\)/);
    assert.match(src, /DOWNLOAD_PREFIX = "https:\/\/github\.com\/LixNix-Swap-Org\/manga-shelf\/releases\/download\/"/);
    assert.deepEqual(quoted(/DOWNLOAD_HOSTS = [^;]*;/.exec(src)[0]), ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
    // SHA-256 of SHA256SUMS.txt, same package, no lower versionCode (a beta has the one of its finished version), same signing certificates
    assert.match(src, /getLongVersionCode\(other\) < PackageInfoCompat/);
    assert.match(src, /getLongVersionCode\(info\) >= ownCode/);
    assert.match(src, /new UpdateError\("checksum"/);
    assert.match(src, /new UpdateError\("package"/);
    assert.match(src, /new UpdateError\("older"/);
    assert.match(src, /new UpdateError\("signature"/);
    assert.match(src, /followSslRedirects\(false\)/);
    // the installer gets the file of a checked version from the cache, through the app's FileProvider
    assert.match(src, /new File\(updateDir\(\), apkName\(version\)\)/);
    assert.match(src, /getPackageName\(\) \+ "\.fileprovider"/);
    assert.match(read('android/app/src/main/res/xml/file_paths.xml'), /<cache-path name="[^"]+" path="\." \/>/);
    assert.match(manifest, /android:authorities="\$\{applicationId\}\.fileprovider"/);
    assert.match(manifest, /<uses-permission android:name="android\.permission\.REQUEST_INSTALL_PACKAGES" \/>/);
  });

  it('the same host allow-lists on both platforms', () => {
    const iosDomains = quoted(/cookieDomains: Set<String> = \[([^\]]*)\]/.exec(swift('WebLoginPlugin'))[1]);
    const iosHosts = quoted(/requestHosts: Set<String> = \[([^\]]*)\]/.exec(swift('WebLoginPlugin'))[1]);
    const androidDomains = quoted(/COOKIE_DOMAINS = [^;]*;/.exec(java('WebLoginPlugin'))[0]);
    const androidHosts = quoted(/REQUEST_HOSTS = [^;]*;/.exec(java('WebLoginPlugin'))[0]);
    assert.deepEqual(iosDomains, ['crunchyroll.com']);
    assert.deepEqual(androidDomains, iosDomains);
    assert.deepEqual(iosHosts, ['beta-api.crunchyroll.com', 'www.crunchyroll.com']);
    assert.deepEqual(androidHosts, iosHosts);
  });

  it('iOS: sign-in in an in-memory data store, requests without a cookie jar and without redirects', () => {
    const controller = swift('WebLoginController');
    assert.match(controller, /WKWebsiteDataStore\.nonPersistent\(\)/);
    assert.doesNotMatch(code(controller), /WKWebsiteDataStore\.default\(\)|HTTPCookieStorage\.shared/);
    const request = swift('WebLoginRequest');
    assert.match(request, /URLSessionConfiguration\.ephemeral/);
    assert.match(request, /httpCookieStorage = nil/);
    assert.match(request, /httpShouldSetCookies = false/);
    assert.match(request, /httpShouldHandleCookies = false/);
    assert.match(request, /willPerformHTTPRedirection[\s\S]*?completionHandler\(nil\)/);
    assert.doesNotMatch(code(request), /URLSession\.shared/);
  });

  it('Android: login in its own WebView profile where supported, deleted afterwards and again at the next open', () => {
    const plugin = code(java('WebLoginPlugin'));
    assert.match(plugin, /PROFILE = "crunchyroll-login"/);
    assert.match(plugin, /isolated = WebViewFeature\.isFeatureSupported\(WebViewFeature\.MULTI_PROFILE\);/);
    // setProfile must come before any other call on the new WebView
    const created = plugin.indexOf('webView = new WebView(');
    const firstUse = plugin.indexOf('webView.', created);
    const setProfile = plugin.indexOf('WebViewCompat.setProfile(webView, PROFILE)', created);
    assert.ok(created > 0 && setProfile > created && setProfile < firstUse, 'setProfile right after new WebView');
    assert.match(plugin, /getOrCreateProfile\(PROFILE\)/);
    assert.match(plugin, /store\.deleteProfile\(PROFILE\)/);
    assert.match(plugin, /if \(isolated\) main\.post\(WebLoginPlugin::deleteProfile\)/);
    const open = plugin.slice(plugin.indexOf('public void open('), plugin.indexOf('private void show('));
    assert.ok(open.indexOf('removeLeftovers(cookieDomain)') > 0 && open.indexOf('removeLeftovers(') < open.indexOf('show('), 'leftovers of a killed process go first');
    assert.match(plugin, /jar\.getCookie\("https:\/\/www\." \+ domain\)/, 'the cookie is read from the dialog profile');
  });

  it('Android: wipes only the login profile; the shared-profile fallback expires what the dialog visited, never the app origin', () => {
    const plugin = code(java('WebLoginPlugin'));
    const cleanup = plugin.slice(plugin.indexOf('private void cleanup()'), plugin.indexOf('private void removeLeftovers('));
    const wipe = /if \(isolated\) \{\s*jar\.removeAllCookies\(null\);\s*jar\.flush\(\);\s*storage\.deleteAllData\(\);\s*\} else \{/.exec(cleanup);
    assert.ok(wipe, 'removeAllCookies/deleteAllData only in the isolated branch');
    assert.doesNotMatch(plugin.replace(wipe[0], ''), /removeAllCookies|deleteAllData|removeSessionCookies/, 'would wipe the app WebView');
    assert.doesNotMatch(plugin, /CookieManager\.getInstance\(\)\.(removeAll|setCookie)|WebStorage\.getInstance\(\)\.deleteAll/);
    assert.match(plugin, /onPageStarted\(WebView view, String started, Bitmap favicon\) \{\s*if \(!isolated\) remember\(started\);/);
    assert.match(plugin, /name \+ "=; Max-Age=0; Path=" \+ path \+ "; Secure"\)/);
    assert.match(plugin, /name \+ "=; Max-Age=0; Path=" \+ path \+ "; Secure; Domain=\." \+ parent\)/);
    assert.match(plugin, /for \(String origin : origins\) storage\.deleteOrigin\(origin\)/);
    assert.match(plugin, /new File\(getContext\(\)\.getNoBackupFilesDir\(\), HOSTS_FILE\)/);
    assert.match(plugin, /getBridge\(\)\.getHost\(\)/, 'the app origin (localhost) is never cleaned');
    for (const call of ['clearCache(true)', 'clearHistory()', 'destroy()']) assert.ok(plugin.includes(`webView.${call}`), call);
    assert.ok(plugin.indexOf('cleanup();', plugin.indexOf('private void finish(')) > 0, 'cancel and success run the same cleanup');
  });

  it('Android: requests over OkHttp without cookie jar, cache or redirects; never HttpURLConnection or the CookieHandler', () => {
    const request = code(java('WebLoginRequest'));
    // Capacitor installs a process-wide CookieHandler at every start, which HttpURLConnection would use
    assert.doesNotMatch(request, /HttpURLConnection|java\.net\.|CookieHandler|URLConnection/);
    for (const part of ['.cookieJar(CookieJar.NO_COOKIES)', '.cache(null)', '.followRedirects(false)', '.followSslRedirects(false)',
      '.retryOnConnectionFailure(false)', '.callTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)']) assert.ok(request.includes(part), part);
    assert.match(request, /TIMEOUT_MS = 20000;/);
    assert.match(request, /MAX_BYTES = 8 \* 1024 \* 1024;/);
    assert.match(request, /if \(!isolated\(CLIENT\)\) throw new NotAllowed\(\);/);
    assert.match(request, /client\.cookieJar\(\) == CookieJar\.NO_COOKIES && client\.cache\(\) == null && !client\.followRedirects\(\) && !client\.followSslRedirects\(\)/);
    assert.match(request, /CLIENT\.newCall\(/);
    assert.equal((request.match(/new OkHttpClient/g) || []).length, 1, 'one client, built here');
    const plugin = code(java('WebLoginPlugin'));
    assert.match(plugin, /"GET"\.equals\(method\) \|\| "POST"\.equals\(method\)/);
    assert.match(read('plugins/mangashelf-native/android/build.gradle'), /implementation 'com\.squareup\.okhttp3:okhttp:4\.12\.\d+'/);
  });

  it('logging off: debug builds print no plugin payloads (Crunchyroll cookie, bearer tokens)', () => {
    const config = read('capacitor.config.ts');
    assert.match(config, /^ {2}loggingBehavior: 'none',$/m);
    assert.equal((config.match(/loggingBehavior/g) || []).length, 1, 'no platform override');
  });
});

describe('mobile.yml', () => {
  const yml = () => read('../.github/workflows/mobile.yml');
  const stepOf = (text, run) => {
    const at = text.indexOf(`run: npm run ${run}\n`);
    assert.ok(at > 0, run);
    return text.slice(text.lastIndexOf('- name:', at), at);
  };

  it('every step that builds the web part gets VITE_WATCH_CRUNCHYROLL from the repository variable', () => {
    const text = yml();
    for (const run of ['smoke:android', 'build:android', 'smoke:ios', 'build:ios']) {
      assert.match(stepOf(text, run), /\n {8}env:\n(?: {10}\S.*\n)*? {10}VITE_WATCH_CRUNCHYROLL: \$\{\{ vars\.WATCH_CRUNCHYROLL \}\}\n/, run);
    }
    assert.equal((text.match(/VITE_WATCH_CRUNCHYROLL:/g) || []).length, 4);
    assert.doesNotMatch(text, /:\s*write\b/, 'read-only token');
  });

  it('smoke runs keep their debug builds as artifacts too, named apart from the release ones', () => {
    assert.equal(path.basename(smokeArtifact('android', '2.19.1')), 'manga-shelf-2.19.1-android-debug.apk');
    assert.equal(path.basename(smokeArtifact('ios', '2.19.1')), 'manga-shelf-2.19.1-ios-simulator.zip');
    assert.equal(path.dirname(smokeArtifact('ios', '2.19.1')), path.join(MOBILE, 'build', 'out'));
    const uploads = [...yml().matchAll(/- uses: actions\/upload-artifact@[^\n]*\n {8}if: ([^\n]*)\n {8}with:\n {10}name: ([^\n]*)\n/g)];
    assert.deepEqual(uploads.map((m) => m[1]), Array(2).fill("steps.project.outputs.present == 'true'"));
    assert.deepEqual(uploads.map((m) => m[2]), [
      "${{ env.MODE == 'build' && 'mobile-android' || 'mobile-android-debug' }}",
      "${{ env.MODE == 'build' && 'mobile-ios' || 'mobile-ios-simulator' }}"
    ]);
  });
});

describe('iOS share extension', () => {
  const pbx = () => read('ios/App/App.xcodeproj/project.pbxproj');
  const settingsOf = (text, bundleId) => [...text.matchAll(/buildSettings = \{([\s\S]*?)\};/g)].map((m) => m[1])
    .filter((body) => body.includes(`PRODUCT_BUNDLE_IDENTIFIER = ${bundleId};`));

  it('a ShareToMangaShelf target embedded in the app, extension API only, same deployment target and version', () => {
    const text = pbx();
    assert.match(text, new RegExp(`/\\* ${SHARE_TARGET} \\*/ = \\{\\s*isa = PBXNativeTarget;[\\s\\S]*?productType = "com\\.apple\\.product-type\\.app-extension";`));
    const app = settingsOf(text, 'de.mangashelf.app');
    const ext = settingsOf(text, SHARE_BUNDLE_ID);
    assert.equal(ext.length, 2);
    const value = (body, key) => new RegExp(`\\b${key} = ([^;]+);`).exec(body)?.[1];
    for (const body of ext) {
      assert.equal(value(body, 'APPLICATION_EXTENSION_API_ONLY'), 'YES');
      assert.equal(value(body, 'CODE_SIGN_ENTITLEMENTS'), `${SHARE_TARGET}/${SHARE_TARGET}.entitlements`);
      assert.equal(value(body, 'INFOPLIST_FILE'), `${SHARE_TARGET}/Info.plist`);
      for (const key of ['IPHONEOS_DEPLOYMENT_TARGET', 'MARKETING_VERSION', 'CURRENT_PROJECT_VERSION']) {
        assert.equal(value(body, key), value(app[0], key), key);
      }
    }
    for (const body of app) assert.equal(value(body, 'CODE_SIGN_ENTITLEMENTS'), 'App/App.entitlements');
    const appTarget = /\/\* App \*\/ = \{\s*isa = PBXNativeTarget;[\s\S]*?\n\t\t\};/.exec(text)[0];
    const phases = /buildPhases = \(([\s\S]*?)\);/.exec(appTarget)[1];
    assert.ok(phases.indexOf('Embed Foundation Extensions') > phases.indexOf('/* Resources */'));
    assert.ok(phases.indexOf('Embed Foundation Extensions') < phases.indexOf('[CP] Embed Pods Frameworks'), 'before the CocoaPods scripts (build cycle)');
    assert.match(text, /dstSubfolderSpec = 13;/);
    assert.doesNotMatch(text, /SDKs\/iPhoneOS[\d.]*\.sdk/, 'no reference into one Xcode version');
  });

  it('both targets carry the App Group; the extension and SharedInbox agree on suite, key and cap', () => {
    for (const file of ['App/App.entitlements', `${SHARE_TARGET}/${SHARE_TARGET}.entitlements`]) {
      const plist = read(`ios/App/${file}`);
      assert.match(plist, /<key>com\.apple\.security\.application-groups<\/key>\s*<array>\s*<string>group\.de\.mangashelf\.app<\/string>/, file);
    }
    assert.equal(APP_GROUP, 'group.de.mangashelf.app');
    const ext = read(`ios/App/${SHARE_TARGET}/ShareViewController.swift`);
    const inbox = read('plugins/mangashelf-native/ios/Sources/MangashelfNative/SharedInboxPlugin.swift');
    for (const source of [ext, inbox]) {
      assert.match(source, /static let suiteName = "group\.de\.mangashelf\.app"/);
      assert.match(source, /static let key = "pendingShares"/);
    }
    assert.match(ext, /static let cap = 20/);
    assert.match(ext, /An Manga Shelf übergeben – beim nächsten Öffnen bestätigen/);
    assert.doesNotMatch(code(ext), /openURL|\.open\(/, 'the extension never opens the app');
    assert.match(inbox, /didBecomeActiveNotification/);
    assert.match(inbox, /notifyListeners\("shareReceived", data: [\s\S]*?retainUntilConsumed: true\)/);
  });

  it('Info.plist: share service for one web URL or text, principal class, versions from the build settings', () => {
    const plist = read(`ios/App/${SHARE_TARGET}/Info.plist`);
    assert.match(plist, /<key>NSExtensionPointIdentifier<\/key>\s*<string>com\.apple\.share-services<\/string>/);
    assert.match(plist, /<key>NSExtensionActivationSupportsWebURLWithMaxCount<\/key>\s*<integer>1<\/integer>/);
    assert.match(plist, /<key>NSExtensionActivationSupportsText<\/key>\s*<true\/>/);
    assert.match(plist, /<key>NSExtensionPrincipalClass<\/key>\s*<string>\$\(PRODUCT_MODULE_NAME\)\.ShareViewController<\/string>/);
    assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>\$\(MARKETING_VERSION\)<\/string>/);
    assert.match(plist, /<key>CFBundleVersion<\/key>\s*<string>\$\(CURRENT_PROJECT_VERSION\)<\/string>/);
  });

  it('mobile.yml declares the optional profile secret and hands it only to the IPA build', () => {
    const yml = read('../.github/workflows/mobile.yml');
    const secrets = /secrets:\n([\s\S]*?)\n {2}workflow_dispatch:/.exec(yml)[1];
    assert.match(secrets, /IOS_SHARE_PROVISIONING_PROFILE_BASE64:\n\s+required: false/);
    const uses = [...yml.matchAll(/IOS_SHARE_PROVISIONING_PROFILE_BASE64: \$\{\{ secrets\.IOS_SHARE_PROVISIONING_PROFILE_BASE64 \}\}/g)];
    assert.equal(uses.length, 1);
    const step = yml.slice(yml.lastIndexOf('- name:', uses[0].index), yml.indexOf('run:', uses[0].index));
    assert.match(step, /name: Release build \(IPA\)/);
    assert.doesNotMatch(yml, /:\s*write\b/, 'no write permissions');
  });
});

describe('native project settings', () => {
  it('app id, name, deep link scheme, camera and native HTTP', () => {
    const config = read('capacitor.config.ts');
    assert.match(config, /appId: 'de\.mangashelf\.app'/);
    assert.match(config, /appName: 'Manga Shelf'/);
    assert.match(config, /CapacitorHttp: \{ enabled: true \}/);
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /android:scheme="manga-shelf" android:host="connect"/);
    assert.match(manifest, /android\.permission\.CAMERA/);
    assert.match(manifest, /com\.google\.mlkit\.vision\.DEPENDENCIES" android:value="barcode_ui"/);
    assert.match(read('android/app/src/main/res/xml/data_extraction_rules.xml'), /WSSecureStorageSharedPreferences/);
    const plist = read('ios/App/App/Info.plist');
    assert.match(plist, /<string>manga-shelf<\/string>/);
    assert.match(plist, /NSCameraUsageDescription/);
    assert.match(read('ios/App/Podfile'), /platform :ios, '15\.5'/);
  });

  it('Android share intent: SEND text/plain filter, manga-shelf://share, plugin registered before super.onCreate', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    const filters = manifest.match(/<intent-filter>[\s\S]*?<\/intent-filter>/g);
    const send = filters.find((f) => f.includes('android.intent.action.SEND"'));
    assert.ok(send, 'SEND filter');
    assert.match(send, /android\.intent\.category\.DEFAULT/);
    assert.match(send, /android:mimeType="text\/plain"/);
    const view = filters.find((f) => f.includes('android.intent.action.VIEW'));
    assert.match(view, /android:scheme="manga-shelf" android:host="connect"/);
    assert.match(view, /android:scheme="manga-shelf" android:host="share"/);
    const activity = read('android/app/src/main/java/de/mangashelf/app/MainActivity.java');
    const register = activity.indexOf('registerPlugin(ShareIntentPlugin.class)');
    assert.ok(register > 0, 'registered');
    assert.ok(register < activity.indexOf('super.onCreate('), 'before super.onCreate');
    const plugin = read('android/app/src/main/java/de/mangashelf/app/ShareIntentPlugin.java');
    assert.match(plugin, /@CapacitorPlugin\(name = "ShareIntent"\)/);
    assert.match(plugin, /notifyListeners\("shareReceived", data, true\)/, 'retained until JS subscribes');
    assert.match(plugin, /setIntent\(new Intent\(Intent\.ACTION_MAIN\)\)/, 'consumed');
    assert.doesNotMatch(plugin, /void load\(/, 'the cold-start intent arrives through handleOnNewIntent only');
  });

  it('Android 15+: the WebView ends above the keyboard, not only above the system bars', () => {
    const activity = read('android/app/src/main/java/de/mangashelf/app/MainActivity.java');
    const call = activity.indexOf('keepWebViewAboveKeyboard();');
    assert.ok(call > activity.indexOf('super.onCreate('), 'after super.onCreate, so it replaces the listener of Capacitor');
    assert.match(activity, /Type\.systemBars\(\) \| WindowInsetsCompat\.Type\.displayCutout\(\) \| WindowInsetsCompat\.Type\.ime\(\)/);
  });

  it('share intent: a recreated or Recents-relaunched activity does not deliver the share again', () => {
    const activity = read('android/app/src/main/java/de/mangashelf/app/MainActivity.java');
    const guard = activity.indexOf('Intent.ACTION_SEND.equals(intent.getAction())');
    assert.ok(guard > 0, 'SEND guard in onCreate');
    assert.ok(guard < activity.indexOf('super.onCreate('), 'before super.onCreate, which replays getIntent()');
    const condition = activity.slice(guard, activity.indexOf('{', guard));
    assert.match(condition, /savedInstanceState != null/);
    assert.match(condition, /Intent\.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY/);
    assert.match(activity.slice(guard), /^[\s\S]*?setIntent\(new Intent\(Intent\.ACTION_MAIN\)\)/);
    const plugin = read('android/app/src/main/java/de/mangashelf/app/ShareIntentPlugin.java');
    const history = plugin.indexOf('Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY');
    assert.ok(history > 0, 'plugin ignores history relaunches');
    assert.ok(history < plugin.indexOf('notifyListeners('), 'before the share is delivered');
  });

  it('local notifications (release-day reminders): dependency, cap sync output and the Android 13 permission', () => {
    assert.match(JSON.parse(read('package.json')).dependencies['@capacitor/local-notifications'], /^\^7\./);
    assert.match(read('android/capacitor.settings.gradle'), /project\(':capacitor-local-notifications'\)\.projectDir = new File\('\.\.\/node_modules\/@capacitor\/local-notifications\/android'\)/);
    assert.match(read('android/app/capacitor.build.gradle'), /implementation project\(':capacitor-local-notifications'\)/);
    assert.match(read('ios/App/Podfile'), /pod 'CapacitorLocalNotifications', :path => '\.\.\/\.\.\/node_modules\/@capacitor\/local-notifications'/);
    // whole element lines only, so the explaining comment next to them never counts
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /^\s*<uses-permission android:name="android\.permission\.POST_NOTIFICATIONS" \/>$/m);
    // a morning reminder needs no exact alarm (the plugin falls back to an inexact one); Play restricts this permission
    assert.doesNotMatch(manifest, /<uses-permission android:name="android\.permission\.(?:SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM)"/);
    // the status bar icon: a white vector drawable named in the plugin config (the plugin looks it up by name)
    const icon = /LocalNotifications: \{ smallIcon: '([a-z_]+)', iconColor: '#[0-9a-f]{6}' \}/.exec(read('capacitor.config.ts'));
    assert.ok(icon, 'smallIcon in capacitor.config.ts');
    const drawable = read(`android/app/src/main/res/drawable/${icon[1]}.xml`);
    assert.match(drawable, /^<vector /m);
    assert.deepEqual([...new Set([...drawable.matchAll(/android:(?:stroke|fill)Color="([^"]+)"/g)].map((m) => m[1]))], ['#FFFFFFFF']);
    assert.doesNotMatch(read('android/app/build.gradle'), /shrinkResources\s+true/, 'resource shrinking would drop an icon looked up by name');
    const bridge = read('src/native-bridge.mjs');
    assert.match(bridge, /import \{ LocalNotifications \} from '@capacitor\/local-notifications';/);
    assert.match(bridge, /NATIVE\.has\(platform\) \? \{ WebLogin, LocalNotifications \}/);
  });

  it('app launcher: dependency and cap sync output for both platforms', () => {
    assert.match(JSON.parse(read('package.json')).dependencies['@capacitor/app-launcher'], /^\^7\./);
    assert.match(read('android/capacitor.settings.gradle'), /capacitor-app-launcher/);
    assert.match(read('android/app/capacitor.build.gradle'), /capacitor-app-launcher/);
    assert.match(read('ios/App/Podfile'), /pod 'CapacitorAppLauncher'/);
    assert.match(read('ios/App/Podfile.lock'), /CapacitorAppLauncher/);
  });

  it('dark from the first frame: WebView, launch screen, Android themes; edge-to-edge margins on Android 15', () => {
    const config = read('capacitor.config.ts');
    assert.match(config, /backgroundColor: '#0b0f19'/);
    assert.match(config, /adjustMarginsForEdgeToEdge: 'auto'/);
    const launch = read('ios/App/App/Base.lproj/LaunchScreen.storyboard');
    assert.doesNotMatch(launch, /systemBackgroundColor|image="Splash"/);
    assert.match(launch, /<color key="backgroundColor" red="0\.0431\d*" green="0\.0588\d*" blue="0\.098\d*" alpha="1" colorSpace="custom" customColorSpace="sRGB"\/>/);
    const plist = read('ios/App/App/Info.plist');
    assert.match(plist, /<key>UIStatusBarStyle<\/key>\s*<string>UIStatusBarStyleLightContent<\/string>/);
    const orientations = (key) => /<array>([\s\S]*?)<\/array>/.exec(plist.split(`<key>${key}</key>`)[1])[1].match(/UIInterfaceOrientation\w+/g);
    assert.deepEqual(orientations('UISupportedInterfaceOrientations'), ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight']);
    assert.equal(orientations('UISupportedInterfaceOrientations~ipad').length, 4);
    assert.match(read('android/app/src/main/res/values/colors.xml'), /<color name="app_background">#0B0F19<\/color>/);
    const styles = read('android/app/src/main/res/values/styles.xml');
    assert.match(styles, /android:windowBackground">@color\/app_background/);
    assert.match(styles, /windowSplashScreenBackground">@color\/app_background/);
    assert.doesNotMatch(styles, /@drawable\/splash/);
  });
});
