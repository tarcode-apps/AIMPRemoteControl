# Releasing

The plugin and the app are released apart, each by a tag with its version. The workflow refuses a tag of another version
or one without a section in [CHANGELOG.md](CHANGELOG.md), which becomes the text of the release.

|             | Version                                                              | Section                             | Tag                  |
| ----------- | -------------------------------------------------------------------- | ----------------------------------- | -------------------- |
| Plugin      | [plugin/src/pluginInfo.h](plugin/src/pluginInfo.h)                   | `## Plugin <version> — <date>`      | `plugin-v<version>`  |
| Android app | `appVersion` in [app/build.gradle.kts](android/app/build.gradle.kts) | `## Android app <version> — <date>` | `android-v<version>` |

The web client ships with the plugin.

1. Set the version.
2. Write the section of the changelog, with the date of the release.
3. Run all the [tests](CONTRIBUTING.md#testing), and the workflow by hand: without a tag it builds and packages, and
   releases nothing.
4. Merge into `main`.
5. Push the tag, the plugin's first if the app needs the new plugin.
6. For the app, approve the deployment to `release` on GitHub.
7. Check that `releases/latest` is the plugin: the forum and the AIMP addons catalog link to it.
8. For the plugin, update the [catalog and the forum topic](docs/catalog/README.md).

## Signing the Android app

`./gradlew assembleRelease` in `android/` signs the APK with the key that two Gradle properties name:
`releaseStoreFile`, the path of a PKCS12 file with the key under the alias `release`, and `releaseStorePassword`. They
are given in the environment, as `ORG_GRADLE_PROJECT_releaseStoreFile` and `ORG_GRADLE_PROJECT_releaseStorePassword`;
without them the APK comes out unsigned.

Android installs an update only when it is signed with the key of the installed app, so there is one key for all
releases, never in the repository. It is made once:

```powershell
keytool -genkeypair -keystore "$HOME\Keys\aimp-remote-control.p12" -storetype PKCS12 -alias release `
  -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=AIMP Remote Control"
```

The workflow takes it from the environment `release` of the repository on GitHub, which should let in the tags
`android-v*` alone and have a required reviewer. Its secrets are `ANDROID_KEYSTORE_PASSWORD` and
`ANDROID_KEYSTORE_BASE64`, which this puts on the clipboard:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Keys\aimp-remote-control.p12")) | Set-Clipboard
```
