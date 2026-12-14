package com.silverhalide.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.nio.charset.StandardCharsets;

/**
 * AppUpdaterPlugin 纯函数的单测：文件名、下载地址、摘要与证书指纹。
 * 这些是原生侧的安全边界（决定下载什么、装什么），不依赖 Android 运行时。
 */
public class AppUpdaterPluginTest {

    private static String repeat(char c, int count) {
        StringBuilder builder = new StringBuilder();
        for (int i = 0; i < count; i++) builder.append(c);
        return builder.toString();
    }

    @Test
    public void fileNameKeepsOnlyLastSegment() {
        assertEquals("Silverhalide-0.3.4.apk", AppUpdaterPlugin.sanitizeFileName("Silverhalide-0.3.4.apk"));
        assertEquals("a.apk", AppUpdaterPlugin.sanitizeFileName("../../etc/a.apk"));
        assertEquals("a.apk", AppUpdaterPlugin.sanitizeFileName("C:\\temp\\a.apk"));
        assertEquals("a_.apk", AppUpdaterPlugin.sanitizeFileName("a:.apk"));
        assertEquals("a_.apk", AppUpdaterPlugin.sanitizeFileName(" a?.apk "));
    }

    @Test
    public void fileNameMustBeApkAndReasonable() {
        assertEquals("A.APK", AppUpdaterPlugin.sanitizeFileName("A.APK"));
        assertNull(AppUpdaterPlugin.sanitizeFileName(null));
        assertNull(AppUpdaterPlugin.sanitizeFileName(""));
        assertNull(AppUpdaterPlugin.sanitizeFileName("   "));
        assertNull(AppUpdaterPlugin.sanitizeFileName("Silverhalide-0.3.4.exe"));
        assertNull(AppUpdaterPlugin.sanitizeFileName("a.apk.part"));
        assertNull(AppUpdaterPlugin.sanitizeFileName(".apk"));
        assertNull(AppUpdaterPlugin.sanitizeFileName("..apk"));
        assertNull(AppUpdaterPlugin.sanitizeFileName(".."));
    }

    @Test
    public void fileNameLengthIsCapped() {
        String max = repeat('a', 116) + ".apk";
        assertEquals(120, max.length());
        assertEquals(max, AppUpdaterPlugin.sanitizeFileName(max));
        assertNull(AppUpdaterPlugin.sanitizeFileName(repeat('a', 117) + ".apk"));
    }

    @Test
    public void downloadUrlOnlyAllowsGitHubOverHttps() {
        assertTrue(AppUpdaterPlugin.isAllowedDownloadUrl("https://github.com/HEDWQNG/silverhalide/releases/download/v0.3.4/a.apk"));
        assertTrue(AppUpdaterPlugin.isAllowedDownloadUrl("https://www.github.com/a.apk"));
        assertTrue(AppUpdaterPlugin.isAllowedDownloadUrl("https://release-assets.githubusercontent.com/a.apk"));
        assertTrue(AppUpdaterPlugin.isAllowedDownloadUrl("https://GitHub.com/a.apk"));

        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl(null));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("http://github.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("https://github.com.evil.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("https://evil.com/github.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("https://github.com@evil.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("https://notgithubusercontent.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("https://githubusercontent.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("https://github.com/a b.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("file:///data/local/tmp/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedDownloadUrl("github.com/a.apk"));
    }

    @Test
    public void externalUrlOnlyAllowsGitHubPages() {
        assertTrue(AppUpdaterPlugin.isAllowedExternalUrl("https://github.com/HEDWQNG/silverhalide/releases/latest"));
        assertTrue(AppUpdaterPlugin.isAllowedExternalUrl("https://www.github.com/HEDWQNG/silverhalide/releases"));
        assertFalse(AppUpdaterPlugin.isAllowedExternalUrl("https://release-assets.githubusercontent.com/a.apk"));
        assertFalse(AppUpdaterPlugin.isAllowedExternalUrl("http://github.com/"));
        assertFalse(AppUpdaterPlugin.isAllowedExternalUrl("https://gitee.com/x/silverhalide"));
        assertFalse(AppUpdaterPlugin.isAllowedExternalUrl(null));
    }

    @Test
    public void sha256AcceptsPrefixAndIgnoresCase() {
        String hex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assertEquals(hex, AppUpdaterPlugin.normalizeSha256(hex));
        assertEquals(hex, AppUpdaterPlugin.normalizeSha256(hex.toUpperCase()));
        assertEquals(hex, AppUpdaterPlugin.normalizeSha256(" sha256:" + hex.toUpperCase() + " "));
        assertNull(AppUpdaterPlugin.normalizeSha256(null));
        assertNull(AppUpdaterPlugin.normalizeSha256(""));
        assertNull(AppUpdaterPlugin.normalizeSha256("sha256:" + hex + "0"));
        assertNull(AppUpdaterPlugin.normalizeSha256("md5:" + hex));
        assertNull(AppUpdaterPlugin.normalizeSha256(hex.replace('a', 'g')));
    }

    @Test
    public void sha256HexMatchesKnownVector() {
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            AppUpdaterPlugin.sha256Hex("abc".getBytes(StandardCharsets.UTF_8))
        );
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            AppUpdaterPlugin.sha256Hex(new byte[0])
        );
    }

    @Test
    public void hexIsLowercaseAndPadded() {
        assertEquals("00010f7fff", AppUpdaterPlugin.toHex(new byte[] { 0x00, 0x01, 0x0f, 0x7f, (byte) 0xff }));
        assertEquals("00ff", AppUpdaterPlugin.toHex(new byte[] { 0x00, (byte) 0xff }));
    }
}
