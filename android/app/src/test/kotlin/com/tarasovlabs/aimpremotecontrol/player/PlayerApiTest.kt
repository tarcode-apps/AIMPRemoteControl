package com.tarasovlabs.aimpremotecontrol.player

import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.network.LocalNetworks
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.PlayerStub
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerApiTest {
    private val server = MockWebServer()

    // The app's own timeouts suit a player, not a computer busy with a build.
    private val patient = OkHttpClient.Builder().readTimeout(1, TimeUnit.MINUTES).build()

    // What a player proved holds while the networks of the device stay: each test has its own.
    @Before
    fun newNetworks() = LocalNetworks.changed()

    @After
    fun close() = server.close()

    private fun api(dispatcher: Dispatcher = PlayerStub()): PlayerApi {
        server.dispatcher = dispatcher
        server.start()
        return PlayerApi(PlayerHttp(server.url("/"), base = patient))
    }

    /** What the player was asked: the method, the path and the body. */
    private fun asked(): String = server.takeRequest().run { "$method $target ${body?.utf8().orEmpty()}".trim() }

    @Test
    fun readsWhatThePlayerIsDoing() = runBlocking {
        val api = api(object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse.Builder()
                .body("""{"state":"paused","position":1.5,"duration":60,"volume":0.5,"mute":false,"track":null}""")
                .build()
        })

        val state = api.state { 7000 }

        assertEquals("GET /api/v1/player", asked())
        assertEquals(PlayerState(Playback.Paused, null, 1.5, 60.0, volume = 0.5, receivedAt = 7000), state)
    }

    @Test
    fun sendsThePlayersOwnCommands() = runBlocking {
        val api = api()

        api.play()
        assertEquals("POST /api/v1/player/play", asked())
        api.pause()
        assertEquals("POST /api/v1/player/pause", asked())
        api.next()
        assertEquals("POST /api/v1/player/next", asked())
        api.previous()
        assertEquals("POST /api/v1/player/previous", asked())
    }

    @Test
    fun seeksByThePositionInSeconds() = runBlocking {
        val api = api()

        api.seek(120.5)
        assertEquals("""PATCH /api/v1/player {"position":120.5}""", asked())
        api.seek(0.0)
        assertEquals("""PATCH /api/v1/player {"position":0.0}""", asked())
    }

    @Test
    fun setsTheVolumeAndTheMuteApartOrTogether() = runBlocking {
        val api = api()

        api.setVolume(0.55, mute = null)
        assertEquals("""PATCH /api/v1/player {"volume":0.55}""", asked())
        api.setVolume(null, mute = true)
        assertEquals("""PATCH /api/v1/player {"mute":true}""", asked())
        api.setVolume(0.6, mute = false)
        assertEquals("""PATCH /api/v1/player {"volume":0.6,"mute":false}""", asked())
    }

    @Test
    fun sendsACommandAsTheDeviceThePlayerLetIn() = runBlocking {
        val stub = PlayerStub("token")
        server.dispatcher = stub
        server.start()

        PlayerApi(PlayerHttp(server.url("/"), "token", patient)).next()

        assertEquals("Bearer token", stub.seen.last())
    }

    @Test
    fun failsWhenThePlayerRefusesACommand() {
        val api = api(object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse.Builder().code(500).build()
        })

        val failure = assertThrows(HttpStatusException::class.java) { runBlocking { api.play() } }

        assertEquals(500, failure.code)
    }

    @Test
    fun failsWhenThePlayerIsNotThere() {
        val api = api()
        server.close()

        assertThrows(IOException::class.java) { runBlocking { api.play() } }
    }
}
