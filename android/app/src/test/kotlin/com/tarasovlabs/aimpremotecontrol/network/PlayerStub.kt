package com.tarasovlabs.aimpremotecontrol.network

import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.RecordedRequest
import okio.Buffer

/**
 * A player as far as letting in goes: with a [token] it answers the device that sends it and refuses the rest as
 * the plugin does; without one it lets everybody in, whatever token a request has: one the player does not know
 * is as none. It proves to anybody that it has the session of its token, and of no other. Every answer names
 * [version], as the plugin's does; none is a plugin that knows of no such header.
 */
class PlayerStub(private val token: String = "", private val version: String? = "3.0.0.0") : Dispatcher() {
    /**
     * The requests as they came, but those for a proof: the `Authorization` header of each, null where there was
     * none.
     */
    val seen = mutableListOf<String?>()

    /** The requests for a proof of a session, as [seen] has the others. */
    val proofs = mutableListOf<String?>()

    /** How many bytes `/api/v1/long` answers with. */
    @Volatile
    var long = 0

    /** Where `/away` sends its caller; the address of another server. */
    @Volatile
    var away: String? = null

    @Synchronized
    override fun dispatch(request: RecordedRequest): MockResponse {
        val answer = answer(request)
        return if (version == null) answer else answer.newBuilder().addHeader(PluginVersionHeader, version).build()
    }

    private fun answer(request: RecordedRequest): MockResponse {
        val authorization = request.headers["Authorization"]
        if (request.url.encodedPath == "/api/v1/access/proof") {
            proofs += authorization
            return proof(request)
        }
        seen += authorization
        return if (token.isEmpty() || authorization == "Bearer $token") page(request) else refusal()
    }

    private fun page(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
        "/moved" -> MockResponse.Builder().code(302).addHeader("Location", "/api/v1/settings?from=moved").build()
        "/away" -> MockResponse.Builder().code(302).addHeader("Location", away!!).build()
        // Busy, as far as its stream of events goes.
        "/api/v1/events" -> MockResponse.Builder().code(503).build()
        "/api/v1/none" -> MockResponse.Builder().code(404)
            .addHeader("Content-Type", "application/json")
            .body("""{"error":{"code":"notFound"}}""")
            .build()

        "/api/v1/slow" -> MockResponse.Builder().code(200).body("{}").headersDelay(Slow, TimeUnit.MILLISECONDS).build()
        "/api/v1/long" -> MockResponse.Builder().code(200).body(Buffer().write(ByteArray(long))).build()
        "/api/v1/playlists/1/items/2/cover" ->
            MockResponse.Builder().code(302).addHeader("Location", "/api/v1/covers/abc?size=64").build()

        // A file to save, as the player sends a track's.
        "/api/v1/playlists/1/items/file" -> MockResponse.Builder().code(200)
            .addHeader("Content-Type", "audio/flac; charset=binary")
            .addHeader("ETag", "\"1-2-3\"")
            .addHeader("Content-Disposition", "attachment; filename=\"_.flac\"; filename*=UTF-8''%D0%90.flac")
            .body(Buffer().write(ByteArray(FileLength)))
            .build()

        // An image, which the player names by its bytes and lets be kept.
        "/api/v1/covers/abc" -> MockResponse.Builder().code(200)
            .addHeader("Content-Type", "image/png")
            .addHeader("Cache-Control", "private, max-age=31536000, immutable")
            .body(Buffer().write(Image))
            .build()
        else -> MockResponse.Builder().code(200).body("{}").build()
    }

    // As the plugin makes it (`docs/web-api.md`, Access), and not with the code of the app.
    private fun proof(request: RecordedRequest): MockResponse {
        val asked = Json.parseToJsonElement(request.body!!.utf8()).jsonObject
        val kept = sha256(token)
        if (token.isEmpty() || asked.getValue("tokenId").jsonPrimitive.content != sha256(kept)) {
            return MockResponse.Builder().code(404)
                .addHeader("Content-Type", "application/json")
                .body("""{"error":{"code":"sessionNotFound"}}""")
                .build()
        }
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(kept.toByteArray(), "HmacSHA256"))
        val proof = mac.doFinal(asked.getValue("nonce").jsonPrimitive.content.toByteArray()).toHexString()
        return MockResponse.Builder().code(200)
            .addHeader("Content-Type", "application/json")
            .body("""{"proof":"$proof"}""")
            .build()
    }

    private fun sha256(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).toHexString()

    private fun refusal(): MockResponse =
        MockResponse.Builder().code(401)
            .addHeader("WWW-Authenticate", "Bearer")
            .addHeader("Content-Type", "application/json")
            .body("""{"error":{"code":"unauthorized"}}""")
            .build()

    companion object {
        /** How long `/api/v1/slow` takes to answer. */
        const val Slow = 3000L

        /** How long the file of `/api/v1/playlists/1/items/file` is. */
        const val FileLength = 1000

        /** What `/api/v1/covers/abc` gives: bytes that are no text. */
        val Image = byteArrayOf(-119, 80, 78, 71, 0, -1, 10)
    }
}
