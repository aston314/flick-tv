package tv.flick.local;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.security.MessageDigest;
import org.json.JSONObject;

/** A user-selected, private staged APK must be verified again before any installer handoff. */
final class UpdateInstaller {
    private static final long MAX_BYTES = 256L * 1024L * 1024L;
    private static final String STABLE_PACKAGE = "tv.flick.local";

    static boolean matchingArchive(String installedPackage, long currentVersion, String archivePackage,
            long archiveVersion, String archiveName, long expectedVersion, String expectedName,
            String expectedCertificate, String[] installedSigners, String[] archiveSigners) {
        if (!STABLE_PACKAGE.equals(installedPackage) || !installedPackage.equals(archivePackage)
                || archiveVersion <= currentVersion || archiveVersion != expectedVersion
                || !expectedName.equals(archiveName) || installedSigners == null || archiveSigners == null
                || installedSigners.length != 1 || archiveSigners.length != 1) return false;
        return installedSigners[0].equalsIgnoreCase(expectedCertificate)
                && installedSigners[0].equalsIgnoreCase(archiveSigners[0]);
    }
    static boolean validName(String name) {
        return name != null && name.length() <= 180 &&
            name.matches("flick-tv-[0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?-android-arm64-armv7\\.apk");
    }
    static boolean matchingBytes(long expected, long actual, String expectedHash, String actualHash) {
        return expected > 0 && expected <= MAX_BYTES && expected == actual
                && expectedHash != null && expectedHash.matches("[0-9a-fA-F]{64}")
                && expectedHash.equalsIgnoreCase(actualHash);
    }
    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) { int value = b & 255; out.append(Character.forDigit(value >>> 4, 16)); out.append(Character.forDigit(value & 15, 16)); }
        return out.toString();
    }
    private static String hash(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream stream = new FileInputStream(file)) {
            byte[] buffer = new byte[65536]; int n; long bytes = 0;
            while ((n = stream.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted() || (bytes += n) > MAX_BYTES) throw new IOException("bounded update verification");
                digest.update(buffer, 0, n);
            }
        }
        return hex(digest.digest());
    }
    @SuppressWarnings("deprecation")
    private static String[] signerHashes(PackageInfo info) throws Exception {
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28) {
            signatures = info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        } else signatures = info.signatures;
        if (signatures == null) return new String[0];
        String[] result = new String[signatures.length];
        for (int i=0;i<signatures.length;i++) result[i]=hex(MessageDigest.getInstance("SHA-256").digest(signatures[i].toByteArray()));
        return result;
    }
    @SuppressWarnings("deprecation")
    private static long version(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
    private static JSONObject readMetadata(File file) throws Exception {
        try (FileInputStream stream = new FileInputStream(file)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096]; int n;
            while ((n = stream.read(buffer)) != -1) { if (output.size()+n > 65536) throw new IOException("manifest too large");output.write(buffer,0,n); }
            return new JSONObject(output.toString("UTF-8"));
        }
    }
    @SuppressWarnings("deprecation")
    static File verify(Activity activity, String name) throws Exception {
        if (!validName(name) || !STABLE_PACKAGE.equals(activity.getPackageName())) throw new IOException("invalid update identity");
        File directory = new File(activity.getFilesDir(),"core-state/app-updates").getCanonicalFile();
        File apk = new File(directory,name).getCanonicalFile(), metadataFile = new File(directory,name+".json").getCanonicalFile();
        if (!apk.getParentFile().equals(directory) || !metadataFile.getParentFile().equals(directory) || !apk.isFile() || !metadataFile.isFile()) throw new IOException("update unavailable");
        JSONObject data=readMetadata(metadataFile),asset=data.getJSONObject("asset");
        String expectedName=data.getString("versionName"), certificate=data.getString("certificate");
        long expectedVersion=data.getLong("versionCode"), size=asset.getLong("size");
        if (!name.equals("flick-tv-"+expectedName+"-android-arm64-armv7.apk") || !name.equals(asset.getString("file_name"))
                || !"android".equals(asset.getString("platform")) || apk.length()!=size
                || size<=0 || size>MAX_BYTES || !matchingBytes(size, apk.length(), asset.getString("sha256"), hash(apk)))
            throw new IOException("update size or hash differs");
        PackageManager pm=activity.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed=pm.getPackageInfo(activity.getPackageName(),flags),archive=pm.getPackageArchiveInfo(apk.getAbsolutePath(),flags);
        if (archive==null || !matchingArchive(installed.packageName,version(installed),archive.packageName,version(archive),archive.versionName,
                expectedVersion,expectedName,certificate,signerHashes(installed),signerHashes(archive)))
            throw new IOException("update package/version/signing certificate differs");
        return apk;
    }
    static void handoff(Activity activity,File apk) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName())));
            android.widget.Toast.makeText(activity,"允许安装来源后，返回并再次选择安装更新",android.widget.Toast.LENGTH_LONG).show();
            return;
        }
        Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",apk);
        Intent open=new Intent(Intent.ACTION_VIEW);
        open.setDataAndType(uri,"application/vnd.android.package-archive");
        open.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        open.setClipData(ClipData.newRawUri("Flick verified update",uri));
        activity.startActivity(open); // System installer owns the user's final confirmation.
    }
}
