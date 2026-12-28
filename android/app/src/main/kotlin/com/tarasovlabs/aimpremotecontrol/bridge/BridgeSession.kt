package com.tarasovlabs.aimpremotecontrol.bridge

import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.StreamSignal
import com.tarasovlabs.aimpremotecontrol.network.read
import com.tarasovlabs.aimpremotecontrol.player.ConnectionStatus
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesList
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesRefusal
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerData
import com.tarasovlabs.aimpremotecontrol.playerdata.favoritesChange
import com.tarasovlabs.aimpremotecontrol.players.PlayerIcon
import com.tarasovlabs.aimpremotecontrol.transfers.UploadState
import com.tarasovlabs.aimpremotecontrol.transfers.UploadView
import com.tarasovlabs.aimpremotecontrol.transfers.attachmentName
import com.tarasovlabs.aimpremotecontrol.transfers.strongTag
import java.io.IOException
import java.net.HttpURLConnection
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Response

/**
 * What the page is told of the player as it greets: the [icon] the player has in the user's list, and its host in
 * both its forms where they are known, the IP address [ip] and the name [dns] in the local network's name servers.
 */
data class GreetedPlayer(val icon: PlayerIcon, val ip: String? = null, val dns: String? = null)

/**
 * The app's answer to the client's greeting: what the client may ask the app for, and what the user's list of
 * players shows the player by, for the client to show it by.
 */
private fun greeting(player: GreetedPlayer) = buildJsonObject {
    put("type", "hello")
    putJsonArray("features") {
        add("disconnect")
        add("api")
        add("download")
        add("upload")
        add("uploadFolder")
        add("share")
        add("settings")
        add("favorites")
        add("leave")
        add("requestAccess")
    }
    putJsonObject("player") {
        put("icon", player.icon.bridgeName)
        player.ip?.let { put("ip", it) }
        player.dns?.let { put("dns", it) }
    }
}.toString()

/** The icons by the names the client knows them by: an icon renamed here keeps its name there. */
private val PlayerIcon.bridgeName: String
    get() = when (this) {
        PlayerIcon.Desktop -> "desktop"
        PlayerIcon.Laptop -> "laptop"
        PlayerIcon.LivingRoom -> "livingRoom"
        PlayerIcon.Study -> "study"
        PlayerIcon.Bedroom -> "bedroom"
        PlayerIcon.Kitchen -> "kitchen"
        PlayerIcon.Garage -> "garage"
        PlayerIcon.Home -> "home"
        PlayerIcon.Speaker -> "speaker"
        PlayerIcon.Tv -> "tv"
        PlayerIcon.Headphones -> "headphones"
        PlayerIcon.Music -> "music"
    }

/**
 * The longest message the app reads, in characters. The page is not to be trusted with more: reading a
 * text takes memory several times its length.
 */
internal const val MaxMessageLength = 1024 * 1024

/** The longest answer of the player the app passes on, in bytes: it is kept whole, and so is its copy. */
internal const val MaxAnswerLength = 16L * 1024 * 1024

/** How many requests of the page may wait for their answers, and how many of them are with the player. */
internal const val MaxRequests = 64
private const val MaxRequestsAtOnce = 16

/** How many downloads of the page may wait for the app's word of them. */
internal const val MaxDownloadsAsked = 16

/** How many changes of the settings and the favorites may wait to be made, each kept as it was sent until it is. */
internal const val MaxChangesWaiting = 64

/** The longest address of a download or an upload, which is kept with it: the player takes no longer one. */
internal const val MaxTransferPath = 8192

// The longest type of a file, which is kept with its download: RFC 6838 lets neither half of one be longer.
private const val MaxTypeLength = 127 + 1 + 127

/** The longest name of a playlist the page gives an upload, which is kept with it; the player's are far shorter. */
internal const val MaxPlaylistId = 256

/**
 * How many extensions of files the page may name for the picker, and what each may be: the player's own, such as
 * Musepack's `mp+` and `iso.wv` of a disc image. The app only looks their types up.
 */
internal const val MaxFormats = 256
private val Extension = Regex("""[^\p{Cntrl}/\\]{1,16}""")

