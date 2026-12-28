package com.tarasovlabs.aimpremotecontrol.network

import java.net.ProtocolException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class PlayerAccessTest {
    private val server = MockWebServer()

    // What a player proved holds while the networks of the device stay: each test has its own.
    @Before
    fun newNetworks() = LocalNetworks.changed()

    @After
    fun closeServer() = server.close()

    // The app's own timeouts suit a player, not a computer busy with a build.
    private val patient = OkHttpClient.Builder().readTimeout(1, TimeUnit.MINUTES).build()

    /** A player that answers the next request with [body]. */
    private fun access(body: String, code: Int = 200): PlayerAccess {
        server.enqueue(MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build())
        server.start()
        return PlayerAccess(PlayerHttp(server.url("/"), base = patient))
    }

    /** What the player was asked: the method, the path and the body. */
    private fun asked(): String = server.takeRequest().let { "${it.method} ${it.target} ${it.body?.utf8()}" }

    @Test
    fun asksToBeLetInAsAnApp() = runBlocking {
        val access = access(
            """{"id":"5f0c","secret":"9b1c","name":"Pixel","address":"192.168.1.5","host":null,"hasManagers":true}"""
        )

        val request = access.ask("Pixel \"8\"")

        assertEquals(AccessRequest("9b1c", "Pixel", "192.168.1.5", host = null, hasManagers = true), request)
        assertEquals("""POST /api/v1/access/requests {"name":"Pixel \"8\"","kind":"app"}""", asked())
        assertNull(server.takeRequest(0, TimeUnit.SECONDS))
    }

    @Test
    fun tellsTheNameARequestCameThrough() = runBlocking {
        val access = access("""{"secret":"9b1c","name":"Pixel","address":"10.0.0.2","host":"music.example"}""")

        assertEquals(AccessRequest("9b1c", "Pixel", "10.0.0.2", "music.example", hasManagers = false), access.ask("Pixel"))
    }

    @Test
    fun asksWhatBecameOfARequestByItsSecret() = runBlocking {
        val access = access("""{"state":"pending","hasManagers":true}""")

        assertEquals(AccessAnswer.Pending(hasManagers = true), access.answer("9b1c"))
        assertEquals("""POST /api/v1/access/requests/state {"secret":"9b1c"}""", asked())
    }

    @Test
    fun takesTheTokenOfARequestThatWasAllowed() = runBlocking {
        val access = access("""{"state":"allowed","token":"4e7a"}""")

        assertEquals(AccessAnswer.Allowed("4e7a"), access.answer("9b1c"))
    }

    @Test
    fun tellsARequestThatWasDeclined() = runBlocking {
        val access = access("""{"state":"declined"}""")

        assertEquals(AccessAnswer.Declined, access.answer("9b1c"))
    }

    @Test
    fun aRequestThePlayerDoesNotKnowIsGone() = runBlocking {
        val access = access("""{"error":{"code":"accessRequestNotFound"}}""", code = 404)

        assertEquals(AccessAnswer.Gone, access.answer("9b1c"))
    }

    @Test
    fun takesARequestBack() = runBlocking {
        val access = access("{}")

        access.withdraw("9b1c")

        assertEquals("""POST /api/v1/access/requests/withdraw {"secret":"9b1c"}""", asked())
    }

    @Test
    fun endsTheSessionOfItsToken() = runBlocking {
        server.dispatcher = PlayerStub("4e7a")
        server.start()

        PlayerAccess(PlayerHttp(server.url("/"), "4e7a", patient)).leave()

        // The player proves first that it has the session.
        assertEquals("/api/v1/access/proof", server.takeRequest().target)
        val request = server.takeRequest()
        assertEquals("DELETE /api/v1/access/session", "${request.method} ${request.target}")
        assertEquals("Bearer 4e7a", request.headers["Authorization"])
    }

    @Test
    fun aSessionThePlayerHasNoMoreIsEndedAlready() {
        for (code in listOf(401, 404)) {
            MockWebServer().use { other ->
                // It has no session to prove, and is asked as anybody.
                other.enqueue(MockResponse.Builder().code(404).body("{}").build())
                other.enqueue(MockResponse.Builder().code(code).body("{}").build())
                other.start()
                runBlocking { PlayerAccess(PlayerHttp(other.url("/"), "4e7a", patient)).leave() }
            }
        }
        val access = access("""{"error":{"code":"internal"}}""", code = 500)
        val failure = assertThrows(HttpStatusException::class.java) { runBlocking { access.leave() } }
        assertEquals(500, failure.code)
    }

    @Test
    fun tellsAnErrorOfThePlayerApart() {
        val access = access("""{"error":{"code":"invalidBody"}}""", code = 400)

        val failure = assertThrows(HttpStatusException::class.java) { runBlocking { access.ask("Pixel") } }

        assertEquals(400, failure.code)
    }

    @Test
    fun takesNoAnswerThatIsNotAPlayers() {
        val answers = listOf(
            "<html>",
            "{}",
            """{"state":"allowed"}""",
            """{"state":"allowed","token":"a\nb"}""",
            """{"state":"granted","token":"4e7a"}"""
        )
        for (answer in answers) {
            MockWebServer().use { other ->
                other.enqueue(MockResponse.Builder().code(200).body(answer).build())
                other.start()
                val access = PlayerAccess(PlayerHttp(other.url("/"), base = patient))

                assertThrows(answer, ProtocolException::class.java) { runBlocking { access.answer("9b1c") } }
            }
        }
        val access = access("""{"name":"Pixel"}""")
        assertThrows(ProtocolException::class.java) { runBlocking { access.ask("Pixel") } }
    }
}
