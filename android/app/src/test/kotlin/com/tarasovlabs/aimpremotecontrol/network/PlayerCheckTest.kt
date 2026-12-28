package com.tarasovlabs.aimpremotecontrol.network

import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerCheckTest {
    private val server = MockWebServer()

    // What a player proved holds while the networks of the device stay: each test has its own.
    @Before
    fun newNetworks() = LocalNetworks.changed()

    @After
    fun closeServer() = server.close()

    private fun serve(dispatcher: Dispatcher) {
        server.dispatcher = dispatcher
        server.start()
    }

    private fun serve(response: MockResponse) = serve(object : Dispatcher() {
        override fun dispatch(request: RecordedRequest) = response
    })

    private fun ask(token: String = "", timeout: Long = 5000): PlayerAnswer =
        runBlocking { ask(server.url("/"), token, timeout) }

    @Test
    fun anOpenPlayerLetsIn() {
        serve(PlayerStub())

        assertEquals(PlayerAnswer.Ok, ask())
    }

    @Test
    fun aPlayerThatAllowsItsDevicesWantsThisOneAllowed() {
        serve(PlayerStub("token"))

        assertEquals(PlayerAnswer.AccessNeeded, ask())
    }

    @Test
    fun theTokenOfTheDeviceLetsIn() {
        serve(PlayerStub("token"))

        assertEquals(PlayerAnswer.Ok, ask("token"))
    }

    @Test
    fun aTokenThePlayerDoesNotKnowIsRefusedAsNoneIs() {
        serve(PlayerStub("token"))

        assertEquals(PlayerAnswer.AccessNeeded, ask("other"))
    }

    @Test
    fun anotherPlayerAtTheAddressIsNotToldTheToken() {
        val stranger = PlayerStub("other")
        serve(stranger)

        assertEquals(PlayerAnswer.AccessNeeded, ask("token"))
        assertEquals(listOf<String?>(null), stranger.seen)
    }

    @Test
    fun aPlayerThatTakesNotTheNameIsToldApart() {
        serve(MockResponse.Builder().code(403).addHeader(PluginVersionHeader, "3.0.0.0").build())

        assertEquals(PlayerAnswer.ForeignName, ask())
    }

    @Test
    fun anOpenPlayerLetsInWithATokenItDoesNotKnow() {
        serve(PlayerStub())

        assertEquals(PlayerAnswer.Ok, ask("other"))
    }

    @Test
    fun aPluginThatNamesNoVersionIsOutdated() {
        serve(PlayerStub(version = null))

        assertEquals(PlayerAnswer.Outdated, ask())
    }

    @Test
    fun anOutdatedPluginIsNotAskedToLetIn() {
        serve(PlayerStub("token", version = "2.0.1.0"))

        assertEquals(PlayerAnswer.Outdated, ask())
        assertEquals(PlayerAnswer.Outdated, ask("token"))
        assertEquals(PlayerAnswer.Outdated, ask("other"))
    }

    @Test
    fun tellsThePluginsItWorksWith() {
        for (version in listOf("3.0.0.0", "3.0", "3", "3.1.0.0", "4.0.0.0", "10.2")) assertTrue(version, pluginSupported(version))
        for (version in listOf(null, "", "2.0.1.0", "2.9.9.9", "1.2.0.5", "three", "3.x", "-3.0")) {
            assertFalse(version, pluginSupported(version))
        }
    }

    @Test
    fun whatIsNoPlayerIsUnreachable() {
        serve(MockResponse.Builder().code(404).build())

        assertEquals(PlayerAnswer.Unreachable("HTTP 404"), ask())
    }

    @Test
    fun aClosedPortIsUnreachable() {
        server.start()
        val port = server.port
        server.close()

        val answer = runBlocking { ask(playerRoot("localhost", port), "", 5000) }

        assertTrue(answer.toString(), answer is PlayerAnswer.Unreachable)
    }

    @Test
    fun aSilentPlayerIsGivenUpInTime() {
        serve(MockResponse.Builder().code(200).headersDelay(2, TimeUnit.SECONDS).build())
        val started = System.nanoTime()

        val answer = ask(timeout = 300)

        assertEquals(PlayerAnswer.Unreachable("no answer in 300 ms"), answer)
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started) < 1500)
    }

    @Test
    fun aCertificateTheSystemDoesNotTrustIsTold() {
        // Signed by itself, as a proxy's own would be: no authority the system knows stands behind it.
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        serve(PlayerStub())

        val answer = runBlocking { ask(playerRoot(server.hostName, server.port, https = true), "", 5000) }

        assertTrue(answer.toString(), answer is PlayerAnswer.Untrusted)
    }

    @Test
    fun plainHttpAtAnAddressOfHttpsIsUnreachable() {
        serve(PlayerStub())

        val answer = runBlocking { ask(playerRoot(server.hostName, server.port, https = true), "", 5000) }

        assertTrue(answer.toString(), answer is PlayerAnswer.Unreachable)
    }

    @Test
    fun whatCannotBeATokenIsUnreachable() {
        serve(PlayerStub())

        assertTrue(ask("a\nb") is PlayerAnswer.Unreachable)
    }
}