// A request of the page waits for its answer as long as a browser would, and a player may take its time.
private const val AnswerTimeout = 60_000L

// Every version of the API, so that a client of a newer player needs no newer app.
private const val ApiRoot = "/api/"
private const val OwnAccessRoot = "/api/v1/access/"
private val Methods = setOf("GET", "POST", "PUT", "PATCH", "DELETE")

/**
 * A message of the client: a JSON object with a `type`. Null when the text is none, or is longer than one
 * may be.
 */
internal fun readMessage(text: String?): JsonObject? {
    if (text == null || text.length > MaxMessageLength) return null
    val message = try {
        Json.parseToJsonElement(text)
    } catch (_: SerializationException) {
        return null
    }
    return (message as? JsonObject)?.takeIf { it.string("type") != null }
}

private fun JsonObject.string(name: String): String? = (get(name) as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun JsonObject.primitive(name: String): JsonPrimitive? = (get(name) as? JsonPrimitive)?.takeIf { !it.isString }

/** A request of the page for the player's API; [file] asks for the bytes of the answer and not its text. */
private data class ApiRequest(val method: String, val path: String, val body: String?, val file: Boolean)

/** Null when the message is no request the app would make: the page says what, never where to. */
private fun apiRequest(message: JsonObject): ApiRequest? {
    val method = message.string("method")?.takeIf { it in Methods } ?: return null
    val path = message.string("path") ?: return null
    val body = message["body"]?.let { message.string("body") ?: return null }
    val file = message["file"]?.let { message.primitive("file")?.booleanOrNull ?: return null } ?: false
    return ApiRequest(method, path, body, file)
}

/** A file the player sends to be saved: where the page asked for it, and what the player's answer tells of it. */
data class Saving(val path: String, val name: String, val contentType: String?, val length: Long, val tag: String?)

/** What became of a file the page asked the app to save. */
enum class Saved {
    Started,

    /** The user did not let the app write to the device's storage. */
    Denied,

    /** The app could not begin to save it. */
    Failed
}

/** What the user sends: files picked in the system's picker, a folder with all that is in it, or what was shared. */
enum class UploadFrom { Files, Folder, Shared }

/**
 * Files the page asks the app to send: where to ([path], of the API), what the page calls the playlist they go to
 * ([playlistId], null for a new one), the extensions of the files the player takes, and which files.
 */
data class UploadAsk(
    val path: String,
    val playlistId: String?,
    val formats: List<String>,
    val from: UploadFrom = UploadFrom.Files
)

/** Null when the message is no upload the app would begin. */
private fun uploadAsk(message: JsonObject): UploadAsk? {
    val path = message.string("path")?.takeIf { it.length <= MaxTransferPath } ?: return null
    val playlistId = when (message["playlistId"]) {
        null, JsonNull -> null
        else -> message.string("playlistId")?.takeIf { it.length <= MaxPlaylistId } ?: return null
    }
    val formats = when (val named = message["formats"]) {
        null -> emptyList()
        is JsonArray -> named.takeIf { it.size <= MaxFormats }?.map {
            (it as? JsonPrimitive)?.takeIf { format -> format.isString && Extension.matches(format.content) }?.content
                ?: return null
        } ?: return null

        else -> return null
    }
    val from = when (message["source"]) {
        null -> UploadFrom.Files
        else -> UploadFrom.entries.firstOrNull { it.name.lowercase() == message.string("source") } ?: return null
    }
    return UploadAsk(path, playlistId, formats, from)
}

/** The files another app shared, as the page is told of them: how many, and the name of the first. */
data class SharedView(val files: Int, val name: String)

/** What became of the files the page asked the app to send. */
sealed interface Uploaded {
    /** The app sends the [files] the user picked; none where the user picked none. */
    data class Started(val files: Int) : Uploaded

    /** The user picked more [files] than the app sends at once: [limit]. */
    data class TooMany(val files: Int, val limit: Int) : Uploaded

    /** The folder the user picked has no file to send. */
    data object Empty : Uploaded

    /** The app could not begin to send them. */
    data object Failed : Uploaded
}

/**
 * Whether the address is of the API the page may ask for. The stream of events is the app's to open, and what a
 * device does about its own access is the app's to do: a ticket stands in for the token, and a request for access
 * is answered with one. The path is read as the player reads it, with what is escaped in it.
 */
private fun isApi(url: HttpUrl): Boolean {
    val path = url.pathSegments.joinToString("/", prefix = "/")
    return path.startsWith(ApiRoot) && path != PlayerConnection.EventsPath && !path.startsWith(OwnAccessRoot)
}

/**
 * The app's end of the bridge for one web view, whatever page it shows; `docs/android-bridge.md` is the
 * contract. The page reaches the player's API through it: the app makes the page's requests as the device the
 * player let in, by a token the page never sees, and tells it of the events of the one stream the app keeps.
 *
 * The page comes over plain HTTP, so whatever it sends is taken for what anybody in the network may have
 * written: it is read with care, and asks only for what the contract says a page may ask.
 *
 * @param scope where the page's requests run, [onLeave] too; [onGreeting] and [onDisconnect] are called where [receive] is.
 * @param connection the connection to the player the web view shows; the requests wait for it to be there.
 * @param player what a page that greets is to be told of the player.
 * @param onGreeting the page that is loaded knows of the app.
 * @param onDisconnect the user leaves the player for the list of players.
 * @param onLeave has the player end the device's session, at the user's word on the page, and leaves the player for
 *   good; throws an [IOException] where the player did not end it, an [HttpStatusException] where it refused.
 * @param onRequestAccess asks the player to let the device in, at the user's word on the page: a player that answers
 *   anyone gives a session more than everyone has. Called where [receive] is.
 * @param onSave saves a file of the player the page asked for, called where [receive] is.
 * @param uploads the uploads to the player, which the page is told of.
 * @param onUpload has the user pick files and sends them, or sends those shared, called where [receive] is.
 * @param onCancelUpload cancels an upload of [uploads], or puts a failed one away.
 * @param shared the files another app shared, which the page is told of, to ask the user where they go.
 * @param onDropShared the user sends none of the files [shared].
 * @param shown what the page is to show, which it is told of once.
 * @param onShown the page has been told of [shown].
 * @param playerData the settings and the favorites the app keeps of the player for the page, which keeps none itself.
 * @param log takes what is wrong with a message.
 */
class BridgeSession(
    private val scope: CoroutineScope,
    private val connection: StateFlow<PlayerConnection?>,
    private val player: () -> GreetedPlayer,
    private val onGreeting: () -> Unit,
    private val onDisconnect: () -> Unit,
    private val onLeave: suspend () -> Unit,
    private val onRequestAccess: () -> Unit,
    private val onSave: suspend (Saving) -> Saved,
    private val uploads: Flow<List<UploadView>>,
    private val onUpload: suspend (UploadAsk) -> Uploaded,
    private val onCancelUpload: (Int) -> Unit,
    private val shared: Flow<SharedView?>,
    private val onDropShared: () -> Unit,
    private val shown: Flow<Shown?>,
    private val onShown: () -> Unit,
    private val playerData: PlayerData,
    private val log: (String) -> Unit
) {
    private val session = SupervisorJob(scope.coroutineContext.job)

    // What the page that is loaded has asked for; a page that greets is another one, and nobody waits
    // for the answers to the one before it.
    @Volatile
    private var page = SupervisorJob(session)
    private val requests = ConcurrentHashMap<Long, Job>()
    private val atOnce = Semaphore(MaxRequestsAtOnce)
    private val downloadsAsked = AtomicInteger()

    // The user picks the files of one upload at a time.
    private val picking = AtomicReference<Any?>()

    // The player is asked to end the session once at a time, however often the page asks.
    private val leaving = AtomicReference<Any?>()

    @Volatile
    private var listening: Job? = null

    @Volatile
    private var patient: Pair<PlayerHttp, OkHttpClient>? = null

    private val changesWaiting = AtomicInteger()

    // The revision of the favorites the page has, counting the changes it has sent: it makes each on its own copy at
    // once, a revision on. Only a list beyond that is news to it.
    @Volatile
    private var pageRevision: Long? = null

    // Why a change of the page was not made, until the page is told.
    private val refusalToTell = MutableStateFlow<FavoritesRefusal?>(null)

    // The page that sent more changes than may wait. One left unmade moves no revision on, so the app cannot refuse
    // by the revision what the page made on top of it, and takes no change of the favorites of the page any more.
    @Volatile
    private var flooding: Job? = null

    /** Takes a message of the page; [reply] sends to the page it came from. */
    fun receive(text: String?, reply: (String) -> Unit) {
        val message = readMessage(text) ?: return log("not a message, ${text?.length} long: ${text?.take(LoggedLength)}")
        when (val type = message.string("type")) {
            "hello" -> {
                page.cancel()
                page = SupervisorJob(session)
                reply(greeting(player()))
                onGreeting()
                pageRevision = null
                refusalToTell.value = null
                scope.launch(page) {
                    reply(settingsMessage(playerData.settings.first()))
                    tellFavorites(reply)
                }
                // The uploads that are there, and then whatever changes.
                scope.launch(page) { uploads.collect { reply(uploadsMessage(it)) } }
                scope.launch(page) { shared.collect { reply(sharedMessage(it)) } }
                scope.launch(page) {
                    shown.filterNotNull().collect {
                        reply(showMessage(it))
                        onShown()
                    }
                }
            }

            "request" -> request(message, reply)
            "abort" -> message.primitive("id")?.longOrNull?.let { requests.remove(it)?.cancel() }
            "events" -> listen(message.primitive("listen")?.booleanOrNull == true, reply)
            "retry" -> connection.value?.retry()
            "disconnect" -> onDisconnect()
            "leave" -> leave(message, reply)
            "requestAccess" -> onRequestAccess()
            "download" -> download(message, reply)
            "upload" -> upload(message, reply)
            "cancel" -> message.primitive("id")?.intOrNull?.let(onCancelUpload)
            "dropShared" -> onDropShared()
            "setting" -> setting(message)
            "favorites" -> changeFavorites(message)

            // A client newer than the app asks for nothing the greeting did not name, so this is a fault.
            else -> log("not a message the app knows: ${type?.take(LoggedLength)}")
        }
    }

    /** Ends what the web view's pages have asked for. */
    fun close() = session.cancel()

    /**
     * The one place the page is told the favorites: as it greets, when the app has changed them, and when a change of
     * its own was refused, with the list as it is by then.
     */
    private suspend fun tellFavorites(reply: (String) -> Unit) {
        playerData.favorites.combine(refusalToTell) { list, refusal -> list to refusal }.collect { (list, refusal) ->
            val known = pageRevision
            if (refusal == null && known != null && list.revision <= known) return@collect
            pageRevision = list.revision
            // Another one since is told next.
            refusalToTell.compareAndSet(refusal, null)
            reply(favoritesMessage(list, refusal))
        }
    }

    /**
     * Asks for a change of what is kept of the player, which is then made whether or not the page, or the session,
     * is still there. Null where too many wait already: this one is not asked for.
     */
    private fun <T> queued(change: () -> Deferred<T>): Deferred<T>? {
        if (changesWaiting.incrementAndGet() > MaxChangesWaiting) {
            changesWaiting.decrementAndGet()
            return null
        }
        return change().also { it.invokeOnCompletion { changesWaiting.decrementAndGet() } }
    }

    private fun setting(message: JsonObject) {
        val key = message.string("key") ?: return log("a setting without a key")
        val value = when (message["value"]) {
            JsonNull -> null
            else -> message.string("value") ?: return log("a setting without a value")
        }
        val kept = queued { playerData.setSetting(key, value) }
            ?: return log("a setting beyond the changes that may wait: ${key.take(LoggedLength)}")
        scope.launch(session) {
            if (!kept.await()) log("a setting the app does not keep: ${key.take(LoggedLength)}")
        }
    }

    private fun changeFavorites(message: JsonObject) {
        val revision = message.primitive("revision")?.longOrNull
            ?: return log("a change of the favorites without a revision")
        val asked = page
        if (flooding !== asked) {
            // The page has made it on its own copy.
            pageRevision = revision + 1
            val outcome = queued { playerData.changeFavorites(favoritesChange(message), revision) }
            if (outcome != null) {
                // Only the page that made it is told: one that came since has the list as it is.
                scope.launch(asked) { outcome.await().refusal?.let { refusalToTell.value = it } }
                return
            }
            flooding = asked
        }
        refusalToTell.value = FavoritesRefusal.Refused
    }

    private fun request(message: JsonObject, reply: (String) -> Unit) {
        val id = message.primitive("id")?.longOrNull ?: return log("a request without an id")
        val request = apiRequest(message) ?: return reply(failure(id, "refused"))
        if (requests.size >= MaxRequests) return reply(failure(id, "busy"))
        val job = scope.launch(page, CoroutineStart.LAZY) { reply(answer(id, request)) }
        // No answer: it would be taken for that of the request the id stands for.
        if (requests.putIfAbsent(id, job) != null) return log("a request under an id that waits for its answer")
        job.invokeOnCompletion { requests.remove(id, job) }
        job.start()
    }

    /** The message that answers the request: the player's answer, or why there is none. */
    private suspend fun answer(id: Long, request: ApiRequest): String {
        val connection = connection.filterNotNull().first()
        val http = connection.http
        val asked = try {
            http.request(request.method, request.path, request.body)
        } catch (_: IllegalArgumentException) {
            return failure(id, "refused")
        }
        if (!isApi(asked.url)) return failure(id, "refused")
        return try {
            atOnce.withPermit {
                client(http).newCall(asked).read { response ->
                    if (response.code == HttpURLConnection.HTTP_UNAUTHORIZED) connection.accessRefused()
                    answer(id, response, file = request.file)
                }
            }
        } catch (_: IOException) {
            connection.failed()
            failure(id, "network")
        } catch (_: SecurityException) {
            // The local network is behind a permission the user has taken back.
            connection.failed()
            failure(id, "network")
        }
    }

    /**
     * The device leaves the player for good. The page is told what came of it, which it sees where the player did not
     * end the session: where it did, the app leaves the player, and the page goes with it.
     */
    private fun leave(message: JsonObject, reply: (String) -> Unit) {
        val id = message.primitive("id")?.longOrNull ?: return log("a leave without an id")
        inTurn(leaving, reply, busy = failure(id, "busy", LeaveType)) { left(id) }
    }

    private suspend fun left(id: Long): String = try {
        onLeave()
        buildJsonObject {
            put("type", LeaveType)
            put("id", id)
        }.toString()
    } catch (e: HttpStatusException) {
        buildJsonObject {
            put("type", LeaveType)
            put("id", id)
            put("status", e.code)
        }.toString()
    } catch (_: IOException) {
        failure(id, "network", LeaveType)
    } catch (_: SecurityException) {
        // The local network is behind a permission the user has taken back.
        failure(id, "network", LeaveType)
    }

    /**
     * Answers the page with what [answer] tells, where nothing else has the [turn], and with [busy] where something
     * has. The turn is given back before the page is answered: it may ask again as soon as it is.
     */
    private fun inTurn(
        turn: AtomicReference<Any?>,
        reply: (String) -> Unit,
        busy: String,
        answer: suspend () -> String
    ) {
        val own = Any()
        if (!turn.compareAndSet(null, own)) return reply(busy)
        scope.launch(page) {
            val answered = answer()
            turn.compareAndSet(own, null)
            reply(answered)
        }.invokeOnCompletion {
            // The page went before it was answered. Otherwise the turn may be another's by now.
            turn.compareAndSet(own, null)
        }
    }

    private fun download(message: JsonObject, reply: (String) -> Unit) {
        val id = message.primitive("id")?.longOrNull ?: return log("a download without an id")
        val path = message.string("path")?.takeIf { it.length <= MaxTransferPath }
            ?: return reply(failure(id, "refused", DownloadType))
        if (downloadsAsked.incrementAndGet() > MaxDownloadsAsked) {
            downloadsAsked.decrementAndGet()
            return reply(failure(id, "failed", DownloadType))
        }
        scope.launch(page) { reply(saved(id, path)) }.invokeOnCompletion { downloadsAsked.decrementAndGet() }
    }

    /**
     * The message that answers the page's download: the player's answer where it refused, or what became of the
     * file. The player is asked as the browser would, and its answer is left once it is seen to begin well; the
     * job of the download asks again.
     */
    private suspend fun saved(id: Long, path: String): String {
        val connection = connection.filterNotNull().first()
        val http = connection.http
        val asked = try {
            http.request("GET", path)
        } catch (_: IllegalArgumentException) {
            return failure(id, "refused", DownloadType)
        }
        if (!isApi(asked.url)) return failure(id, "refused", DownloadType)
        // The player's refusal, or the app's, where there is no file to save.
        var refusal = failure(id, "refused", DownloadType)
        val saving = try {
            atOnce.withPermit {
                client(http).newCall(asked).read { response ->
                    if (response.code == HttpURLConnection.HTTP_UNAUTHORIZED) connection.accessRefused()
                    if (!response.isSuccessful) refusal = answer(id, response, DownloadType)
                    // Only what the player offers as a file to save.
                    val name = attachmentName(response.header("Content-Disposition"))
                    if (!response.isSuccessful || name == null) return@read null
                    // The type alone, without its parameters.
                    val type = response.body.contentType()?.let { "${it.type}/${it.subtype}" }
                    Saving(
                        path,
                        name,
                        type?.takeIf { it.length <= MaxTypeLength },
                        response.body.contentLength(),
                        strongTag(response.header("ETag"))
                    )
                }
            }
        } catch (_: IOException) {
            connection.failed()
            return failure(id, "network", DownloadType)
        } catch (_: SecurityException) {
            connection.failed()
            return failure(id, "network", DownloadType)
        } ?: return refusal
        return when (onSave(saving)) {
            Saved.Started -> buildJsonObject {
                put("type", DownloadType)
                put("id", id)
                put("status", HttpURLConnection.HTTP_OK)
            }.toString()

            Saved.Denied -> failure(id, "denied", DownloadType)
            Saved.Failed -> failure(id, "failed", DownloadType)
        }
    }

    private fun upload(message: JsonObject, reply: (String) -> Unit) {
        val id = message.primitive("id")?.longOrNull ?: return log("an upload without an id")
        val ask = uploadAsk(message) ?: return reply(failure(id, "refused", UploadType))
        inTurn(picking, reply, busy = failure(id, "busy", UploadType)) { uploaded(id, ask) }
    }

    /** The message that answers the page's upload: how many files the app sends, or why it sends none. */
    private suspend fun uploaded(id: Long, ask: UploadAsk): String {
        val http = connection.filterNotNull().first().http
        val url = try {
            http.url(ask.path)
        } catch (_: IllegalArgumentException) {
            return failure(id, "refused", UploadType)
        }
        if (!isApi(url)) return failure(id, "refused", UploadType)
        return when (val uploaded = onUpload(ask)) {
            is Uploaded.Started -> buildJsonObject {
                put("type", UploadType)
                put("id", id)
                put("files", uploaded.files)
            }.toString()

            is Uploaded.TooMany -> buildJsonObject {
                put("type", UploadType)
                put("id", id)
                put("error", "too many")
                put("files", uploaded.files)
                put("limit", uploaded.limit)
            }.toString()

            Uploaded.Empty -> failure(id, "empty", UploadType)
            Uploaded.Failed -> failure(id, "failed", UploadType)
        }
    }

    private fun client(http: PlayerHttp): OkHttpClient {
        patient?.let { (of, client) -> if (of === http) return client }
        val client = http.client.newBuilder().readTimeout(AnswerTimeout, TimeUnit.MILLISECONDS).build()
        patient = http to client
        return client
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun listen(wanted: Boolean, reply: (String) -> Unit) {
        listening?.cancel()
        listening = if (!wanted) {
            null
        } else {
            scope.launch(page) {
                launch { connection.flatMapLatest { it?.status ?: emptyFlow() }.collect { reply(statusMessage(it)) } }
                connection.flatMapLatest { it?.signals ?: emptyFlow() }.collect { reply(signalMessage(it)) }
            }
        }
    }

    private companion object {
        const val LoggedLength = 100
    }
}

private const val ResponseType = "response"
private const val DownloadType = "download"
private const val UploadType = "upload"
private const val LeaveType = "leave"

private fun settingsMessage(settings: Map<String, String>): String = buildJsonObject {
    put("type", "settings")
    putJsonObject("values") { for ((key, value) in settings) put(key, value) }
}.toString()

private fun favoritesMessage(list: FavoritesList, refusal: FavoritesRefusal? = null): String = buildJsonObject {
    put("type", "favorites")
    put("revision", list.revision)
    put("records", JsonArray(list.records))
    refusal?.let { put("error", it.word) }
}.toString()

private fun showMessage(shown: Shown): String = buildJsonObject {
    when (shown) {
        is Shown.Playlist -> {
            put("type", "showPlaylist")
            put("playlistId", shown.id)
        }

        is Shown.Connections -> {
            put("type", "showConnections")
            put("requestId", shown.requestId)
        }
    }
}.toString()

/** The files another app shared, or that there are none. */
private fun sharedMessage(shared: SharedView?): String = buildJsonObject {
    put("type", "shared")
    put("files", shared?.files ?: 0)
    if (shared != null) put("name", shared.name)
}.toString()

/** The uploads to the player as the page shows them: the fields of its queue of uploads (`Uploads.tsx`). */
private fun uploadsMessage(uploads: List<UploadView>): String = buildJsonObject {
    put("type", "uploads")
    putJsonArray("uploads") {
        for (upload in uploads) {
            addJsonObject {
                put("id", upload.id)
                put("playlistId", upload.playlistId)
                put("name", upload.name)
                if (upload.folder) put("folder", true)
                put("total", upload.total)
                put("state", upload.state.name.lowercase())
                put("current", upload.current)
                put("fileName", upload.fileName)
                put("fraction", upload.fraction)
                if (upload.state != UploadState.Failed) return@addJsonObject
                putJsonObject("error") {
                    val refusal = upload.refusal
                    if (refusal != null) {
                        put("status", refusal.status)
                        put("contentType", refusal.contentType)
                        put("body", refusal.body)
                    } else {
                        put("reason", upload.reason)
                    }
                }
            }
        }
    }
}.toString()

/**
 * Reads the player's answer whole, on the thread that waits for it, into a message of [type]; [file] gives the
 * body in base64.
 */
private fun answer(id: Long, response: Response, type: String = ResponseType, file: Boolean = false): String {
    val source = response.body.source()
    if (source.request(MaxAnswerLength + 1)) return failure(id, "too long", type)
    val bytes = source.readByteArray()
    return buildJsonObject {
        put("type", type)
        put("id", id)
        put("status", response.code)
        put("contentType", response.header("Content-Type"))
        // Where the request ended, after the player's redirects.
        put("url", response.request.url.run { encodedQuery?.let { "$encodedPath?$it" } ?: encodedPath })
        if (file) put("base64", Base64.getEncoder().encodeToString(bytes)) else put("body", bytes.decodeToString())
    }.toString()
}

private fun failure(id: Long, error: String, type: String = ResponseType): String = buildJsonObject {
    put("type", type)
    put("id", id)
    put("error", error)
}.toString()

private fun statusMessage(status: ConnectionStatus): String = buildJsonObject {
    put("type", "connection")
    put("online", status.online)
    put("checking", status.checking)
    put("closed", status.closed)
    put("retryAt", status.retryAt)
}.toString()

private val Opened = buildJsonObject { put("type", "open") }.toString()

private fun signalMessage(signal: StreamSignal): String = when (signal) {
    StreamSignal.Open -> Opened

    is StreamSignal.Event -> buildJsonObject {
        put("type", "event")
        put("name", signal.event.name)
        put("data", signal.event.data)
    }.toString()
}
