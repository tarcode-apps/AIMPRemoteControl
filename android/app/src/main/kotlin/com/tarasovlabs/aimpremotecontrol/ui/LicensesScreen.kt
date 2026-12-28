package com.tarasovlabs.aimpremotecontrol.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.licenses.Library

/** The libraries in the app; one opens its license. */
@Composable
fun LicensesScreen(libraries: List<Library>, onOpen: (Library) -> Unit, onClose: () -> Unit) {
    TitledScreen(stringResource(R.string.about_licenses), onClose) { insets ->
        LazyColumn(modifier = Modifier.fillMaxSize(), contentPadding = insets) {
            items(libraries) { library ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpen(library) }
                        .padding(horizontal = ScreenMargin, vertical = 10.dp)
                ) {
                    Text(library.name, style = MaterialTheme.typography.bodyLarge)
                    Text(
                        library.licenses.joinToString { it.name },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

/** A [library] of the app: where its source is, the [paragraphs] of its license, and its modules, which may be many. */
@Composable
fun LicenseScreen(library: Library, paragraphs: List<String>, onClose: () -> Unit) {
    TitledScreen(library.name, onClose) { insets ->
        LazyColumn(modifier = Modifier.fillMaxSize(), contentPadding = insets) {
            items(library.sources) {
                TextLink(it.substringAfter("://"), it, Modifier.padding(horizontal = ScreenMargin, vertical = 8.dp))
            }
            items(paragraphs) {
                Text(
                    it,
                    modifier = Modifier.padding(horizontal = ScreenMargin, vertical = 6.dp),
                    style = MaterialTheme.typography.bodyMedium
                )
            }
            if (library.modules.isNotEmpty()) {
                item {
                    Text(
                        stringResource(R.string.license_modules),
                        modifier = Modifier.padding(start = ScreenMargin, top = 20.dp, end = ScreenMargin, bottom = 6.dp),
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.secondary
                    )
                }
            }
            items(library.modules) {
                Text(
                    it,
                    modifier = Modifier.padding(horizontal = ScreenMargin, vertical = 4.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun TitledScreen(title: String, onClose: () -> Unit, content: @Composable (PaddingValues) -> Unit) {
    val layout = rememberWindowLayout()
    Scaffold(
        topBar = { ScreenTopBar(title = title, low = layout.low, navigationIcon = { BackButton(onClose) }) },
        contentWindowInsets = screenInsets,
        content = content
    )
}
