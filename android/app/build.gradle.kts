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
        // Each CI run is a newer version, so an update installs over the previous APK. (GitHub
        // counts the runs of each workflow file: a renamed or new apk.yml starts again at 1.)
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toInt() ?: 1
        versionName = "1.$versionCode"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // The web app, with the libraries that `npm run vendor` copies in, is the APK's assets.
    sourceSets["main"].assets.directories.add("../../web")

    // The release key comes from the environment (GitHub Actions secrets), never from the
    // repository.
    signingConfigs {
        create("release") {
            storeFile = System.getenv("KEYSTORE_FILE")?.let { file(it) }
            storePassword = System.getenv("KEYSTORE_PASSWORD")
            keyAlias = System.getenv("KEY_ALIAS")
            keyPassword = System.getenv("KEY_PASSWORD")
        }
    }

    // CI runs Android Lint and fails on any warning. Versions are pinned and updated by hand, so
    // the checks that compare them with the newest releases are off: they'd fail the build
    // whenever something new comes out.
    lint {
        warningsAsErrors = true
        disable += setOf("AndroidGradlePluginVersion", "GradleDependency", "OldTargetApi")
    }

    // R8 shrinks the Kotlin and AndroidX code of the release build, and the resources it leaves
    // unused.
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
}

dependencies {
    implementation("androidx.activity:activity:1.13.1")
    implementation("androidx.webkit:webkit:1.18.0")
    // The activity and its file reader use these AndroidX components directly.
    implementation("androidx.core:core:1.18.0")
    implementation("androidx.lifecycle:lifecycle-common:2.6.2")
    implementation("androidx.lifecycle:lifecycle-livedata-core:2.6.2")
    implementation("androidx.lifecycle:lifecycle-viewmodel:2.6.2")
    implementation("androidx.lifecycle:lifecycle-viewmodel-savedstate:2.6.2")

    // The activity's tests (src/androidTest), run on an emulator by `./gradlew connectedCheck`.
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
}
