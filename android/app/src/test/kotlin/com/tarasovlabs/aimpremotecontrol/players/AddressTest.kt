package com.tarasovlabs.aimpremotecontrol.players

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AddressTest {
    @Test
    fun readsAHost() {
        assertEquals(ParsedAddress("192.168.0.5", null), parseAddress("192.168.0.5"))
        assertEquals(ParsedAddress("home-pc.local", null), parseAddress("  home-pc.local "))
        assertEquals(ParsedAddress("fe80::1", null), parseAddress("fe80::1"))
    }

    @Test
    fun readsAHostWithAPort() {
        assertEquals(ParsedAddress("192.168.0.5", 3333), parseAddress("192.168.0.5:3333"))
        assertEquals(ParsedAddress("fe80::1", 8080), parseAddress("[fe80::1]:8080"))
        assertEquals(ParsedAddress("::1", null), parseAddress("[::1]"))
    }

    @Test
    fun readsALink() {
        assertEquals(ParsedAddress("pc.local", 3333), parseAddress("http://pc.local:3333/"))
        assertEquals(ParsedAddress("192.168.0.5", 3334), parseAddress("http://192.168.0.5:3334/playlist/?id=1#top"))
        assertEquals(ParsedAddress("pc.local", null), parseAddress("HTTP://pc.local"))
        assertEquals(ParsedAddress("fe80::1", 3333), parseAddress("http://[fe80::1]:3333/"))
    }

    @Test
    fun refusesWhatIsNotAnAddress() {
        assertNull(parseAddress(""))
        assertNull(parseAddress("http://"))
        assertNull(parseAddress("my pc"))
        assertNull(parseAddress("pc.local:"))
        assertNull(parseAddress("pc.local:port"))
        assertNull(parseAddress("pc.local:+80"))
        assertNull(parseAddress("pc.local:0"))
        assertNull(parseAddress("pc.local:65536"))
        assertNull(parseAddress("[fe80::1"))
        assertNull(parseAddress("[fe80::1]3333"))
        assertNull(parseAddress("user@pc.local"))
    }

    @Test
    fun tellsAHostFromWhatHasMoreAroundIt() {
        assertTrue(isHost("192.168.0.5"))
        assertTrue(isHost("музыка.local"))
        assertTrue(isHost("fe80::1"))
        assertFalse(isHost(""))
        assertFalse(isHost("192.168.0.5:3333"))
        assertFalse(isHost("http://pc.local"))
        assertFalse(isHost("[fe80::1]"))
        assertFalse(isHost("pc.local/"))
    }

    @Test
    fun tellsAPasteFromAKey() {
        assertTrue(isPasted("", "http://pc.local:3333/"))
        assertTrue(isPasted("192.168.0.5", "10.0.0.2:3333"))
        assertTrue(isPasted("192.168.", "192.168.0.5:3333"))
        assertFalse(isPasted("192.168.0.5:333", "192.168.0.5:3333"))
        assertFalse(isPasted("192.168.0.5:3333", "192.168.0.5:333"))
        assertFalse(isPasted("192.168.0.5:3333", "192.3333"))
        assertFalse(isPasted("pc", "pc"))
        assertFalse(isPasted("aa", "aaa"))
    }

    @Test
    fun tellsAnAddressFromAName() {
        assertTrue(isIpAddress("192.168.88.10"))
        assertTrue(isIpAddress("fe80::1"))
        assertFalse(isIpAddress("pc.admin.lan"))
        assertFalse(isIpAddress("192.168.88"))
        assertFalse(isIpAddress("192.168.88.256"))
        // A name may be all digits and dots but for its number of parts.
        assertFalse(isIpAddress("1.2.3.4.5"))
        // Digits the system reads no address from.
        assertFalse(isIpAddress("١٩٢.١٦٨.٨٨.١٠"))
        assertArrayEquals(byteArrayOf(192.toByte(), 168.toByte(), 88, 10), ipv4Bytes("192.168.88.10"))
    }

    @Test
    fun keepsTheSchemeOfHttps() {
        assertEquals(ParsedAddress("music.example", null, https = true), parseAddress("https://music.example/"))
        assertEquals(ParsedAddress("music.example", 8443, https = true), parseAddress("HTTPS://music.example:8443/x"))
        assertEquals(ParsedAddress("pc.local", 3333, https = false), parseAddress("http://pc.local:3333/"))
    }

    @Test
    fun readsTheFieldOfAnAddress() {
        assertEquals(TypedHost("music.example", https = true), readTypedHost("https://music.example"))
        assertEquals(TypedHost("music.example", https = true), readTypedHost("HTTPS://music.example"))
        assertEquals(TypedHost("pc.local", https = false), readTypedHost("http://pc.local"))
        assertEquals(TypedHost("192.168.0.5", https = false), readTypedHost("192.168.0.5"))
        // A name may well be "https" itself.
        assertEquals(TypedHost("https", https = false), readTypedHost("https"))
        for (text in listOf("", "https://", "https:", "https://music.example/", "https://music.example:443", "ftp://pc")) {
            assertNull(text, readTypedHost(text))
        }
        for (https in listOf(true, false)) {
            assertEquals(TypedHost("music.example", https), readTypedHost(typedHost("music.example", https)))
        }
    }

    @Test
    fun showsAnAddressOfHttpsWithItsScheme() {
        assertEquals("pc.local:3333", shownAddress("pc.local", 3333, https = false))
        assertEquals("pc.local:443", shownAddress("pc.local", 443, https = false))
        assertEquals("https://music.example", shownAddress("music.example", 443, https = true))
        assertEquals("https://music.example:8443", shownAddress("music.example", 8443, https = true))
        assertEquals("https://[fe80::1]", shownAddress("fe80::1", 443, https = true))
    }

    @Test
    fun writesAPortAfterAHostThatReadsBack() {
        assertEquals("pc.admin.lan:3333", hostAndPort("pc.admin.lan", 3333))
        assertEquals("[fe80::1]:3333", hostAndPort("fe80::1", 3333))
        assertEquals(ParsedAddress("fe80::1", 3333), parseAddress(hostAndPort("fe80::1", 3333)))
    }
}
