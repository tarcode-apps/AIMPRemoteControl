package com.tarasovlabs.aimpremotecontrol.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionProofTest {
    // What another implementation makes of the token: the tests of the plugin have the same numbers.
    private val proof = SessionProof("4e7a")
    private val nonce = "000102030405060708090a0b0c0d0e0f"
    private val answer = "f9cda6df0e2eabd5a6311981f6c143e846a9ff75db48e3803f65d280d4404e11"

    @Test
    fun namesTheSessionWithoutTheTokenOrItsHash() {
        assertEquals("03111fb2d75652051d96cfb0111376554de0cd6ccc3729a73fb3d8e48edb29e0", proof.tokenId)
    }

    @Test
    fun takesTheAnswerOfThePlayerThatHasTheSession() {
        assertTrue(proof.holds(nonce, answer))
    }

    @Test
    fun takesNoOtherAnswer() {
        assertFalse(proof.holds(nonce.reversed(), answer))
        assertFalse(proof.holds(nonce, answer.uppercase()))
        assertFalse(proof.holds(nonce, answer.dropLast(1)))
        assertFalse(proof.holds(nonce, ""))
        assertFalse(SessionProof("4e7b").holds(nonce, answer))
    }

    @Test
    fun asksWithANewNumberEachTime() {
        val first = proof.nonce()

        assertTrue(first, Regex("[0-9a-f]{32}").matches(first))
        assertNotEquals(first, proof.nonce())
    }
}
