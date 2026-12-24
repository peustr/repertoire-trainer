// AGP 9 compiles Kotlin itself; the classpath entry picks the Kotlin version (AGP 9.5 defaults to
// 2.2.10).
buildscript {
    repositories {
        mavenCentral()
    }
    dependencies {
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.5.0")
    }
}

plugins {
    id("com.android.application") version "9.5.3" apply false
    id("com.diffplug.spotless") version "8.12.0"
}

// ktlint formats the Kotlin code and build scripts, in the style set in ../.editorconfig:
// `./gradlew spotlessApply` formats them and `./gradlew spotlessCheck` (run by CI) checks them.
spotless {
    kotlin {
        target("app/src/**/*.kt")
        ktlint("1.8.0").setEditorConfigPath("../.editorconfig")
    }
    kotlinGradle {
        target("*.gradle.kts", "app/*.gradle.kts")
        ktlint("1.8.0").setEditorConfigPath("../.editorconfig")
    }
}
