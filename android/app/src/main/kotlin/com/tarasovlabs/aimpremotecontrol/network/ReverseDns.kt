package com.tarasovlabs.aimpremotecontrol.network

import java.io.ByteArrayOutputStream
import java.net.Inet4Address

private const val TypePtr = 12
private const val ClassIn = 1
private const val HeaderLength = 12

// A name longer, or reached through more pointers, than any real one is taken for a broken message.
private const val MaxNameJumps = 16
private const val MaxNameLength = 255

/** The name the PTR records of [address] are under: `4.3.2.1.in-addr.arpa` for 1.2.3.4. */
internal fun reverseName(address: Inet4Address): String =
    address.address.reversed().joinToString(".", postfix = ".in-addr.arpa") { (it.toInt() and 0xFF).toString() }

/** A DNS query, numbered [id], for the PTR records of [address], which asks the server to recurse. */
internal fun ptrQuery(address: Inet4Address, id: Int): ByteArray {
    val out = ByteArrayOutputStream()
    fun short(value: Int) {
        out.write(value shr 8 and 0xFF)
        out.write(value and 0xFF)
    }
    short(id)
    // A standard query with recursion desired; one question, nothing else.
    short(0x0100)
    short(1)
    short(0)
    short(0)
    short(0)
    for (label in reverseName(address).split('.')) {
        out.write(label.length)
        out.write(label.toByteArray(Charsets.US_ASCII))
    }
    out.write(0)
    short(TypePtr)
    short(ClassIn)
    return out.toByteArray()
}

/**
 * The name the answer to [query] gives, without the dot at its end. Null where the message is not that answer, by
 * its number or by its question; where the server found nothing or the answer holds no PTR record; and where the
 * message is broken or the name is none a host has: nothing but letters, digits, hyphens and underscores between
 * its dots. Only the first [length] bytes of [message] are read.
 */
internal fun ptrAnswer(message: ByteArray, length: Int, query: ByteArray): String? = try {
    MessageReader(message, length.coerceAtMost(message.size)).ptr(MessageReader(query, query.size))
} catch (_: BrokenMessage) {
    null
}

// Its own, so that a mistake of the reader's does not pass for a broken message.
private class BrokenMessage : Exception()

private fun isLabelChar(char: Char): Boolean =
    char in 'a'..'z' || char in 'A'..'Z' || char in '0'..'9' || char == '-' || char == '_'

private class MessageReader(private val bytes: ByteArray, val length: Int) {
    fun byte(at: Int): Int {
        if (at >= length) throw BrokenMessage()
        return bytes[at].toInt() and 0xFF
    }

    fun short(at: Int): Int = byte(at) shl 8 or byte(at + 1)

    fun ptr(query: MessageReader): String? {
        val flags = short(2)
        // Not an answer, or an answer with an error such as no such name.
        if (flags and 0x8000 == 0 || flags and 0x000F != 0) return null
        // An answer to this query has its number and its one question, the letters in whatever case; the query's own
        // are small.
        if (short(0) != query.short(0) || short(4) != 1) return null
        for (at in HeaderLength until query.length) {
            val byte = byte(at)
            if ((if (byte.toChar() in 'A'..'Z') byte + 0x20 else byte) != query.byte(at)) return null
        }
        var at = query.length
        repeat(short(6)) {
            at = skipName(at)
            val type = short(at)
            val recordClass = short(at + 2)
            val dataLength = short(at + 8)
            val data = at + 10
            if (type == TypePtr && recordClass == ClassIn) return name(data)
            at = data + dataLength
        }
        return null
    }

    // Where the record after the name at [start] begins: a pointer ends a name in two bytes.
    private fun skipName(start: Int): Int {
        var at = start
        while (true) {
            val size = byte(at)
            when {
                size == 0 -> return at + 1
                size and 0xC0 == 0xC0 -> return at + 2
                size and 0xC0 != 0 -> throw BrokenMessage()
                else -> at += size + 1
            }
        }
    }

    // The labels of the name at [start], following the pointers by which a message names a name it has already.
    private fun name(start: Int): String {
        val labels = mutableListOf<String>()
        var at = start
        var jumps = 0
        var nameLength = 0
        while (true) {
            val size = byte(at)
            when {
                size == 0 -> return labels.joinToString(".").ifEmpty { throw BrokenMessage() }
                size and 0xC0 == 0xC0 -> {
                    if (++jumps > MaxNameJumps) throw BrokenMessage()
                    at = (size and 0x3F) shl 8 or byte(at + 1)
                }

                size and 0xC0 != 0 -> throw BrokenMessage()
                else -> {
                    nameLength += size + 1
                    if (nameLength > MaxNameLength) throw BrokenMessage()
                    val label = String(CharArray(size) { byte(at + 1 + it).toChar() })
                    if (!label.all(::isLabelChar)) throw BrokenMessage()
                    labels += label
                    at += size + 1
                }
            }
        }
    }
}
