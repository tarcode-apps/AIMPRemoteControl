package com.tarasovlabs.aimpremotecontrol

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.tarasovlabs.aimpremotecontrol.licenses.readLibraries
import com.tarasovlabs.aimpremotecontrol.licenses.readParagraphs
import com.tarasovlabs.aimpremotecontrol.ui.LicenseScreen
import com.tarasovlabs.aimpremotecontrol.ui.LicensesScreen
import com.tarasovlabs.aimpremotecontrol.ui.theme.AimpRemoteControlTheme

private const val NameExtra = "name"

/** Opens the list of the libraries in the app. */
internal fun Context.licenses(): Intent = Intent(this, LicensesActivity::class.java)

private fun Context.readAsset(path: String): String = assets.open(path).bufferedReader().use { it.readText() }

// The report is written by the build (app/build.gradle.kts).
private fun Context.libraries() = readLibraries(readAsset("libraries.json"))

/** The libraries in the app. Activities, this one and the next, for the way back to be the system's, as in PlayerEditActivity. */
class LicensesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val libraries = libraries()
        setContent {
            AimpRemoteControlTheme {
                LicensesScreen(
                    libraries,
                    onOpen = {
                        startActivity(Intent(this, LicenseActivity::class.java).putExtra(NameExtra, it.name))
                    },
                    onClose = ::finish
                )
            }
        }
    }
}

/** One of the libraries, with the texts of its licenses. */
class LicenseActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val name = intent.getStringExtra(NameExtra)
        // None as the screen comes back in an app that was updated and no longer has the library.
        val library = libraries().firstOrNull { it.name == name } ?: return finish()
        val paragraphs = library.licenses.flatMap { readParagraphs(readAsset("licenses/${it.identifier}.txt")) }
        setContent {
            AimpRemoteControlTheme {
                LicenseScreen(library, paragraphs, onClose = ::finish)
            }
        }
    }
}
