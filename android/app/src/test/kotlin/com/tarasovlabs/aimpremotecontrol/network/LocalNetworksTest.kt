package com.tarasovlabs.aimpremotecontrol.network

import java.net.InetAddress
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalNetworksTest {
    private fun address(text: String): InetAddress = InetAddress.getByName(text)

    private fun subnet(text: String): Subnet = text.split('/').let { (address, length) ->
        Subnet(address(address), length.toInt())
    }

    @Test
    fun holdsTheAddressesOfItsPrefix() {
        val home = subnet("192.168.1.17/24")
        assertTrue(address("192.168.1.1") in home)
        assertTrue(address("192.168.1.255") in home)
        assertFalse(address("192.168.2.1") in home)

        val odd = subnet("10.0.0.0/21")
        assertTrue(address("10.0.7.200") in odd)
        assertFalse(address("10.0.8.1") in odd)

        assertTrue(address("172.16.5.5") in subnet("172.16.0.0/0"))
        assertTrue(address("172.16.5.5") in subnet("172.16.5.5/32"))
        assertFalse(address("172.16.5.6") in subnet("172.16.5.5/32"))
    }

    @Test
    fun holdsNoAddressOfTheOtherFamily() {
        assertFalse(address("2001:db8::1") in subnet("192.168.1.0/24"))
        assertFalse(address("192.168.1.1") in subnet("2001:db8::/32"))
        assertTrue(address("2001:db8:0:1::5") in subnet("2001:db8::/32"))
    }

    @Test
    fun findsTheNetworkAnAddressIsIn() {
        val networks = mapOf(
            "wifi" to listOf(subnet("192.168.1.17/24"), subnet("fe80::1/64"), subnet("fd12:3456:1::17/64")),
            "ethernet" to listOf(subnet("10.0.0.5/8")),
        )
        assertEquals("wifi", networkOf(networks, address("192.168.1.40")))
        assertEquals("wifi", networkOf(networks, address("fd12:3456:1::40")))
        assertEquals("ethernet", networkOf(networks, address("10.20.30.40")))
        assertNull(networkOf(networks, address("192.168.2.40")))
        // Every network has one: without the interface, none is the one.
        assertNull(networkOf(networks, address("fe80::40")))
        assertNull(networkOf(networks, address("127.0.0.1")))
    }

    @Test
    fun takesNoPublicAddressForANetworkThatNamesItItsOwn() {
        val networks = mapOf("wifi" to listOf(subnet("192.168.1.17/0"), subnet("2001:db8:1::17/0")))
        assertEquals("wifi", networkOf(networks, address("10.20.30.40")))
        assertEquals("wifi", networkOf(networks, address("172.31.0.1")))
        assertNull(networkOf(networks, address("8.8.8.8")))
        assertNull(networkOf(networks, address("172.32.0.1")))
        assertNull(networkOf(networks, address("100.64.0.1")))
        assertNull(networkOf(networks, address("2001:db8:1::40")))
    }

    @Test
    fun connectsWhereNoLocalNetworkHasTheAddress() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse.Builder().body("ok").build())
            server.start()
            val client = OkHttpClient.Builder().socketFactory(LocalSocketFactory).dns(LocalDns).build()
            val request = Request.Builder().url(server.url("/")).build()
            client.newCall(request).execute().use { assertEquals("ok", it.body.string()) }
        }
    }
}
