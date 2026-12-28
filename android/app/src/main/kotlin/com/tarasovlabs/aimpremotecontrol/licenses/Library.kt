package com.tarasovlabs.aimpremotecontrol.licenses

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** What the app has of others: a project with its [modules] in the app and the addresses of its [sources]. */
class Library(val name: String, val licenses: List<License>, val sources: List<String>, val modules: List<String>)

/** A license by its SPDX id, which names the file of its text, and as people call it. */
@Serializable
data class License(val identifier: String, val name: String)

// The entries of the report of the Licensee plugin, which the build puts among the assets.
@Serializable
private class Artifact(
    val groupId: String,
    val artifactId: String,
    val version: String,
    val name: String? = null,
    val spdxLicenses: List<License>,
    val scm: Scm? = null
) {
    @Serializable
    class Scm(val url: String)

    val source get() = scm?.url?.trimEnd('/')

    // The modules of a project are known by the address of its source, which most often ends in the project's name.
    val project get() = source?.let { ProjectNames[it] ?: it.substringAfterLast('/') } ?: name ?: artifactId
}

// Where the address says nothing of the name.
private val ProjectNames = mapOf(
    "https://cs.android.com/androidx/platform/frameworks/support" to "AndroidX",
    "http://source.android.com" to "AndroidX",
    "https://github.com/androidx/media" to "Media3"
)

private val Format = Json { ignoreUnknownKeys = true }

// What the report does not know of: pictures copied into the resources, and a file within OkHttp.
private val Besides = listOf(
    Library(
        name = "Material Symbols",
        licenses = listOf(License("Apache-2.0", "Apache License 2.0")),
        sources = listOf("https://github.com/google/material-design-icons"),
        modules = emptyList()
    ),
    Library(
        name = "Public Suffix List",
        licenses = listOf(License("MPL-2.0", "Mozilla Public License 2.0")),
        sources = listOf("https://publicsuffix.org/list/"),
        modules = emptyList()
    )
)

/** The projects whose modules are in the [report], and what the app has besides. */
fun readLibraries(report: String): List<Library> =
    Format.decodeFromString<List<Artifact>>(report)
        .groupBy { it.project }
        .map { (name, artifacts) ->
            Library(
                name = name,
                licenses = artifacts.flatMap { it.spdxLicenses }.distinct(),
                sources = artifacts.mapNotNull { it.source }.distinct(),
                modules = artifacts.map { "${it.groupId}:${it.artifactId} ${it.version}" }
            )
        }
        .plus(Besides)
        .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })

/**
 * The paragraphs of a license's [text], which is laid out for a page of a fixed width: with its lines broken, headings
 * underlined and some sections in a frame of asterisks.
 */
fun readParagraphs(text: String): List<String> {
    val paragraphs = mutableListOf(mutableListOf<String>())
    for (line in text.lines().map { it.trim().removeSurrounding("*").trim() }) {
        if (line.any { it.isLetterOrDigit() }) paragraphs.last() += line else paragraphs += mutableListOf<String>()
    }
    return paragraphs.filter { it.isNotEmpty() }.map { it.joinToString(" ") }
}
