pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}
plugins {
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // The texts of the licenses (app/build.gradle.kts): org.spdx.licenses:<SPDX id>:<version of the list>@txt.
        exclusiveContent {
            forRepository {
                ivy("https://raw.githubusercontent.com/spdx/license-list-data/") {
                    patternLayout { artifact("v[revision]/text/[module].[ext]") }
                    metadataSources { artifact() }
                }
            }
            filter { includeGroup("org.spdx.licenses") }
        }
    }
}

rootProject.name = "AIMP Remote Control"
include(":app")
