package com.tarasovlabs.aimpremotecontrol.licenses

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Properties

class LibraryTest {
    private val apache = """"spdxLicenses":[{"identifier":"Apache-2.0","name":"Apache License 2.0"}]"""

    private val libraries = readLibraries(
        """
        [
          {"groupId":"b","artifactId":"okio","version":"2","name":"okio",$apache,"scm":{"url":"https://b/okio/"}},
          {"groupId":"b","artifactId":"okio-jvm","version":"2","name":"okio jvm",$apache,"scm":{"url":"https://b/okio"}},
          {"groupId":"androidx.autofill","artifactId":"autofill","version":"1",$apache,"scm":{"url":"http://source.android.com"}},
          {"groupId":"androidx.core","artifactId":"core","version":"1",$apache,
            "scm":{"url":"https://cs.android.com/androidx/platform/frameworks/support"}},
          {"groupId":"c","artifactId":"named","version":"1","name":"Named",$apache},
          {"groupId":"c","artifactId":"unnamed","version":"1",$apache}
        ]
        """
    )

    @Test
    fun hasTheProjectsAndWhatIsBesides() {
        assertEquals(
            listOf("AndroidX", "Material Symbols", "Named", "okio", "Public Suffix List", "unnamed"),
            libraries.map { it.name }
        )
    }

    @Test
    fun takesModulesOfOneSourceForAProject() {
        val okio = libraries.single { it.name == "okio" }
        assertEquals(listOf("b:okio 2", "b:okio-jvm 2"), okio.modules)
        assertEquals(listOf("https://b/okio"), okio.sources)
        assertEquals(listOf("Apache License 2.0"), okio.licenses.map { it.name })
    }

    @Test
    fun takesProjectsOfOneNameForOne() {
        val androidX = libraries.single { it.name == "AndroidX" }
        assertEquals(2, androidX.modules.size)
        assertEquals(2, androidX.sources.size)
    }

    @Test
    fun joinsTheLinesOfAParagraph() {
        val text = """
            1. Definitions
            --------------

            1.1. "Contributor"
                means each individual or
                legal entity.

            ******************************
            *                            *
            *  2. Disclaimer             *
            *  -------------             *
            *                            *
            *  Provided on an "as is"    *
            *  basis.                    *
            *                            *
            ******************************
        """
        assertEquals(
            listOf(
                "1. Definitions",
                "1.1. \"Contributor\" means each individual or legal entity.",
                "2. Disclaimer",
                "Provided on an \"as is\" basis."
            ),
            readParagraphs(text)
        )
    }

    // Of the app as it is built.
    @Test
    fun hasTheTextOfEveryLicense() {
        val config = Properties()
        javaClass.getResourceAsStream("/com/android/tools/test_config.properties").use(config::load)
        val assets = File(config.getProperty("android_merged_assets"))
        val licenses = readLibraries(assets.resolve("libraries.json").readText()).flatMap { it.licenses }
        for (license in licenses.map { it.identifier }.distinct()) {
            assertTrue(license, readParagraphs(assets.resolve("licenses/$license.txt").readText()).size > 10)
        }
    }
}
