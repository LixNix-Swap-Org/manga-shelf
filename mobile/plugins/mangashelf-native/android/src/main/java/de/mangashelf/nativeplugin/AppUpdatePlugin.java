package de.mangashelf.nativeplugin;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import okhttp3.Call;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Updates the Android app from a GitHub release without the Play Store (frontend/src/app/appUpdate). The app asks; this
 * plugin downloads the release APK into the cache, checks it (SHA-256 of SHA256SUMS.txt, the same package, no lower
 * versionCode, the same signing certificates as the installed app) and hands it to the system installer, which asks
 * the person once more. Android never installs silently, and it refuses an APK signed with another key anyway.
 * Only release asset URLs of this repository are fetched; the file to install is never a path from JavaScript.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    static final String DOWNLOAD_PREFIX = "https://github.com/LixNix-Swap-Org/manga-shelf/releases/download/";
    // github.com answers a release asset with a redirect to one of these
    static final Set<String> DOWNLOAD_HOSTS = new HashSet<>(Arrays.asList(
        "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"));
    static final long MAX_BYTES = 300L * 1024 * 1024;
    static final String DIR = "app-update";
    private static final Pattern VERSION = Pattern.compile("^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$");
    private static final Pattern SHA256 = Pattern.compile("^[0-9a-f]{64}$");
    private static final String APK_TYPE = "application/vnd.android.package-archive";

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final OkHttpClient http = new OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(false)
        .build();
    private volatile Call running;
    private volatile boolean cancelled;

    // ---- info and permission ----

    /** { versionName, versionCode, canInstall, ready: version of a checked APK waiting in the cache or null }. */
    @PluginMethod
    public void info(PluginCall call) {
        try {
            PackageInfo own = installed();
            JSObject out = new JSObject();
            out.put("versionName", own.versionName);
            out.put("versionCode", PackageInfoCompat.getLongVersionCode(own));
            out.put("canInstall", canInstall());
            String ready = readyVersion(PackageInfoCompat.getLongVersionCode(own));
            out.put("ready", ready);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Paketinfo nicht lesbar", "failed", e);
        }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    /** Opens "Install unknown apps" for this app; resolves with { canInstall } when the person comes back. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent intent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()))
            : new Intent(Settings.ACTION_SECURITY_SETTINGS);
        try {
            startActivityForResult(call, intent, "settingsClosed");
        } catch (Exception e) {
            call.reject("Einstellungen nicht erreichbar", "failed", e);
        }
    }

    @ActivityCallback
    private void settingsClosed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject out = new JSObject();
        out.put("canInstall", canInstall());
        call.resolve(out);
    }

    // ---- download and checks ----

    /**
     * { url, sha256, version } → { version, versionCode } once the APK is downloaded and checked; "progress" events
     * { loaded, total } on the way. Rejection codes: busy, invalid, cancelled, network, space, too_big, checksum,
     * package, older, signature, failed.
     */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String sha = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        String version = call.getString("version", "");
        if (!url.startsWith(DOWNLOAD_PREFIX) || !SHA256.matcher(sha).matches() || !VERSION.matcher(version).matches()) {
            call.reject("Ungültige Update-Angaben", "invalid");
            return;
        }
        synchronized (this) {
            if (running != null) {
                call.reject("Ein Download läuft schon", "busy");
                return;
            }
            cancelled = false;
            running = http.newCall(new Request.Builder().url(url).header("Accept", "application/octet-stream").build());
        }
        final Call request = running;
        io.execute(() -> {
            File part = null;
            try {
                File dir = updateDir();
                clear(dir);
                part = new File(dir, "manga-shelf-" + version + ".apk.part");
                fetch(request, part, sha);
                checkPackage(part);
                File done = new File(dir, apkName(version));
                if (!part.renameTo(done)) throw new UpdateError("failed", "Datei nicht ablegbar");
                JSObject out = new JSObject();
                out.put("version", version);
                out.put("versionCode", PackageInfoCompat.getLongVersionCode(archive(done)));
                call.resolve(out);
            } catch (UpdateError e) {
                if (part != null) part.delete();
                call.reject(e.getMessage(), cancelled ? "cancelled" : e.code);
            } catch (IOException e) {
                if (part != null) part.delete();
                call.reject(cancelled ? "Abgebrochen" : "Download fehlgeschlagen", cancelled ? "cancelled" : (isSpace(e) ? "space" : "network"), e);
            } catch (Exception e) {
                if (part != null) part.delete();
                call.reject("Update fehlgeschlagen", cancelled ? "cancelled" : "failed", e);
            } finally {
                synchronized (AppUpdatePlugin.this) { running = null; }
            }
        });
    }

    private void fetch(Call request, File part, String sha) throws IOException, UpdateError {
        try (Response res = request.execute()) {
            HttpUrl finalUrl = res.request().url();
            if (!finalUrl.isHttps() || !DOWNLOAD_HOSTS.contains(finalUrl.host())) throw new UpdateError("network", "Unerwartete Adresse");
            if (!res.isSuccessful()) throw new UpdateError("network", "HTTP " + res.code());
            ResponseBody body = res.body();
            if (body == null) throw new UpdateError("network", "Leere Antwort");
            long total = body.contentLength();
            if (total > MAX_BYTES) throw new UpdateError("too_big", "Datei zu groß");
            if (total > 0 && part.getParentFile().getUsableSpace() < total * 2) throw new UpdateError("space", "Zu wenig Speicher");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long loaded = 0;
            long lastEvent = 0;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = body.byteStream(); OutputStream out = new FileOutputStream(part)) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (cancelled) throw new UpdateError("cancelled", "Abgebrochen");
                    loaded += n;
                    if (loaded > MAX_BYTES) throw new UpdateError("too_big", "Datei zu groß");
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                    long now = System.currentTimeMillis();
                    if (now - lastEvent > 250) {
                        lastEvent = now;
                        progress(loaded, total);
                    }
                }
            }
            progress(loaded, total > 0 ? total : loaded);
            if (!hex(digest.digest()).equals(sha)) throw new UpdateError("checksum", "Prüfsumme passt nicht");
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new UpdateError("failed", "SHA-256 fehlt");
        }
    }

    private void progress(long loaded, long total) {
        JSObject event = new JSObject();
        event.put("loaded", loaded);
        event.put("total", total);
        notifyListeners("progress", event);
    }

    /**
     * Same package, no lower versionCode and exactly the signing certificates of the installed app. A beta carries the
     * versionCode of its finished version (sync-version.js), so an equal one has to pass; Android installs it as well.
     */
    private void checkPackage(File apk) throws Exception {
        PackageInfo own = installed();
        PackageInfo other = archive(apk);
        if (other == null || !getContext().getPackageName().equals(other.packageName)) throw new UpdateError("package", "Andere App");
        if (PackageInfoCompat.getLongVersionCode(other) < PackageInfoCompat.getLongVersionCode(own)) throw new UpdateError("older", "Nicht neuer");
        Set<String> mine = certs(own);
        if (mine.isEmpty() || !mine.equals(certs(other))) throw new UpdateError("signature", "Anders signiert");
    }

    @SuppressWarnings("deprecation")
    private PackageInfo installed() throws PackageManager.NameNotFoundException {
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), flags);
    }

    @SuppressWarnings("deprecation")
    private PackageInfo archive(File apk) {
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo info = getContext().getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (info != null && info.applicationInfo != null) {
            info.applicationInfo.sourceDir = apk.getAbsolutePath();
            info.applicationInfo.publicSourceDir = apk.getAbsolutePath();
        }
        return info;
    }

    @SuppressWarnings("deprecation")
    static Set<String> certs(PackageInfo info) throws java.security.NoSuchAlgorithmException {
        Set<String> out = new HashSet<>();
        Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            SigningInfo signing = info.signingInfo;
            if (signing != null) signatures = signing.hasMultipleSigners() ? signing.getApkContentsSigners() : signing.getSigningCertificateHistory();
            // a rotated key: the newest certificate of the history is the one that signs now
            if (signatures != null && signing != null && !signing.hasMultipleSigners() && signatures.length > 1) {
                signatures = new Signature[] { signatures[signatures.length - 1] };
            }
        } else {
            signatures = info.signatures;
        }
        if (signatures == null) return out;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (Signature s : signatures) out.add(hex(digest.digest(s.toByteArray())));
        return out;
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        Call c = running;
        if (c != null) c.cancel();
        call.resolve();
    }

    // ---- install ----

    /** { version }: hands the checked APK of that version to the system installer. Rejects not_allowed or missing. */
    @PluginMethod
    public void install(PluginCall call) {
        String version = call.getString("version", "");
        if (!VERSION.matcher(version).matches()) {
            call.reject("Ungültige Version", "invalid");
            return;
        }
        if (!canInstall()) {
            call.reject("Installieren nicht erlaubt", "not_allowed");
            return;
        }
        try {
            File apk = new File(updateDir(), apkName(version));
            if (!apk.isFile()) {
                call.reject("Keine geprüfte Datei", "missing");
                return;
            }
            Context ctx = getContext();
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, APK_TYPE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Installer nicht erreichbar", "failed", e);
        }
    }

    /** Deletes downloaded files (called at start once the app runs the version they held, or when it is not wanted). */
    @PluginMethod
    public void cleanup(PluginCall call) {
        if (running == null) clear(updateDir());
        call.resolve();
    }

    // ---- helpers ----

    private File updateDir() {
        File dir = new File(getContext().getCacheDir(), DIR);
        if (!dir.isDirectory()) dir.mkdirs();
        return dir;
    }

    static String apkName(String version) {
        return "manga-shelf-" + version + ".apk";
    }

    /** The version of a checked APK in the cache that is not older than the installed one; older leftovers are deleted. */
    private String readyVersion(long ownCode) {
        if (running != null) return null;
        File[] files = updateDir().listFiles();
        if (files == null) return null;
        String ready = null;
        for (File f : files) {
            String name = f.getName();
            PackageInfo info = name.endsWith(".apk") ? archive(f) : null;
            if (info != null && PackageInfoCompat.getLongVersionCode(info) >= ownCode && name.equals(apkName(info.versionName))) {
                ready = info.versionName;
            } else {
                f.delete();
            }
        }
        return ready;
    }

    private static void clear(File dir) {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) f.delete();
    }

    private static boolean isSpace(IOException e) {
        String m = String.valueOf(e.getMessage());
        return m.contains("ENOSPC") || m.toLowerCase(Locale.ROOT).contains("no space");
    }

    static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.ROOT, "%02x", b));
        return sb.toString();
    }

    static final class UpdateError extends Exception {
        final String code;
        UpdateError(String code, String message) {
            super(message);
            this.code = code;
        }
    }
}
