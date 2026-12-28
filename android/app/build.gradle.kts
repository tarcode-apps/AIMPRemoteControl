import org.gradle.api.artifacts.component.ModuleComponentIdentifier

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.licensee)
}

// The app's version is set here and nowhere else. Its code follows from it, 1.2.3 being 10203, and never
// from the number of a CI run, so that whoever builds these sources gets the same one.
val appVersion = "3.0.0"
val appVersionCode = Regex("""(\d+)\.(\d{1,2})\.(\d{1,2})""").matchEntire(appVersion)
    ?.destructured?.let { (major, minor, patch) -> major.toInt() * 10_000 + minor.toInt() * 100 + patch.toInt() }
    ?: error("The version '$appVersion' is not major.minor.patch with a minor and a patch below 100")

android {
    namespace = "com.tarasovlabs.aimpremotecontrol"
    compileSdk {
        version = release(37) {
            minorApiLevel = 2
        }
    }

    defaultConfig {
        applicationId = "com.tarasovlabs.aimpremotecontrol"
        minSdk = 26
        targetSdk = 37
        versionCode = appVersionCode
        versionName = appVersion
    }

    // The key of the releases is kept outside of the repository. Where it is and its password are Gradle properties:
    // of ~/.gradle/gradle.properties, or ORG_GRADLE_PROJECT_<name> in the environment. Without them the release
    // comes out unsigned.
    val releaseKey = providers.gradleProperty("releaseStoreFile").orNull?.let { path ->
        signingConfigs.create("release") {
            storeFile = file(path)
            storePassword = providers.gradleProperty("releaseStorePassword").orNull
            keyAlias = "release"
            // A PKCS12 file has one password.
            keyPassword = storePassword
        }
    }

    buildTypes {
        release {
            signingConfig = releaseKey
            optimization {
                // The whole app, not the libraries alone (`packageScope`): optimized apart from the code that
                // calls them, kotlin's sequence functions lose a class they inherit, and the app fails at start.
                enable = true
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    buildFeatures {
        compose = true
    }
    // The languages of the strings, for the system to offer as the app's own (Android 13+).
    androidResources {
        generateLocaleConfig = true
    }
    // The assets, for the test of the licenses.
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
}

// The licenses of what the app has of others, by their SPDX ids. The build fails on a library under another one. A text
// of the list has a placeholder where a license names its author, as MIT and BSD do: such a one needs its own.
val allowedLicenses = listOf("Apache-2.0", "MPL-2.0")

// The libraries of the app with their licenses, for its screen of them (LicensesScreen.kt).
licensee {
    allowedLicenses.forEach { allow(it) }
    // Some are of what the app has besides its libraries.
    unusedAction(app.cash.licensee.UnusedAction.IGNORE)
    bundleAndroidAsset = true
    androidAssetReportPath = "libraries.json"
}

/** Puts the texts of the licenses among the assets, as licenses/<SPDX id>.txt. */
abstract class LicenseTexts : DefaultTask() {
    // The files by the ids: their own names are those they were first downloaded under, by any project.
    @get:Input
    abstract val texts: MapProperty<String, String>

    @get:OutputDirectory
    abstract val assets: DirectoryProperty

    @get:Inject
    abstract val files: FileSystemOperations

    @TaskAction
    fun run() {
        files.sync {
            into(assets)
            for ((id, path) in texts.get()) {
                from(path) {
                    into("licenses")
                    rename { "$id.txt" }
                }
            }
        }
    }
}

androidComponents {
    val listVersion = libs.versions.spdxLicenses.get()
    val licenseTexts = configurations.detachedConfiguration(
        *allowedLicenses.map { dependencies.create("org.spdx.licenses:$it:$listVersion@txt") }.toTypedArray()
    ).incoming.artifacts.resolvedArtifacts.map { artifacts ->
        artifacts.associate { (it.id.componentIdentifier as ModuleComponentIdentifier).module to it.file.path }
    }
    onVariants { variant ->
        val task = tasks.register<LicenseTexts>("${variant.name}LicenseTexts") {
            texts = licenseTexts
        }
        variant.sources.assets?.addGeneratedSourceDirectory(task, LicenseTexts::assets)
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.datastore)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.media3.session)
    implementation(libs.androidx.webkit)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)

    testImplementation(libs.junit)
    testImplementation(libs.okhttp.mockwebserver)
    // Certificates for the tests of HTTPS.
    testImplementation(libs.okhttp.tls)
}