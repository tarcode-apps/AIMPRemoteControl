package com.tarasovlabs.aimpremotecontrol.transfers

import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ResumptionTest {
    private val version = FileVersion(1000, "\"a\"")

    private fun partial(range: String, tag: String? = "\"a\"", have: Long = 400, of: FileVersion = version) =
        resumption(206, range, 600, tag, have, of)

    @Test
    fun goesOnWithTheRestOfTheSameFile() {
        assertEquals(Resumption.From(400, version), partial("bytes 400-999/1000"))
        // A player that tells no length, or never told a tag, is taken at its word for the rest.
        assertEquals(Resumption.From(400, version), partial("bytes 400-999/*"))
        assertEquals(Resumption.From(400, version), partial("bytes 400-999/-5"))
        val unknown = FileVersion.Unknown
        assertEquals(Resumption.From(400, FileVersion(-1, "\"a\"")), partial("bytes 400-999/*", of = unknown))
        assertEquals(Resumption.From(400, version), partial("bytes 400-999/1000", of = FileVersion(1000, null)))
        assertEquals(
            Resumption.From(400, FileVersion(1000, null)),
            partial("bytes 400-999/1000", tag = null, of = FileVersion(1000, null))
        )
    }

    @Test
    fun startsOverOnAnotherFile() {
        // Another version, longer or shorter, or not the rest asked for.
        assertEquals(Resumption.Changed, partial("bytes 400-999/1000", tag = "\"b\""))
        // Asked for under a tag, the rest comes with that tag, or it is the rest of no file the app knows.
        assertEquals(Resumption.Changed, partial("bytes 400-999/1000", tag = null))
        assertEquals(Resumption.Changed, partial("bytes 400-1199/1200"))
        assertEquals(Resumption.Changed, partial("bytes 400-799/800"))
        assertEquals(Resumption.Changed, partial("bytes 0-999/1000"))
        assertEquals(Resumption.Changed, partial("bytes */1000"))
        assertEquals(Resumption.Changed, partial("nonsense"))
        assertEquals(Resumption.Changed, partial("bytes 400-999/1000", have = 300))
    }

    @Test
    fun takesTheWholeFileForWhatItIs() {
        // The first answer, or one to a range of another version.
        assertEquals(Resumption.From(0, FileVersion(1200, "\"b\"")), resumption(200, null, 1200, "\"b\"", 400, version))
        assertEquals(Resumption.From(0, FileVersion(-1, null)), resumption(200, null, -1, null, 0, FileVersion.Unknown))
    }

    @Test
    fun tellsAWholeFileFromAShorterOne() {
        assertEquals(Resumption.Whole, resumption(416, "bytes */1000", 0, "\"a\"", 1000, version))
        assertEquals(Resumption.Whole, resumption(416, null, 0, "\"a\"", 1000, FileVersion(-1, "\"a\"")))
        // The refusal names the file by its tag; with none known the length alone tells.
        assertEquals(Resumption.Whole, resumption(416, null, 0, null, 1000, FileVersion(1000, null)))
        assertEquals(Resumption.Whole, resumption(416, null, 0, "\"b\"", 1000, FileVersion(1000, null)))
        assertEquals(Resumption.Changed, resumption(416, null, 0, null, 1000, version))
        assertEquals(Resumption.Changed, resumption(416, "bytes */1000", 0, "\"b\"", 1000, version))
        assertEquals(Resumption.Changed, resumption(416, null, 0, null, 1000, FileVersion.Unknown))
        assertEquals(Resumption.Changed, resumption(416, "bytes */300", 0, "\"b\"", 1000, version))
        assertEquals(Resumption.Changed, resumption(416, "bytes */300", 0, null, 400, version))
        assertEquals(Resumption.Refused, resumption(416, null, 0, null, 0, version))
    }

    @Test
    fun passesOnARefusal() {
        assertEquals(Resumption.Refused, resumption(404, null, 30, null, 400, version))
        assertEquals(Resumption.Refused, resumption(403, null, 30, null, 0, FileVersion.Unknown))
    }

    @Test
    fun keepsWhatADownloadHasLearnt() {
        val state = DownloadState(FileVersion(1200, "\"b\""), restarts = 2)
        assertEquals(state, DownloadState.decoded(state.encoded()))
        val unknown = DownloadState(FileVersion.Unknown)
        assertEquals(unknown, DownloadState.decoded(unknown.encoded()))
        assertNull(DownloadState.decoded(null))
    }

    @Test
    fun takesOnlyAStrongTag() {
        assertEquals("\"1-2-3\"", strongTag("\"1-2-3\""))
        assertNull(strongTag("W/\"1-2-3\""))
        assertNull(strongTag("1-2-3"))
        assertNull(strongTag("\""))
        assertNull(strongTag("\"" + "a".repeat(300) + "\""))
        assertNull(strongTag(null))
    }

    @Test
    fun takesOnlyATagARequestCanCarry() {
        // The tag goes back to the player in a header, which takes the plain characters alone.
        val odd = listOf("\"ü\"", "\"a\u0001b\"", "\"a\u007fb\"", "\"трек\"", "\"a b\"", "\"a\"b\"")
        for (tag in odd) assertNull(tag, strongTag(tag))
        val plain = "\"" + ('!'..'~').filter { it != '"' }.joinToString("") + "\""
        assertEquals(plain, strongTag(plain))
        Request.Builder().url("http://player/").header("If-Range", plain).build()
    }
}
