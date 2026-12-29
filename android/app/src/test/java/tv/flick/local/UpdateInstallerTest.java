package tv.flick.local;

import org.junit.Test;
import static org.junit.Assert.*;

public class UpdateInstallerTest {
    private static final String SIGNER = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static final String DIFFERENT = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    @Test public void installerRequiresNewVersionExactStablePackageAndInstalledSigningCertificate() {
        assertTrue(UpdateInstaller.matchingArchive("tv.flick.local",62,"tv.flick.local",63,"0.1.11",63,"0.1.11",SIGNER,new String[]{SIGNER},new String[]{SIGNER}));
        assertFalse(UpdateInstaller.matchingArchive("tv.flick.local",62,"tv.flick.local",63,"0.1.11",63,"0.1.11",DIFFERENT,new String[]{SIGNER},new String[]{DIFFERENT}));
        assertFalse(UpdateInstaller.matchingArchive("tv.flick.local",62,"tv.flick.local",62,"0.1.11",62,"0.1.11",SIGNER,new String[]{SIGNER},new String[]{SIGNER}));
        assertFalse(UpdateInstaller.matchingArchive("tv.flick.local",62,"other.app",63,"0.1.11",63,"0.1.11",SIGNER,new String[]{SIGNER},new String[]{SIGNER}));
        assertFalse(UpdateInstaller.matchingArchive("tv.flick.local",62,"tv.flick.local",63,"0.1.12",63,"0.1.11",SIGNER,new String[]{SIGNER},new String[]{SIGNER}));
    }
    @Test public void installerRejectsPathAndMismatchedBytes() {
        assertTrue(UpdateInstaller.validName("flick-tv-0.1.11-android-arm64-armv7.apk"));
        assertFalse(UpdateInstaller.validName("../flick-tv-0.1.11-android-arm64-armv7.apk"));
        assertTrue(UpdateInstaller.matchingBytes(100,100,SIGNER,SIGNER));
        assertFalse(UpdateInstaller.matchingBytes(100,99,SIGNER,SIGNER));
        assertFalse(UpdateInstaller.matchingBytes(100,100,SIGNER,DIFFERENT));
    }
}
