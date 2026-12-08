package com.tarasovlabs.aimpremotecontrol.network

import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.InetAddress
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReverseDnsTest {
    private val address = InetAddress.getByName("192.168.88.10") as Inet4Address
    private val query = ptrQuery(address, 0x1234)

    // The query and then an answer to it: its flags, and the records after the question, which starts at 12.
    private fun answer(
        flags: Int = 0x8180,
        records: List<ByteArray>,
        query: ByteArray = this.query
    ): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(query, 0, 2)
        out.write(flags shr 8)
        out.write(flags and 0xFF)
        out.write(query, 4, 2)
        out.write(0)
        out.write(records.size)
        out.write(query, 8, query.size - 8)
        records.forEach { out.write(it) }
        return out.toByteArray()
    }

    private fun name(vararg labels: String): ByteArray {
        val out = ByteArrayOutputStream()
        for (label in labels) {
            out.write(label.length)
            out.write(label.toByteArray(Charsets.ISO_8859_1))
        }
        out.write(0)
        return out.toByteArray()
    }

    // Where the data of the first record begins: after the header, the question and 12 bytes of the record.
    private val firstData = query.size + 12

    // A record under the question's name (a pointer to 12) of [type], with [data].
    private fun record(type: Int, data: ByteArray): ByteArray = byteArrayOf(
        0xC0.toByte(), 12, 0, type.toByte(), 0, 1, 0, 0, 0x0E, 0x10, 0, data.size.toByte()
    ) + data

    @Test
    fun asksForTheNameOfTheAddress() {
        assertEquals("10.88.168.192.in-addr.arpa", reverseName(address))
        val header = byteArrayOf(0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0)
        val expected = header + name("10", "88", "168", "192", "in-addr", "arpa") + byteArrayOf(0, 12, 0, 1)
        assertArrayEquals(expected, query)
    }

    @Test
    fun readsTheNameOfTheAnswer() {
        val message = answer(records = listOf(record(12, name("pc", "admin", "lan"))))
        assertEquals("pc.admin.lan", ptrAnswer(message, message.size, query))
    }

    @Test
    fun followsAPointerInTheName() {
        // "pc" and then the rest of the name, "lan", which an earlier record has.
        val lan = record(16, name("lan"))
        val at = firstData
        val pointed = byteArrayOf(2, 'p'.code.toByte(), 'c'.code.toByte(), (0xC0 or (at shr 8)).toByte(), at.toByte())
        val message = answer(records = listOf(lan, record(12, pointed)))
        assertEquals("pc.lan", ptrAnswer(message, message.size, query))
    }

    @Test
    fun skipsRecordsOfOtherTypes() {
        val message = answer(records = listOf(record(5, name("alias", "lan")), record(12, name("pc", "lan"))))
        assertEquals("pc.lan", ptrAnswer(message, message.size, query))
    }

    @Test
    fun takesTheQuestionInAnotherCase() {
        val message = answer(records = listOf(record(12, name("pc", "lan"))))
        val shouted = String(message, Charsets.ISO_8859_1).replace("in-addr\u0004arpa", "IN-ADDR\u0004ARPA")
        assertEquals("pc.lan", ptrAnswer(shouted.toByteArray(Charsets.ISO_8859_1), message.size, query))
    }

    @Test
    fun findsNothingInAnotherAnswer() {
        val records = listOf(record(12, name("pc", "lan")))
        val message = answer(records = records)
        assertNull(ptrAnswer(message, message.size, ptrQuery(address, 0x4321)))
        // The name of another address, under this query's number.
        val other = InetAddress.getByName("192.168.88.11") as Inet4Address
        val another = answer(records = records, query = ptrQuery(other, 0x1234))
        assertNull(ptrAnswer(another, another.size, query))
        // No such name.
        val missing = answer(flags = 0x8183, records = emptyList())
        assertNull(ptrAnswer(missing, missing.size, query))
        // A query, not an answer.
        assertNull(ptrAnswer(query, query.size, query))
        val none = answer(records = emptyList())
        assertNull(ptrAnswer(none, none.size, query))
    }

    @Test
    fun findsNothingInABrokenAnswer() {
        val message = answer(records = listOf(record(12, name("pc", "lan"))))
        for (length in 0 until message.size) assertNull(ptrAnswer(message, length, query))
        // A pointer to itself.
        val looped = answer(records = listOf(record(12, byteArrayOf(0xC0.toByte(), firstData.toByte()))))
        assertNull(ptrAnswer(looped, looped.size, query))
        // A pointer past the end.
        val astray = answer(records = listOf(record(12, byteArrayOf(0xFF.toByte(), 0xFF.toByte()))))
        assertNull(ptrAnswer(astray, astray.size, query))
        // More records told of than there are.
        val short = answer(records = listOf(record(5, name("alias", "lan"))))
        short[7] = 0xFF.toByte()
        assertNull(ptrAnswer(short, short.size, query))
    }

    @Test
    fun findsNothingInANameNoHostHas() {
        for (label in listOf("pc/..", "p c", "pc.lan", "p\u00E9")) {
            val message = answer(records = listOf(record(12, name(label, "lan"))))
            assertNull(label, ptrAnswer(message, message.size, query))
        }
        val root = answer(records = listOf(record(12, name())))
        assertNull(ptrAnswer(root, root.size, query))
    }
}
