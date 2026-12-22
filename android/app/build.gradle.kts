plugins {
    id("com.android.application")
}

android {
    namespace = "io.github.peustr.repertoiretrainer"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.peustr.repertoiretrainer"
        minSdk = 26
        targetSdk = 37
        // Each CI run is a newer version, so an update installs over the previous APK.
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toInt() ?: 1
        versionName = "1.$versionCode"
    }

    // The web app, with the libraries copied in by `npm run vendor`, is served from the APK's assets.
    sourceSets["main"].assets.directories.add("../../web")

    // The release key comes from the environment (GitHub Actions secrets), never from the repository.
    signingConfigs {
        create("release") {
            storeFile = System.getenv("KEYSTORE_FILE")?.let { file(it) }
            storePassword = System.getenv("KEYSTORE_PASSWORD")
            keyAlias = System.getenv("KEY_ALIAS")
            keyPassword = System.getenv("KEY_PASSWORD")
        }
    }

    // CI runs Android Lint and fails on any warning. Versions are pinned and updated by hand, so the
    // checks that compare them with the newest releases are off: they'd fail the build whenever
    // something new comes out.
    lint {
        warningsAsErrors = true
        disable += setOf("AndroidGradlePluginVersion", "GradleDependency", "OldTargetApi")
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
        }
    }
}

dependencies {
    implementation("androidx.activity:activity:1.13.1")
    implementation("androidx.webkit:webkit:1.18.0")
}
