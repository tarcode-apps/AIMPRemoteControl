package com.tarasovlabs.aimpremotecontrol.transfers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AttachmentNameTest {
    @Test
    fun takesTheNameInUtf8BeforeTheOneInAscii() {
        // As the plugin writes it: one stand-in for each character that is not ASCII.
        val disposition = "attachment; filename=\"__ 1.flac\"; filename*=UTF-8''%D0%90%D0%91%20%2B1.flac"

        assertEquals("АБ +1.flac", attachmentName(disposition))
    }

    @Test
    fun takesTheNameInAsciiWhereThereIsNoOther() {
        // A quotation mark is no character of a file name.
        assertEquals("One; _Two_.mp3", attachmentName("""attachment; filename="One; \"Two\".mp3""""))
        assertEquals("track.mp3", attachmentName("Attachment; FILENAME=track.mp3"))
        assertEquals("track.mp3", attachmentName("attachment; filename*=x-unknown''x; filename=\"track.mp3\""))
        assertEquals("track.mp3", attachmentName("attachment; filename*=UTF-8''%G0; filename=\"track.mp3\""))
    }

    @Test
    fun namesAFileThePlayerNamesNot() {
        assertEquals(UnnamedFile, attachmentName("attachment"))
        assertEquals(UnnamedFile, attachmentName("attachment; filename=\"..\""))
    }

    @Test
    fun takesNoAnswerButAFileToSave() {
        assertNull(attachmentName(null))
        assertNull(attachmentName("inline; filename=\"cover.jpg\""))
        assertNull(attachmentName("attachments; filename=\"track.mp3\""))
    }

    @Test
    fun keepsTheFileInTheFolderItIsSavedTo() {
        assertEquals("_.._etc_passwd", attachmentName("attachment; filename*=UTF-8''%2F..%2Fetc%2Fpasswd"))
        assertEquals("a_b_c", attachmentName("attachment; filename=\"a\\\\b:c\""))
        assertEquals("a_b", attachmentName("attachment; filename*=UTF-8''a%00b"))
    }

    @Test
    fun shortensALongNameBeforeItsExtension() {
        val name = attachmentName("attachment; filename*=UTF-8''" + "%D0%90".repeat(200) + ".flac")!!

        assertEquals(255 - ".flac".length, name.removeSuffix(".flac").encodeToByteArray().size)
        assertEquals("А".repeat(125) + ".flac", name)
    }
}
