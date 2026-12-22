package com.tarasovlabs.aimpremotecontrol.access

import org.junit.Assert.assertEquals
import org.junit.Test

class DeviceNameTest {
    @Test
    fun namesAModelWithItsMakerOnce() {
        assertEquals("Google Pixel 8", modelName("Google", "Pixel 8"))
        assertEquals("OnePlus 8 Pro", modelName("OnePlus", "OnePlus 8 Pro"))
        assertEquals("samsung SM-G991B", modelName("samsung", "SM-G991B"))
        assertEquals("Pixel 8", modelName("", "Pixel 8"))
    }
}
