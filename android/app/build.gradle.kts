import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Settings come from environment variables (GitHub Actions) or android/config.local.properties
// (your own computer, ignored by git). Nothing personal lives in tracked files.
val localConfig = Properties().apply {
    val file = rootProject.file("config.local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
fun config(name: String): String =
    System.getenv(name)?.takeIf { it.isNotBlank() } ?: localConfig.getProperty(name, "").trim()
fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val buildNumber = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
val keystoreFile = config("TVSTREAM_KEYSTORE_FILE")

android {
    namespace = "com.tvstream.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.tvstream.app"
        minSdk = 23
        targetSdk = 35
        versionCode = buildNumber
        versionName = "1.0.$buildNumber"
        buildConfigField("String", "API_BASE", quoted(config("TVSTREAM_API_BASE")))
        buildConfigField("String", "FAMILY_CODE", quoted(config("TVSTREAM_FAMILY_CODE")))
    }

    signingConfigs {
        create("release") {
            if (keystoreFile.isNotEmpty()) {
                storeFile = file(keystoreFile)
                storePassword = config("TVSTREAM_KEYSTORE_PASSWORD")
                keyAlias = config("TVSTREAM_KEY_ALIAS").ifEmpty { "tvstream" }
                keyPassword = config("TVSTREAM_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Without your own key the APK is signed with a throwaway debug key: it installs fine,
            // but each new build must be installed after uninstalling the old one.
            signingConfig = signingConfigs.getByName(if (keystoreFile.isNotEmpty()) "release" else "debug")
        }
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.fragment:fragment-ktx:1.8.8")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.1")
    implementation("androidx.leanback:leanback:1.0.0")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-ui:1.8.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("io.coil-kt:coil:2.7.0")
}
