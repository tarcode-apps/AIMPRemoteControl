package com.tarasovlabs.aimpremotecontrol.network

import java.io.File
import java.net.HttpURLConnection
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.Serializable
import okhttp3.Cache
import okhttp3.Call
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

private const val ConnectTimeout = 3000L
private const val ReadTimeout = 3000L
private const val CacheSize = 64L * 1024 * 1024
private val Json = "application/json".toMediaType()
private val BodyRequired = setOf("POST", "PUT", "PATCH")

/**
 * Where the answers a player lets be kept are kept: its covers, which it names by their bytes. Set once,
 * before the first request; without it nothing is kept.
 */
@Volatile
var httpCacheDirectory: File? = null

// One pool of connections and of threads for all the players.
private val BaseClient by lazy {
    OkHttpClient.Builder()
        .connectTimeout(ConnectTimeout, TimeUnit.MILLISECONDS)
        .readTimeout(ReadTimeout, TimeUnit.MILLISECONDS)
        .socketFactory(LocalSocketFactory)
        .dns(LocalDns)
        .apply { httpCacheDirectory?.let { cache(Cache(it, CacheSize)) } }
        .build()
}

/**
 * The root of a player's addresses, which is where its web client is: the plugin's own HTTP, or with [https] a
 * proxy before it that encrypts.
 *
 * @throws IllegalArgumentException when [host] cannot be a host.
 */
fun playerRoot(host: String, port: Int, https: Boolean = false): HttpUrl =
    HttpUrl.Builder().scheme(if (https) "https" else "http").host(host).port(port).build()

/** Whether [other] is at this address's scheme, host and port: the device's token is for those alone. */
fun HttpUrl.sameOrigin(other: HttpUrl): Boolean = scheme == other.scheme && host == other.host && port == other.port

/**
 * Whether [text] may be the token of a session: of the plain characters a header takes, and no longer than any
 * player gives. A request with another in its header cannot be made.
 */
fun isToken(text: String): Boolean = text.length in 1..MaxTokenLength && text.all { it in '!'..'~' }

private const val MaxTokenLength = 512

// Where a player proves that it has the session of a token.
private const val ProofPath = "/api/v1/access/proof"

// More than a proof takes; the rest of what another server answers is not read.
private const val MaxProofAnswer = 1024L

@Serializable
private data class ProofAnswer(val proof: String)

private val ProofFormat = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }

// Whether the player at an address of plain HTTP proved to have the session of a token ([SessionProof.tokenId]), and
// the networks it was asked in ([LocalNetworks.state]): the answer holds while they stay, and in others another
// player may have the address.
private val Proved = ConcurrentHashMap<Pair<HttpUrl, String>, Pair<Long, Boolean>>()

/**
 * The requests to the player at [root] ([playerRoot]), as the device the player gave [token] to
 * (`docs/web-api.md`, Access); without one they go as anybody's, which a player open to everyone answers. A
 * refusal, the player's 401, is left to the caller. Over HTTPS the certificate is checked as the system checks it
 * for any app, and one it does not trust fails the request.
 *
 * @param base the client whose settings, connections and threads the requests use.
 * @throws IllegalArgumentException when [token] is none ([isToken]).
 */
class PlayerHttp(private val root: HttpUrl, token: String = "", base: OkHttpClient = BaseClient) {
    private val proof by lazy { SessionProof(token) }

    // Asks whoever is at the address alone: an answer from where it sends to says nothing of it.
    private val asking by lazy { base.newBuilder().followRedirects(false).build() }

    /**
     * Sends the token with whatever goes on the wire to the player, and with nothing that goes elsewhere,
     * wherever a redirect leads: not to the same host over another scheme either. Over plain HTTP, where another
     * player may have the address, as in another network, the token goes only to a player that has proved that it
     * has the session of the token ([SessionProof]), and is asked to again after anything happened to the networks
     * of the device; to one that has not proved it the request goes as anybody's. Over HTTPS the certificate tells
     * the player.
     */
    val client: OkHttpClient = if (token.isEmpty()) {
        base
    } else {
        require(isToken(token)) { "not a token" }
        base.newBuilder().addNetworkInterceptor { chain ->
            val request = chain.request()
            val told = root.sameOrigin(request.url) && (root.isHttps || hasSession())
            chain.proceed(if (told) request.newBuilder().header("Authorization", "Bearer $token").build() else request)
        }.build()
    }

    /**
     * The address of [path], which begins at the root and has its query with it: `/api/v1/player`.
     *
     * @throws IllegalArgumentException when [path] is none, or leads away from the player.
     */
    fun url(path: String): HttpUrl {
        val url = requireNotNull(root.resolve(path)) { "not a path: $path" }
        require(root.sameOrigin(url)) { "not a path of the player: $path" }
        return url
    }

    /**
     * A request for [path]; [body] is JSON.
     *
     * @throws IllegalArgumentException as [url] does, or when [method] and [body] do not go together.
     */
    fun request(method: String, path: String, body: String? = null): Request {
        // OkHttp sends none of these without a body, and the API has commands that carry nothing.
        val content = body?.toRequestBody(Json) ?: if (method in BodyRequired) ByteArray(0).toRequestBody() else null
        return Request.Builder().url(url(path)).method(method, content).build()
    }

    // The networks are read before the player is asked: an answer that came as they changed holds no more.
    private fun hasSession(): Boolean {
        val key = root to proof.tokenId
        val networks = LocalNetworks.state
        fun known() = Proved[key]?.takeIf { (asked, _) -> asked == networks }?.second
        // One question for the requests of one moment.
        return known() ?: synchronized(asking) { known() ?: proved().also { Proved[key] = networks to it } }
    }

    // An answer that is no proof, as of a server that is no player, is none: only a failure to ask fails the request.
    private fun proved(): Boolean {
        val nonce = proof.nonce()
        val question = request("POST", ProofPath, """{"tokenId":"${proof.tokenId}","nonce":"$nonce"}""")
        return asking.newCall(question).execute().use { answer ->
            if (answer.code != HttpURLConnection.HTTP_OK) return false
            try {
                proof.holds(nonce, ProofFormat.decodeFromString<ProofAnswer>(answer.peekBody(MaxProofAnswer).string()).proof)
            } catch (_: IllegalArgumentException) {
                false
            }
        }
    }

    /** Asks for [path] and reads the answer as [Call.read] does. */
    suspend fun <T> get(path: String, read: (Response) -> T): T = client.newCall(request("GET", path)).read(read)
}

private val Blocking = Dispatchers.IO.asExecutor()

/**
 * Makes the call and reads the response with [read], on a thread that may wait for the body; the response
 * is closed after it. Ends the call when the caller is cancelled. Not through `enqueue`: an exception that
 * is no IOException is thrown there on OkHttp's own thread, where nobody catches it.
 */
internal suspend fun <T> Call.read(read: (Response) -> T): T = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    Blocking.execute {
        try {
            continuation.resume(execute().use(read)) { _, _, _ -> }
        } catch (e: Throwable) {
            continuation.resumeWithException(e)
        }
    }
}
