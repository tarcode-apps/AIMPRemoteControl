package com.tarasovlabs.aimpremotecontrol.transfers

import java.io.ByteArrayInputStream
import java.io.FileNotFoundException
import java.util.concurrent.TimeUnit
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class UploadBodyTest {
    private val server = MockWebServer()
    private val client = OkHttpClient()

    @After
    fun close() {
        server.close()
    }

    private fun source(name: String, bytes: ByteArray, length: Long = bytes.size.toLong()) =
        UploadSource(name, length) { ByteArrayInputStream(bytes) }

    private fun post(sources: List<UploadSource>, progress: (Long) -> Unit = {}) {
        server.start()
        val body = uploadBody(sources, progress)
        val request = Request.Builder().url(server.url("/api/v1/playlists/upload")).post(body).build()
        client.newCall(request).execute().close()
    }

    @Test
    fun sendsEachFileAsAPartOfItsOwn() {
        server.enqueue(MockResponse.Builder().code(200).build())
        val one = ByteArray(200_000) { it.toByte() }
        val sent = mutableListOf<Long>()

        post(listOf(source("Один.flac", one), source("Two.mp3", byteArrayOf(1, 2, 3))), sent::add)

        val request = server.takeRequest()
        // Its length told, which the player wants: it takes no body in chunks.
        assertNotNull(request.headers["Content-Length"])
        assertEquals(null, request.headers["Transfer-Encoding"])
        val text = request.body!!.string(Charsets.ISO_8859_1)
        // The name as it is, in UTF-8, as a browser sends it.
        val named = "filename=\"${String("Один.flac".toByteArray(), Charsets.ISO_8859_1)}\""
        assertTrue(text.contains("Content-Disposition: form-data; name=\"file\"; $named"))
        assertTrue(text.contains("Content-Disposition: form-data; name=\"file\"; filename=\"Two.mp3\""))
        assertTrue(text.contains(String(one, Charsets.ISO_8859_1)))
        assertEquals(200_003L, sent.last())
        assertEquals(sent.sorted(), sent)
    }

    @Test
    fun goesOnceToAPlayerThatAsksForItsLogin() {
        server.enqueue(MockResponse.Builder().code(401).build())
        server.enqueue(MockResponse.Builder().code(200).build())
        val sent = mutableListOf<Long>()
        val body = uploadBody(listOf(source("One.flac", ByteArray(10))), sent::add)
        val answering = client.newBuilder()
            .authenticator { _, response -> response.request.newBuilder().header("Authorization", "login").build() }
            .build()
        server.start()

        // The files are not sent again with the login: they may be in the playlist by then.
        val code = answering.newCall(Request.Builder().url(server.url("/")).post(body).build()).execute()
            .use { it.code }

        assertEquals(401, code)
        assertEquals(1, server.requestCount)
        assertEquals(listOf(10L), sent)
    }

    @Test
    fun failsWithAFileNotAsItWasToldOf() {
        val shorter = source("Short.flac", ByteArray(10), length = 20)
        val longer = source("Long.flac", ByteArray(30), length = 20)
        val gone = UploadSource("Gone.flac", 20) { throw FileNotFoundException("gone") }
        // A provider of documents refuses with exceptions of its own.
        val refused = UploadSource("Refused.flac", 20) { throw IllegalStateException("no such document") }
        // The player waits for the rest of a body that broke off; not long here.
        val impatient = client.newBuilder().readTimeout(1, TimeUnit.SECONDS).build()
        server.start()
        for (file in listOf(shorter, longer, gone, refused)) {
            server.enqueue(MockResponse.Builder().code(200).build())
            val request = Request.Builder().url(server.url("/")).post(uploadBody(listOf(file)) {}).build()
            try {
                impatient.newCall(request).execute().close()
                fail("${file.name} was sent")
            } catch (e: SourceFailed) {
                assertSame(file, e.source)
            }
        }
    }
}
