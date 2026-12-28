package com.tarasovlabs.aimpremotecontrol.bridge

import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.network.LocalNetworks
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.playerRoot
import com.tarasovlabs.aimpremotecontrol.network.PlayerStub
import com.tarasovlabs.aimpremotecontrol.network.StreamStub
import com.tarasovlabs.aimpremotecontrol.player.ConnectionTimes
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesChange
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesList
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesOutcome
import com.tarasovlabs.aimpremotecontrol.playerdata.MaxSettingValue
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerData
import com.tarasovlabs.aimpremotecontrol.playerdata.changed
import com.tarasovlabs.aimpremotecontrol.playerdata.fileUri
import com.tarasovlabs.aimpremotecontrol.playerdata.withSetting
import com.tarasovlabs.aimpremotecontrol.players.PlayerIcon
import java.io.IOException
import java.util.Base64
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import com.tarasovlabs.aimpremotecontrol.transfers.Refusal
import com.tarasovlabs.aimpremotecontrol.transfers.UploadState
import com.tarasovlabs.aimpremotecontrol.transfers.UploadView
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeSessionTest {
    private val server = MockWebServer()
    private val streams = StreamStub()
    private val scope = CoroutineScope(Job() + Dispatchers.Default.limitedParallelism(1))
    private val connection = MutableStateFlow<PlayerConnection?>(null)
    private val told = LinkedBlockingQueue<String>()
    private val faults = LinkedBlockingQueue<String>()
    private var greetings = 0
    private var disconnects = 0
    private var accessRequests = 0

    // What the player says as the device leaves: nothing where it ends the session.
    @Volatile
    private var leaving: suspend () -> Unit = {}
    private val saved = LinkedBlockingQueue<Saving>()

    @Volatile
    private var saving = Saved.Started
    private val uploads = MutableStateFlow(emptyList<UploadView>())
    private val uploadsAsked = LinkedBlockingQueue<UploadAsk>()

    @Volatile
    private var uploading: suspend () -> Uploaded = { Uploaded.Started(2) }
    private val cancelled = LinkedBlockingQueue<Int>()
    private val shared = MutableStateFlow<SharedView?>(null)

    @Volatile
    private var sharedDrops = 0

    // As the app has it: the playlist is asked for until the page is told of it.
    private val shown = MutableStateFlow<Shown?>(null)
    @Volatile
    private var player = GreetedPlayer(PlayerIcon.Desktop)
    private val playerData = MemoryPlayerData()

    private val session = BridgeSession(
        scope,
        connection,
        { player },
        { greetings++ },
        { disconnects++ },
        { leaving() },
        { accessRequests++ },
        { saved.add(it); saving },
        uploads,
        { uploadsAsked.add(it); uploading() },
        cancelled::add,
        shared,
        { sharedDrops++ },
        shown,
        { shown.value = null },
        playerData,
        faults::add
    )

    // What a player proved holds while the networks of the device stay: each test has its own.
    @Before
    fun newNetworks() = LocalNetworks.changed()

    @After
    fun close() {
        session.close()
        scope.cancel()
        connection.value?.close()
        server.close()
        streams.close()
    }

    // The app's own timeouts suit a player, not a computer busy with a build.
    private val patient = OkHttpClient.Builder().readTimeout(1, TimeUnit.MINUTES).build()

    // Retries that never come: a test tells by itself when the stream is tried.
    private val times = ConnectionTimes(firstRetry = 60_000, maxRetry = 60_000, lossGrace = 60_000)

    private fun connect(http: PlayerHttp): PlayerConnection {
        val time = { System.nanoTime() / 1_000_000 }
        return PlayerConnection(http, times, time, time) {}.also { connection.value = it }
    }

    /** A player that answers requests; its stream of events is busy. */
    private fun player(stub: PlayerStub = PlayerStub("token"), token: String = "token"): PlayerStub {
        server.dispatcher = stub
        server.start()
        connect(PlayerHttp(server.url("/"), token, patient))
        return stub
    }

    private fun tell(message: String) = session.receive(message, told::add)

    /** Greets as a page does, and takes what the app tells a page that greets. */
    private fun greet() {
        tell("""{"type":"hello"}""")
        repeat(AfterGreeting.size + 1) { answer() }
    }

    private fun answer(patience: Long = Patience): JsonObject? =
        told.poll(patience, TimeUnit.MILLISECONDS)?.let { Json.parseToJsonElement(it).jsonObject }

    private fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.content
    private fun JsonObject.icon() = getValue("player").jsonObject.text("icon")

    /**
     * The paths the player was asked for, in the order they came, but the requests for a proof of the session, which
     * go before the token.
     */
    private fun asked(): List<String> =
        List(server.requestCount) { server.takeRequest().target }.filter { it != "/api/v1/access/proof" }

    @Test
    fun readsAMessage() {
        assertNotNull(readMessage("""{"type":"hello"}"""))
        assertNotNull(readMessage("""{"type":"disconnect","more":[1,2]}"""))

        val none = listOf(
            null, "", "hello", """{"type":""", """["hello"]""", """{"kind":"hello"}""", """{"type":1}""", """{"type":null}"""
        )
        for (text in none) assertNull(text, readMessage(text))
    }

    @Test
    fun readsNoMessageLongerThanOneMayBe() {
        val message = """{"type":"hello","more":"%s"}"""
        val room = MaxMessageLength - message.format("").length

        assertNotNull(readMessage(message.format("a".repeat(room))))
        assertNull(readMessage(message.format("a".repeat(room + 1))))
    }

    @Test
    fun greetsWithTheIconThePlayerHasNow() {
        player = GreetedPlayer(PlayerIcon.LivingRoom)
        tell("""{"type":"hello"}""")
        assertEquals("livingRoom", answer()!!.icon())

        // Changed in the list since: the next page is told the new one.
        player = GreetedPlayer(PlayerIcon.Tv)
        tell("""{"type":"hello"}""")
        assertEquals("tv", generateSequence { answer() }.first { it.text("type") == "hello" }.icon())
    }

    @Test
    fun greetsWithTheFormsOfTheHostThatAreKnown() {
        player = GreetedPlayer(PlayerIcon.Desktop, ip = "192.168.88.10", dns = "pc.admin.lan")
        tell("""{"type":"hello"}""")
        val known = answer()!!.getValue("player").jsonObject
        assertEquals("192.168.88.10", known.text("ip"))
        assertEquals("pc.admin.lan", known.text("dns"))

        player = GreetedPlayer(PlayerIcon.Desktop, ip = "192.168.88.10")
        tell("""{"type":"hello"}""")
        val unnamed = generateSequence { answer() }.first { it.text("type") == "hello" }.getValue("player").jsonObject
        assertEquals(setOf("icon", "ip"), unnamed.keys)
    }

    @Test
    fun greetsWithWhatTheAppCanDo() {
        tell("""{"type":"hello"}""")

        val features =
            """["disconnect","api","download","upload","uploadFolder","share","settings","favorites","leave","requestAccess"]"""
        assertEquals("""{"type":"hello","features":$features,"player":{"icon":"desktop"}}""", told.poll())
        assertEquals(1, greetings)
        // And then the settings and the favorites kept, the uploads there are, and the files shared, of which there
        // are none.
        val then = List(4) { told.poll(Patience, TimeUnit.MILLISECONDS) }.toSet()
        assertEquals(
            setOf(
                """{"type":"settings","values":{}}""",
                """{"type":"favorites","revision":0,"records":[]}""",
                """{"type":"uploads","uploads":[]}""",
                """{"type":"shared","files":0}"""
            ),
            then
        )
    }

    @Test
    fun leavesThePlayerAndTellsThePageWhatCameOfIt() {
        tell("""{"type":"leave","id":1}""")
        assertEquals("""{"type":"leave","id":1}""", told.poll(Patience, TimeUnit.MILLISECONDS))

        leaving = { throw HttpStatusException(500) }
        tell("""{"type":"leave","id":2}""")
        assertEquals("""{"type":"leave","id":2,"status":500}""", told.poll(Patience, TimeUnit.MILLISECONDS))

        leaving = { throw IOException("no answer") }
        tell("""{"type":"leave","id":3}""")
        assertEquals("""{"type":"leave","id":3,"error":"network"}""", told.poll(Patience, TimeUnit.MILLISECONDS))

        tell("""{"type":"leave"}""")
        assertEquals(1, faults.size)
    }

    @Test
    fun leavesWhatItDoesNotKnowAlone() {
        tell("""{"type":"dance"}""")
        tell("not a message")
        tell("""{"type":"disconnect"}""")

        assertEquals(2, faults.size)
        assertEquals(1, disconnects)
        assertTrue(told.isEmpty())
    }

    @Test
    fun asksThePlayerAsTheDeviceItLetIn() {
        player()

        tell("""{"type":"request","id":7,"method":"GET","path":"/api/v1/player?a=1"}""")

        val answer = answer()!!
        assertEquals("response", answer.text("type"))
        assertEquals(7, answer.getValue("id").jsonPrimitive.int)
        // The stub lets in a request with the token alone.
        assertEquals(200, answer.getValue("status").jsonPrimitive.int)
        assertEquals("{}", answer.text("body"))
        assertEquals("/api/v1/player?a=1", answer.text("url"))
    }

    @Test
    fun asksForAVersionOfTheApiItDoesNotKnow() {
        player(PlayerStub(), token = "")

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v2/player"}""")

        assertEquals(200, answer()!!.getValue("status").jsonPrimitive.int)
        assertEquals(listOf("/api/v2/player"), asked().filter { it != "/api/v1/events" })
    }

    @Test
    fun sendsTheBodyOfARequest() {
        player()

        tell("""{"type":"request","id":1,"method":"PATCH","path":"/api/v1/player","body":"{\"volume\":0.5}"}""")
        tell("""{"type":"request","id":2,"method":"POST","path":"/api/v1/player/next"}""")
        repeat(2) { assertEquals(200, answer()!!.getValue("status").jsonPrimitive.int) }

        val sent = List(server.requestCount) { server.takeRequest() }
        val patch = sent.last { it.method == "PATCH" }
        assertEquals("""{"volume":0.5}""", patch.body!!.utf8())
        assertEquals("application/json; charset=utf-8", patch.headers["Content-Type"])
        assertEquals(0, sent.last { it.method == "POST" }.body!!.size)
    }

    @Test
    fun givesAFileAsItsBytesAndWhereItWasFound() {
        player()

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/playlists/1/items/2/cover","file":true}""")

        val answer = answer()!!
        assertEquals("/api/v1/covers/abc?size=64", answer.text("url"))
        assertEquals("image/png", answer.text("contentType"))
        assertArrayEquals(PlayerStub.Image, Base64.getDecoder().decode(answer.text("base64")))
    }

    @Test
    fun passesOnAnAnswerThatIsAnError() {
        player(PlayerStub(), token = "")

        // A path is taken for where it leads.
        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/player/../none"}""")

        val answer = answer()!!
        assertEquals(404, answer.getValue("status").jsonPrimitive.int)
        assertEquals("application/json", answer.text("contentType"))
        assertEquals("""{"error":{"code":"notFound"}}""", answer.text("body"))
        assertEquals(listOf("/api/v1/none"), asked().filter { it != "/api/v1/events" })
    }

    @Test
    fun asksForNothingButTheApi() {
        player()
        val refused = listOf(
            """"method":"GET","path":"/RPC_JSON"""",
            """"method":"GET","path":"/"""",
            """"method":"GET","path":"/api"""",
            """"method":"GET","path":"/apis/v1/player"""",
            """"method":"GET","path":"/api/v1/../../RPC_JSON"""",
            """"method":"GET","path":"//example.com/api/v1/player"""",
            """"method":"GET","path":"http://example.com/api/v1/player"""",
            // The stream of events is the app's own, however its path is written.
            """"method":"GET","path":"/api/v1/events"""",
            """"method":"GET","path":"/api/v1/%65vents"""",
            // So is what the device does about its own access: a ticket and a request for access give the page
            // what stands in for the token.
            """"method":"POST","path":"/api/v1/access/tickets","body":"{}"""",
            """"method":"POST","path":"/api/v1/access/requests","body":"{}"""",
            """"method":"POST","path":"/api/v1/access%2Frequests/state","body":"{}"""",
            """"method":"DELETE","path":"/api/v1/access/session"""",
            """"method":"TRACE","path":"/api/v1/player"""",
            """"method":"GET","path":"/api/v1/player","body":"{}"""",
            """"method":"POST","path":"/api/v1/player","body":{"volume":1}""",
            """"method":"GET","path":"/api/v1/player","file":"yes"""",
            """"method":"GET""""
        )

        for ((id, request) in refused.withIndex()) {
            tell("""{"type":"request","id":$id,$request}""")
            val answer = answer()!!
            assertEquals(request, "refused", answer.text("error"))
            assertEquals(id, answer.getValue("id").jsonPrimitive.int)
        }
        tell("""{"type":"request","method":"GET","path":"/api/v1/player"}""")

        assertEquals(1, faults.size)
        assertEquals(emptyList<String>(), asked().filter { it != "/api/v1/events" })
    }

    @Test
    fun tellsOfAPlayerThatDoesNotAnswer() {
        player()
        val connection = connection.value!!
        server.close()

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/player"}""")

        assertEquals("network", answer()!!.text("error"))
        // The connection hears of it, and tells the loss without waiting.
        assertFalse(runBlocking { withTimeout(Patience) { connection.status.first { !it.online } } }.checking)
    }

    @Test
    fun tellsTheConnectionOfADeviceThePlayerRefuses() {
        player(token = "other")

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/player"}""")

        assertEquals(401, answer()!!.getValue("status").jsonPrimitive.int)
        assertTrue(connection.value!!.refused.value)
    }

    @Test
    fun endsARequestThePageNoLongerWaitsFor() {
        player()

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/slow"}""")
        tell("""{"type":"abort","id":1}""")

        assertNull(answer(PlayerStub.Slow + 1000))
    }

    @Test
    fun answersNoPageButTheOneThatIsLoaded() {
        player()

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/slow"}""")
        tell("""{"type":"hello"}""")

        assertEquals("hello", answer()!!.text("type"))
        assertEquals(AfterGreeting, List(AfterGreeting.size) { answer()!!.text("type") }.toSet())
        assertNull(answer(PlayerStub.Slow + 1000))
    }

    @Test
    fun takesNoMoreRequestsThanItCanKeep() {
        player()

        repeat(MaxRequests) { tell("""{"type":"request","id":$it,"method":"GET","path":"/api/v1/slow"}""") }
        tell("""{"type":"request","id":$MaxRequests,"method":"GET","path":"/api/v1/player"}""")

        val answer = answer()!!
        assertEquals(MaxRequests, answer.getValue("id").jsonPrimitive.int)
        assertEquals("busy", answer.text("error"))
    }

    @Test
    fun passesOnNoAnswerLongerThanOneMayBe() {
        val stub = player()

        stub.long = MaxAnswerLength.toInt()
        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/long"}""")
        assertEquals(MaxAnswerLength.toInt(), answer(Long)!!.text("body").length)

        stub.long = MaxAnswerLength.toInt() + 1
        tell("""{"type":"request","id":2,"method":"GET","path":"/api/v1/long"}""")
        assertEquals("too long", answer(Long)!!.text("error"))
    }

    @Test
    fun waitsForTheConnectionToBeThere() {
        server.dispatcher = PlayerStub()
        server.start()

        tell("""{"type":"request","id":1,"method":"GET","path":"/api/v1/player"}""")
        assertNull(answer(500))
        connect(PlayerHttp(server.url("/"), base = patient))

        assertEquals(200, answer()!!.getValue("status").jsonPrimitive.int)
    }

    @Test
    fun savesTheFileThePlayerOffers() {
        player()

        tell("""{"type":"download","id":3,"path":"/api/v1/playlists/1/items/file?uri=a"}""")

        val answer = answer()!!
        assertEquals("download", answer.text("type"))
        assertEquals(3, answer.getValue("id").jsonPrimitive.int)
        assertEquals(200, answer.getValue("status").jsonPrimitive.int)
        val path = "/api/v1/playlists/1/items/file?uri=a"
        assertEquals(Saving(path, "А.flac", "audio/flac", PlayerStub.FileLength.toLong(), "\"1-2-3\""), saved.poll())
    }

    @Test
    fun passesOnThePlayersRefusalOfADownload() {
        player(PlayerStub(), token = "")

        tell("""{"type":"download","id":1,"path":"/api/v1/none"}""")

        val answer = answer()!!
        assertEquals("download", answer.text("type"))
        assertEquals(404, answer.getValue("status").jsonPrimitive.int)
        assertEquals("""{"error":{"code":"notFound"}}""", answer.text("body"))
        assertTrue(saved.isEmpty())
    }

    @Test
    fun savesNothingButAFileOfTheApi() {
        player()

        // Not a file to save, not the API, no path, a path longer than one may be.
        val long = """"path":"/api/v1/playlists/1/items/file?uri=${"a".repeat(MaxTransferPath)}""""
        for (path in listOf(""""path":"/api/v1/player"""", """"path":"/RPC_JSON"""", """"path":1""", long)) {
            tell("""{"type":"download","id":1,$path}""")
            assertEquals(path, "refused", answer()!!.text("error"))
        }
        assertTrue(saved.isEmpty())
    }

    @Test
    fun tellsWhatKeptTheAppFromSaving() {
        player()

        saving = Saved.Denied
        tell("""{"type":"download","id":1,"path":"/api/v1/playlists/1/items/file"}""")
        assertEquals("denied", answer()!!.text("error"))

        saving = Saved.Failed
        tell("""{"type":"download","id":2,"path":"/api/v1/playlists/1/items/file"}""")
        assertEquals("failed", answer()!!.text("error"))
    }

    @Test
    fun takesNoMoreDownloadsThanItCanKeep() {
        player()

        repeat(MaxDownloadsAsked) { tell("""{"type":"download","id":$it,"path":"/api/v1/slow"}""") }
        tell("""{"type":"download","id":$MaxDownloadsAsked,"path":"/api/v1/playlists/1/items/file"}""")

        val answer = answer()!!
        assertEquals(MaxDownloadsAsked, answer.getValue("id").jsonPrimitive.int)
        assertEquals("failed", answer.text("error"))
        assertTrue(saved.isEmpty())
    }

    @Test
    fun tellsOfAPlayerThatDoesNotAnswerADownload() {
        player()
        server.close()

        tell("""{"type":"download","id":1,"path":"/api/v1/playlists/1/items/file"}""")

        assertEquals("network", answer()!!.text("error"))
    }

    @Test
    fun sendsTheFilesTheUserPicks() {
        player()
        val path = "/api/v1/playlists/%7B1%7D/upload?placement=end"

        tell("""{"type":"upload","id":4,"path":"$path","playlistId":"{1}","formats":["mp3","FLAC","mp+","iso.wv"]}""")

        val answer = answer()!!
        assertEquals("upload", answer.text("type"))
        assertEquals(4, answer.getValue("id").jsonPrimitive.int)
        assertEquals(2, answer.getValue("files").jsonPrimitive.int)
        assertEquals(UploadAsk(path, "{1}", listOf("mp3", "FLAC", "mp+", "iso.wv")), uploadsAsked.poll())

        // Into a new playlist, which has no name yet; the page need not name the formats.
        tell("""{"type":"upload","id":5,"path":"/api/v1/playlists/upload","playlistId":null}""")
        assertEquals(5, answer()!!.getValue("id").jsonPrimitive.int)
        assertEquals(UploadAsk("/api/v1/playlists/upload", null, emptyList()), uploadsAsked.poll())
        // The player is asked nothing yet: the app does that once the user has picked the files. The stream of events
        // is the connection's own, and may be opening.
        assertEquals(emptyList<String>(), asked().filter { it != "/api/v1/events" })

        // A folder, and the files another app shared.
        for ((id, source) in listOf(6 to "folder", 7 to "shared", 8 to "files")) {
            tell("""{"type":"upload","id":$id,"path":"$path","playlistId":"{1}","source":"$source"}""")
            assertEquals(id, answer()!!.getValue("id").jsonPrimitive.int)
        }
        assertEquals(
            listOf(UploadFrom.Folder, UploadFrom.Shared, UploadFrom.Files),
            List(3) { uploadsAsked.poll()!!.from }
        )
    }

    @Test
    fun sendsNothingButToTheApi() {
        player()

        val path = """"path":"/api/v1/playlists/upload""""
        val tooManyFormats = List(MaxFormats + 1) { "\"mp3\"" }.joinToString(",")
        val refused = listOf(
            """"path":"/RPC_JSON"""",
            """"path":"http://elsewhere/api/v1/playlists/upload"""",
            """"path":"/api/v1/${"a".repeat(MaxTransferPath)}"""",
            """"path":1""",
            """$path,"playlistId":1""",
            """$path,"playlistId":"${"a".repeat(MaxPlaylistId + 1)}"""",
            """$path,"formats":"mp3"""",
            """$path,"formats":["mp3",1]""",
            """$path,"formats":["../x"]""",
            """$path,"formats":["a\\b"]""",
            """$path,"formats":["a\u0001"]""",
            """$path,"formats":["${"a".repeat(17)}"]""",
            """$path,"formats":[$tooManyFormats]""",
            """$path,"source":"disk"""",
            """$path,"source":"Folder"""",
            """$path,"source":1"""
        )
        for (fields in refused) {
            tell("""{"type":"upload","id":1,$fields}""")
            assertEquals(fields.take(100), "refused", answer()!!.text("error"))
        }
        assertTrue(uploadsAsked.isEmpty())
    }

    @Test
    fun tellsWhatKeptTheAppFromSending() {
        player()
        val upload = """{"type":"upload","id":%d,"path":"/api/v1/playlists/upload"}"""

        uploading = { Uploaded.Started(0) }
        tell(upload.format(1))
        assertEquals(0, answer()!!.getValue("files").jsonPrimitive.int)

        uploading = { Uploaded.TooMany(150, 100) }
        tell(upload.format(2))
        val tooMany = answer()!!
        assertEquals("too many", tooMany.text("error"))
        assertEquals(150, tooMany.getValue("files").jsonPrimitive.int)
        assertEquals(100, tooMany.getValue("limit").jsonPrimitive.int)

        uploading = { Uploaded.Failed }
        tell(upload.format(3))
        assertEquals("failed", answer()!!.text("error"))

        uploading = { Uploaded.Empty }
        tell(upload.format(4))
        assertEquals("empty", answer()!!.text("error"))
    }

    // As a page may that asks from the answer itself.
    private fun tellAgainAsAnswered(message: String) = session.receive(message.format(1)) {
        told.add(it)
        tell(message.format(2))
    }

    @Test
    fun takesAnUploadAsTheOneBeforeIsAnswered() {
        player()
        uploading = { Uploaded.Started(3) }

        tellAgainAsAnswered("""{"type":"upload","id":%d,"path":"/api/v1/playlists/upload"}""")

        repeat(2) { assertEquals(3, answer()!!.getValue("files").jsonPrimitive.int) }
    }

    @Test
    fun takesALeaveAsTheOneBeforeIsAnswered() {
        player()
        leaving = { throw HttpStatusException(500) }

        tellAgainAsAnswered("""{"type":"leave","id":%d}""")

        repeat(2) { assertEquals(500, answer()!!.getValue("status").jsonPrimitive.int) }
    }

    @Test
    fun hasTheUserPickTheFilesOfOneUploadAtATime() {
        player()
        val picked = CompletableDeferred<Uploaded>()
        uploading = { picked.await() }
        val upload = """{"type":"upload","id":%d,"path":"/api/v1/playlists/upload"}"""

        tell(upload.format(1))
        assertNotNull(uploadsAsked.poll(Patience, TimeUnit.MILLISECONDS))
        tell(upload.format(2))
        val busy = answer()!!
        assertEquals(2, busy.getValue("id").jsonPrimitive.int)
        assertEquals("busy", busy.text("error"))

        picked.complete(Uploaded.Started(1))
        assertEquals(1, answer()!!.getValue("id").jsonPrimitive.int)
        tell(upload.format(3))
        assertEquals(3, answer()!!.getValue("id").jsonPrimitive.int)
    }

    @Test
    fun tellsThePageOfTheUploads() {
        greet()

        val waiting = UploadView(1000001, "player", "{1}", "One.flac", 3, since = 1)
        val sending = waiting.copy(state = UploadState.Sending, current = 2, fileName = "Two.flac", fraction = 0.5)
        uploads.value = listOf(sending)
        val shown = answer()!!
        assertEquals("uploads", shown.text("type"))
        val upload = shown.getValue("uploads").jsonArray.single().jsonObject
        assertEquals(1000001, upload.getValue("id").jsonPrimitive.int)
        assertEquals("{1}", upload.text("playlistId"))
        assertEquals("One.flac", upload.text("name"))
        assertNull(upload["folder"])
        assertEquals(3, upload.getValue("total").jsonPrimitive.int)
        assertEquals("sending", upload.text("state"))
        assertEquals(2, upload.getValue("current").jsonPrimitive.int)
        assertEquals("Two.flac", upload.text("fileName"))
        assertEquals(0.5, upload.getValue("fraction").jsonPrimitive.double, 0.0)
        assertNull(upload["error"])

        // The player's refusal as it came, for the page to tell in its own words; or the app's reason.
        val refused = waiting.copy(
            state = UploadState.Failed,
            reason = "Read-only",
            refusal = Refusal(403, "application/json", """{"error":{"code":"playlistReadOnly"}}""")
        )
        val failed = waiting.copy(id = 1000002, playlistId = null, state = UploadState.Failed, reason = "Gone")
        uploads.value = listOf(refused, failed)
        val (first, second) = answer()!!.getValue("uploads").jsonArray.map { it.jsonObject }
        val refusal = first.getValue("error").jsonObject
        assertEquals(403, refusal.getValue("status").jsonPrimitive.int)
        assertEquals("application/json", refusal.text("contentType"))
        assertEquals("""{"error":{"code":"playlistReadOnly"}}""", refusal.text("body"))
        assertNull(refusal["reason"])
        assertEquals(JsonNull, second["playlistId"])
        assertEquals("Gone", second.getValue("error").jsonObject.text("reason"))

        // A folder is named by itself, and not by the first of its files.
        uploads.value = listOf(waiting.copy(name = "Album", folder = true))
        val folder = answer()!!.getValue("uploads").jsonArray.single().jsonObject
        assertEquals("Album", folder.text("name"))
        assertEquals(true, folder.getValue("folder").jsonPrimitive.boolean)
    }

    @Test
    fun tellsThePageOfTheSharedFiles() {
        greet()

        shared.value = SharedView(3, "One.flac")
        assertEquals("""{"type":"shared","files":3,"name":"One.flac"}""", told.poll(Patience, TimeUnit.MILLISECONDS))
        shared.value = null
        assertEquals("""{"type":"shared","files":0}""", told.poll(Patience, TimeUnit.MILLISECONDS))

        tell("""{"type":"dropShared"}""")
        assertEquals(1, sharedDrops)
    }

    @Test
    fun tellsThePageOnceOfThePlaylistToShow() {
        // Asked for before the page greets: it is told as it does.
        shown.value = Shown.Playlist("{2}")
        tell("""{"type":"hello"}""")
        val greeted = List(AfterGreeting.size + 2) { answer()!! }
        val show = greeted.single { it.text("type") == "showPlaylist" }
        assertEquals("{2}", show.text("playlistId"))
        // Taken back once the message is on its way, on the session's own thread.
        assertNull(runBlocking { withTimeout(Patience) { shown.first { it == null } } })

        // Asked for while it is there; and not again to a page that greets anew.
        shown.value = Shown.Playlist("{3}")
        assertEquals("""{"type":"showPlaylist","playlistId":"{3}"}""", told.poll(Patience, TimeUnit.MILLISECONDS))
        tell("""{"type":"hello"}""")
        assertEquals(AfterGreeting + "hello", List(AfterGreeting.size + 1) { answer()!!.text("type") }.toSet())
        assertNull(answer(500))
    }

    @Test
    fun asksForAccessWhenThePageSays() {
        tell("""{"type":"requestAccess"}""")

        assertEquals(1, accessRequests)
        assertTrue(faults.isEmpty())
    }

    @Test
    fun tellsThePageToShowTheConnections() {
        tell("""{"type":"hello"}""")
        repeat(AfterGreeting.size + 1) { answer() }

        shown.value = Shown.Connections("5f0c3a9e2b7d4c18")

        assertEquals(
            """{"type":"showConnections","requestId":"5f0c3a9e2b7d4c18"}""",
            told.poll(Patience, TimeUnit.MILLISECONDS)
        )
        assertNull(runBlocking { withTimeout(Patience) { shown.first { it == null } } })
    }

    @Test
    fun cancelsTheUploadThePageAsksToCancel() {
        tell("""{"type":"cancel","id":1000001}""")
        tell("""{"type":"cancel","id":"1000002"}""")
        tell("""{"type":"cancel","id":9999999999}""")

        assertEquals(1000001, cancelled.poll(Patience, TimeUnit.MILLISECONDS))
        assertNull(cancelled.poll(500, TimeUnit.MILLISECONDS))
    }

    @Test
    fun tellsThePageOfTheStreamAndTheConnection() {
        connect(PlayerHttp(playerRoot(streams.host, streams.port), base = patient))
        val stream = streams.stream()
        stream.send("hello", """{"name":"PC"}""")

        tell("""{"type":"events","listen":true}""")
        val first = List(3) { answer()!! }
        stream.send("ping")
        stream.send("queue", """{"count":1}""")

        val heard = first + answer()!!
        val status = heard.single { it.text("type") == "connection" }
        assertTrue(status.getValue("online").jsonPrimitive.boolean)
        assertFalse(status.getValue("checking").jsonPrimitive.boolean)
        assertFalse(status.getValue("closed").jsonPrimitive.boolean)
        assertEquals(JsonNull, status["retryAt"])
        // The stream was open before the page came: it is told so, and of the player the stream began with.
        val stream3 = heard.filter { it.text("type") != "connection" }
        assertEquals("open", stream3[0].text("type"))
        assertEquals(listOf("hello", """{"name":"PC"}"""), listOf(stream3[1].text("name"), stream3[1].text("data")))
        assertEquals(listOf("queue", """{"count":1}"""), listOf(stream3[2].text("name"), stream3[2].text("data")))
    }

    @Test
    fun tellsThePageOfALossAndOfTheRetryItAsksFor() {
        connect(PlayerHttp(playerRoot(streams.host, streams.port), base = patient))
        val stream = streams.stream()
        tell("""{"type":"events","listen":true}""")
        repeat(2) { answer() }

        stream.send("shutdown")
        // The event itself, and what it means for the connection.
        val closing = List(2) { answer()!! }.single { it.text("type") == "connection" }
        assertFalse(closing.getValue("online").jsonPrimitive.boolean)
        assertTrue(closing.getValue("closed").jsonPrimitive.boolean)

        stream.close()
        tell("""{"type":"retry"}""")
        streams.stream()
        val back = generateSequence { answer() }.first { it.text("type") == "open" }
        assertNotNull(back)
    }

    @Test
    fun tellsNothingToAPageThatStoppedListening() {
        connect(PlayerHttp(playerRoot(streams.host, streams.port), base = patient))
        val stream = streams.stream()
        tell("""{"type":"events","listen":true}""")
        repeat(2) { answer() }

        tell("""{"type":"events","listen":false}""")
        stream.send("queue")

        assertNull(answer(1000))
    }

    @Test
    fun tellsThePageTheSettingsAndKeepsWhatItChanges() {
        playerData.settings.value = mapOf("files.sort" to """{"by":"name"}""")
        tell("""{"type":"hello"}""")
        val told = List(AfterGreeting.size + 1) { answer()!! }.single { it.text("type") == "settings" }
        val values = told.getValue("values").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(mapOf("files.sort" to """{"by":"name"}"""), values)

        tell("""{"type":"setting","key":"language","value":"ru"}""")
        tell("""{"type":"setting","key":"files.sort","value":null}""")
        assertNotNull(runBlocking {
            withTimeout(Patience) { playerData.settings.first { it == mapOf("language" to "ru") } }
        })

        // Beyond the limits, or not a setting: left unkept, and nothing is answered.
        tell("""{"type":"setting","key":"timer.form","value":"${"x".repeat(MaxSettingValue + 1)}"}""")
        assertTrue(faults.poll(Patience, TimeUnit.MILLISECONDS)!!.startsWith("a setting the app does not keep"))
        tell("""{"type":"setting","key":"timer.form"}""")
        assertEquals("a setting without a value", faults.poll(Patience, TimeUnit.MILLISECONDS))
        assertEquals(mapOf("language" to "ru"), playerData.settings.value)
        assertNull(answer(500))
    }

    @Test
    fun tellsThePageTheFavoritesAndKeepsItsChangesWithoutTellingThemBack() {
        runBlocking { playerData.changeFavorites(FavoritesChange.Add(listOf(record("A")))).await() }
        tell("""{"type":"hello"}""")
        val greeted = List(AfterGreeting.size + 1) { answer()!! }
        val told = greeted.single { it.text("type") == "favorites" }
        assertEquals(1, told.getValue("revision").jsonPrimitive.long)
        assertEquals(listOf(record("A")), told.getValue("records").jsonArray.map { it.jsonObject })
        assertNull(told["error"])

        // Each on the copy the one before it left, and both sent before the first is made.
        val kept = runBlocking {
            playerData.changing.withLock {
                tell("""{"type":"favorites","revision":1,"change":"add","records":[{"fileUri":"B","displayText":"Two"}]}""")
                tell("""{"type":"favorites","revision":2,"change":"order","from":[1,0]}""")
            }
            withTimeout(Patience) { playerData.favorites.first { it.revision == 3L } }
        }
        assertEquals(listOf("B", "A"), kept.records.map { it.fileUri })
        assertEquals("Two", kept.records.first().text("displayText"))
        assertNull(answer(500))
    }

    @Test
    fun tellsThePageOfTheChangesOfTheApp() {
        greet()

        runBlocking { playerData.changeFavorites(FavoritesChange.Add(listOf(record("C")))).await() }
        val told = answer()!!
        assertEquals("favorites", told.text("type"))
        assertEquals(1, told.getValue("revision").jsonPrimitive.long)
        assertEquals(listOf(record("C")), told.getValue("records").jsonArray.map { it.jsonObject })
    }

    @Test
    fun refusesAChangeMadeOnAListThatIsNotTheAppsAndWhatIsBuiltOnIt() {
        greet()
        runBlocking { playerData.changeFavorites(FavoritesChange.Add(listOf(record("C")))).await() }
        answer()

        // The page took the record out before it heard of the app's change, and cleared the rest after.
        tell("""{"type":"favorites","revision":0,"change":"remove","fileUris":["C"]}""")
        tell("""{"type":"favorites","revision":1,"change":"clear"}""")
        val revision = 5L
        val refused = refusal("changed", revision)
        assertEquals(listOf("C"), refused.getValue("records").jsonArray.map { it.jsonObject.fileUri })
        assertEquals(revision, playerData.favorites.value.revision)

        // On the list it was told it changes them again.
        tell("""{"type":"favorites","revision":$revision,"change":"remove","fileUris":["C"]}""")
        val kept = runBlocking { withTimeout(Patience) { playerData.favorites.first { it.revision == revision + 1 } } }
        assertEquals(emptyList<JsonObject>(), kept.records)
    }

    @Test
    fun refusesAChangeItDoesNotKnow() {
        greet()

        tell("""{"type":"favorites","revision":0,"change":"dance"}""")
        refusal("refused", 2)

        tell("""{"type":"favorites","change":"clear"}""")
        assertEquals("a change of the favorites without a revision", faults.poll(Patience, TimeUnit.MILLISECONDS))
    }

    @Test
    fun refusesWhatThePageMadeOnTopOfARefusedChange() {
        greet()

        // The page counts one for the change the app refuses, and makes the next on its copy.
        tell("""{"type":"favorites","revision":0,"change":"dance"}""")
        tell("""{"type":"favorites","revision":1,"change":"add","records":[{"fileUri":"A"}]}""")
        refusal("changed", 4)
        assertEquals(FavoritesList(4), playerData.favorites.value)

        // On the list it was told it adds the record.
        tell("""{"type":"favorites","revision":4,"change":"add","records":[{"fileUri":"A"}]}""")
        val kept = runBlocking { withTimeout(Patience) { playerData.favorites.first { it.revision == 5L } } }
        assertEquals(listOf("A"), kept.records.map { it.fileUri })
        assertNull(answer(500))
    }

    @Test
    fun keepsWhatThePageChangedAfterTheSessionIsClosed() {
        greet()
        runBlocking {
            playerData.changing.withLock {
                tell("""{"type":"favorites","revision":0,"change":"add","records":[{"fileUri":"A"}]}""")
                session.close()
            }
            assertEquals(listOf("A"), withTimeout(Patience) { playerData.favorites.first { it.revision == 1L } }.files())
        }
    }

    @Test
    fun tellsANewPageOfWhatThePageBeforeItChanged() {
        greet()
        runBlocking {
            playerData.changing.withLock {
                tell("""{"type":"favorites","revision":0,"change":"add","records":[{"fileUri":"A"}]}""")
                tell("""{"type":"favorites","revision":5,"change":"clear"}""")
                greet()
            }
        }

        // The change it made, and the one refused: the new page made neither, and is told no refusal.
        val told = generateSequence { answer() }.first { it.getValue("revision").jsonPrimitive.long == 3L }
        assertNull(told["error"])
        assertEquals(listOf("A"), told.getValue("records").jsonArray.map { it.jsonObject.fileUri })
        assertNull(answer(500))
    }

    @Test
    fun refusesAChangeBeyondThoseThatMayWait() {
        greet()
        runBlocking {
            playerData.changing.withLock {
                repeat(MaxChangesWaiting) {
                    tell("""{"type":"favorites","revision":$it,"change":"add","records":[{"fileUri":"$it"}]}""")
                }
                tell("""{"type":"favorites","revision":$MaxChangesWaiting,"change":"clear"}""")
                // At once, with the list as it is.
                refusal("refused", 0)
            }
        }

        // Those that waited are made, and the page, whose copy is the list it was told, is told of them.
        val revision = MaxChangesWaiting.toLong()
        val told = generateSequence { answer() }.first { it.getValue("revision").jsonPrimitive.long == revision }
        assertEquals(MaxChangesWaiting, told.getValue("records").jsonArray.size)
        assertNull(told["error"])

        // The app cannot tell what the page made on top of the change it left unmade: it takes none, even one that
        // meets the revision, until another page greets.
        tell("""{"type":"favorites","revision":$revision,"change":"clear"}""")
        refusal("refused", revision)
        greet()
        tell("""{"type":"favorites","revision":$revision,"change":"clear"}""")
        assertEquals(FavoritesList(revision + 1), runBlocking {
            withTimeout(Patience) { playerData.favorites.first { it.revision > revision } }
        })
    }

    private fun record(fileUri: String) = buildJsonObject { put("fileUri", fileUri) }

    private fun FavoritesList.files() = records.map { it.fileUri }

    /** Waits for the page to be told that a change was refused for [error], with the favorites at [revision]. */
    private fun refusal(error: String, revision: Long): JsonObject = generateSequence { answer() }
        .first { it["error"] == JsonPrimitive(error) && it.getValue("revision").jsonPrimitive.long == revision }

    private companion object {
        const val Patience = 10_000L
        const val Long = 60_000L

        /** What the app tells a page after its answer to the greeting. */
        val AfterGreeting = setOf("settings", "favorites", "uploads", "shared")
    }
}

/**
 * What the app keeps of the player for the page, as the app's files keep it: a change is made after those asked for
 * before it, on a scope of its own. While [changing] is held, none is made.
 */
private class MemoryPlayerData : PlayerData {
    private val scope = CoroutineScope(Dispatchers.Default)
    override val settings = MutableStateFlow(emptyMap<String, String>())
    override val favorites = MutableStateFlow(FavoritesList())
    val changing = Mutex()

    override fun setSetting(key: String, value: String?): Deferred<Boolean> = changing {
        settings.value.withSetting(key, value)?.also { settings.value = it } != null
    }

    override fun changeFavorites(change: FavoritesChange, revision: Long?): Deferred<FavoritesOutcome> = changing {
        favorites.value.changed(change, revision).also { favorites.value = it.list }
    }

    // The mutex takes those that wait for it in their order.
    private fun <T> changing(change: () -> T): Deferred<T> =
        scope.async(start = CoroutineStart.UNDISPATCHED) { changing.withLock { change() } }
}
