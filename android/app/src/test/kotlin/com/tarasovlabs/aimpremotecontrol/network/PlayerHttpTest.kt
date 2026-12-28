package com.tarasovlabs.aimpremotecontrol.network

import java.nio.file.Files
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import okio.Buffer
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerHttpTest {
    private val server = MockWebServer()

    // What a player proved holds while the networks of the device stay: each test has its own.
    @Before
    fun newNetworks() = LocalNetworks.changed()

    @After
    fun closeServer() = server.close()

    // The app's own timeouts suit a player, not a computer busy with a build.
    private val patient = OkHttpClient.Builder().readTimeout(1, TimeUnit.MINUTES).build()

    private fun player(stub: PlayerStub, token: String = "token"): PlayerHttp {
        server.dispatcher = stub
        server.start()
        return PlayerHttp(server.url("/"), token, patient)
    }

    private fun status(http: PlayerHttp, path: String = "/api/v1/settings"): Int =
        runBlocking { http.get(path) { it.code } }

    @Test
    fun sendsItsTokenFromTheFirstRequestOn() {
        val stub = PlayerStub("token")
        val http = player(stub)

        assertEquals(200, status(http))
        assertEquals(200, status(http))
        assertEquals(listOf<String?>("Bearer token", "Bearer token"), stub.seen)
    }

    @Test
    fun asksThePlayerToProveItsSessionBeforeItTellsTheToken() {
        val stub = PlayerStub("token")
        val http = player(stub)

        assertEquals(200, status(http))
        assertEquals(200, status(http))
        // Once, and without the token.
        assertEquals(listOf<String?>(null), stub.proofs)
    }

    @Test
    fun asksOnceWhileTheNetworksStay() {
        val stub = PlayerStub("token")
        val http = player(stub)
        assertEquals(200, status(http))
        // Over a new connection, as after a while, and through another client of the same token.
        patient.connectionPool.evictAll()

        assertEquals(200, status(http))
        assertEquals(200, status(PlayerHttp(server.url("/"), "token", patient)))
        assertEquals(List(3) { "Bearer token" }, stub.seen)
        assertEquals(listOf<String?>(null), stub.proofs)
    }

    @Test
    fun asksAnotherPlayerAtTheAddressAsAnybody() {
        // One that lets in its own devices alone, and one that lets in everybody.
        for ((stranger, answer) in listOf(PlayerStub("other") to 401, PlayerStub() to 200)) {
            MockWebServer().use { other ->
                other.dispatcher = stranger
                other.start()
                val http = PlayerHttp(other.url("/"), "token", patient)

                assertEquals(answer, status(http))
                assertEquals(answer, status(http))
                assertEquals(listOf<String?>(null, null), stranger.seen)
                assertEquals(listOf<String?>(null), stranger.proofs)
            }
        }
    }

    @Test
    fun asksAgainOnceTheNetworksChange() {
        val stub = PlayerStub("token")
        val http = player(stub)
        assertEquals(200, status(http))
        val port = server.port
        server.close()

        MockWebServer().use { other ->
            // Another player at the address, as in another network, with no request failed in between: it is
            // asked for a proof first, and told nothing.
            val stranger = PlayerStub("other")
            other.dispatcher = stranger
            other.start(port)
            LocalNetworks.changed()

            assertEquals(401, status(http))
            assertEquals(listOf<String?>(null), stranger.seen)
            assertEquals(listOf<String?>(null), stranger.proofs)
        }
    }

    @Test
    fun aProofFromWhereTheAddressSendsToIsNotItsOwn() {
        val real = PlayerStub("token")
        server.dispatcher = real
        server.start()
        MockWebServer().use { other ->
            // A stranger that sends whatever it is asked on to the player of the token.
            val heard = mutableListOf<String?>()
            other.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    synchronized(heard) { heard += request.headers["Authorization"] }
                    return MockResponse.Builder().code(307).addHeader("Location", server.url(request.target)).build()
                }
            }
            other.start()

            // The request itself goes where it is sent, as anybody's.
            assertEquals(401, status(PlayerHttp(other.url("/"), "token", patient)))
            assertEquals(listOf<String?>(null, null), heard)
            assertEquals(emptyList<String?>(), real.proofs)
            assertEquals(listOf<String?>(null), real.seen)
        }
    }

    @Test
    fun anAnswerThatIsNoProofTellsNoToken() {
        val wrong = "0".repeat(64)
        for (answer in listOf("""{"proof":"$wrong"}""", """{"proof":7}""", "{}", "<html>", "")) {
            MockWebServer().use { other ->
                val heard = mutableListOf<String?>()
                other.dispatcher = object : Dispatcher() {
                    override fun dispatch(request: RecordedRequest): MockResponse {
                        synchronized(heard) { heard += request.headers["Authorization"] }
                        return MockResponse.Builder().code(200).body(answer).build()
                    }
                }
                other.start()

                assertEquals(answer, 200, status(PlayerHttp(other.url("/"), "token", patient)))
                assertEquals(answer, listOf<String?>(null, null), heard)
            }
        }
    }

    @Test
    fun requestsOfOneMomentAskForOneProof() {
        val stub = PlayerStub("token")
        val http = player(stub)

        val answers = (1..6).map { Thread { status(http, "/api/v1/slow") }.apply { start() } }
        answers.forEach { it.join() }

        assertEquals(List(6) { "Bearer token" }, stub.seen)
        // One question for them all, without the token.
        assertEquals(listOf<String?>(null), stub.proofs)
    }

    @Test
    fun givesBackTheRefusal() {
        val stub = PlayerStub("token")
        val http = player(stub, token = "other")

        assertEquals(401, status(http))
        // Asked once: a refusal is the caller's to deal with. A token the player has no session of is not told.
        assertEquals(listOf<String?>(null), stub.seen)
    }

    @Test
    fun sendsNothingOfItsOwnWithoutAToken() {
        val stub = PlayerStub("token")
        val http = player(stub, token = "")

        assertEquals(401, status(http))
        assertEquals(listOf<String?>(null), stub.seen)
    }

    @Test
    fun sendsItsTokenAfterARedirectWithinThePlayer() {
        val stub = PlayerStub("token")
        val http = player(stub)

        assertEquals(200, status(http, "/moved"))
        assertEquals(listOf<String?>("Bearer token", "Bearer token"), stub.seen)
    }

    @Test
    fun sendsItsTokenToNothingThatLeavesThePlayer() {
        val stub = PlayerStub("token")
        val http = player(stub)
        MockWebServer().use { other ->
            // Another server, to which the player sends its caller, is told nothing.
            val asking = PlayerStub("token")
            other.dispatcher = asking
            other.start()
            stub.away = other.url("/api/v1/settings").toString()

            assertEquals(401, status(http, "/away"))
            assertEquals(listOf<String?>(null), asking.seen)
        }
    }

    @Test
    fun sendsItsTokenOverHttps() {
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        val trusting = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
        val client = patient.newBuilder().sslSocketFactory(trusting.sslSocketFactory(), trusting.trustManager).build()
        val stub = PlayerStub("token")
        server.dispatcher = stub
        server.start()
        val root = playerRoot("localhost", server.port, https = true)

        assertEquals("https", root.scheme)
        assertEquals(200, status(PlayerHttp(root, "token", client)))
        assertEquals(listOf<String?>("Bearer token"), stub.seen)
        // The certificate tells the player: it is asked for no proof.
        assertEquals(emptyList<String?>(), stub.proofs)
    }

    @Test
    fun takesAnotherSchemeForAnotherPlace() {
        // A redirect from HTTPS to the same host over HTTP is not told the token: the proxy encrypts, the plugin does not.
        assertFalse(playerRoot("music.example", 443, https = true).sameOrigin(playerRoot("music.example", 443)))
        assertTrue(playerRoot("music.example", 443, https = true).sameOrigin(playerRoot("music.example", 443, https = true)))
    }

    @Test
    fun takesForATokenWhatAHeaderTakes() {
        assertTrue(isToken("0f3b" + "a".repeat(60)))
        for (text in listOf("", "a b", "a\nb", "тест", "a".repeat(513))) assertFalse(text, isToken(text))
        assertThrows(IllegalArgumentException::class.java) { PlayerHttp(playerRoot("localhost", 3333), "a\nb") }
    }

    @Test
    fun takesAPathOfThePlayerOnly() {
        val http = player(PlayerStub())

        assertEquals(server.url("/api/v1/player?a=1"), http.url("/api/v1/player?a=1"))
        for (path in listOf("//example.com/api", "http://example.com/api", "http://${server.hostName}:1/api")) {
            assertThrows(path, IllegalArgumentException::class.java) { http.url(path) }
        }
    }

    @Test
    fun keepsWhatThePlayerLetsBeKept() {
        val stub = PlayerStub("token")
        server.dispatcher = stub
        server.start()
        val kept = Files.createTempDirectory("http").toFile()
        try {
            val keeping = patient.newBuilder().cache(Cache(kept, 1024 * 1024)).build()
            val http = PlayerHttp(server.url("/"), "token", keeping)
            fun cover() = runBlocking { http.get("/api/v1/playlists/1/items/2/cover") { it.body.bytes() } }

            assertArrayEquals(PlayerStub.Image, cover())
            val asked = stub.seen.size
            assertArrayEquals(PlayerStub.Image, cover())
            // Where the cover of the item is, the player is asked again; the image itself it is not.
            assertEquals(asked + 1, stub.seen.size)

            // What says nothing of being kept is asked for each time.
            assertEquals(200, status(http))
            assertEquals(200, status(http))
            assertEquals(asked + 3, stub.seen.size)
        } finally {
            kept.deleteRecursively()
        }
    }

    @Test
    fun sendsACommandWithOrWithoutABody() {
        val http = player(PlayerStub())

        assertEquals("""{"a":1}""", http.request("PATCH", "/api/v1/player", """{"a":1}""").body!!.let { Buffer().also(it::writeTo).readUtf8() })
        assertEquals(0L, http.request("POST", "/api/v1/player/next").body!!.contentLength())
        assertNull(http.request("GET", "/api/v1/player").body)
        assertNull(http.request("DELETE", "/api/v1/queue").body)
        assertThrows(IllegalArgumentException::class.java) { http.request("GET", "/api/v1/player", "{}") }
    }
}
