// AGP 9 compiles Kotlin itself; the classpath entry picks the Kotlin version (AGP 9.5 defaults to 2.2.10).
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
}
