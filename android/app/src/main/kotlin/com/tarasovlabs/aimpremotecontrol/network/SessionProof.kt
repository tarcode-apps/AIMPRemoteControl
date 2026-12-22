package com.tarasovlabs.aimpremotecontrol.network

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * What the device of [token] asks a player before it tells the token over plain HTTP, where whoever has the address
 * hears it: to prove that it has the session of the token (`docs/web-api.md`, Access). The player keeps the SHA-256
 * of the token, which nobody else but the device can make, and answers with the HMAC-SHA-256 of a number the device
 * made up by it. All of them go as lower-case hexadecimal text, and are hashed as that text.
 */
internal class SessionProof(token: String) {
    private val kept = sha256(token)

    /** Names the session to the player without telling what the player keeps of the token. */
    val tokenId: String = sha256(kept)

    /** A number to prove the session by, new each time: an answer once heard proves nothing again. */
    fun nonce(): String = ByteArray(NonceBytes).also(Random::nextBytes).toHexString()

    /** Whether [proof] is what the player of the session answers to [nonce]. */
    fun holds(nonce: String, proof: String): Boolean {
        val mac = Mac.getInstance(Algorithm)
        mac.init(SecretKeySpec(kept.toByteArray(Charsets.US_ASCII), Algorithm))
        val expected = mac.doFinal(nonce.toByteArray(Charsets.US_ASCII)).toHexString()
        return MessageDigest.isEqual(expected.toByteArray(Charsets.US_ASCII), proof.toByteArray(Charsets.US_ASCII))
    }

    private companion object {
        const val Algorithm = "HmacSHA256"
        const val NonceBytes = 16
        val Random = SecureRandom()

        fun sha256(text: String): String =
            MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.US_ASCII)).toHexString()
    }
}
