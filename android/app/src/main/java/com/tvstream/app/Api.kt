package com.tvstream.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val status: Int, message: String) : Exception(message)

data class Title(
    val id: String,
    val title: String,
    val year: Int?,
    val description: String?,
    val durationSeconds: Int?,
    val resumeAt: Int,
    val posterUrl: String?,
) {
    /** Started, and not within the last minute or two of the end. */
    val inProgress: Boolean
        get() = resumeAt > 30 && (durationSeconds == null || resumeAt < durationSeconds - 90)
}

data class PlayInfo(val url: String, val contentType: String?, val resumeAt: Int)

data class PairStart(val code: String, val pollToken: String, val expiresIn: Int, val interval: Int, val verifyUrl: String)

/** The same backend API the Samsung app uses. */
class Api(private val prefs: Prefs) {

    suspend fun joinWithFamilyCode(code: String, deviceName: String): String =
        call("POST", "/api/join", JSONObject().put("code", code).put("device_name", deviceName))
            .getString("device_token")

    suspend fun startPairing(deviceName: String): PairStart {
        val j = call("POST", "/api/pair/start", JSONObject().put("device_name", deviceName))
        return PairStart(
            code = j.getString("code"),
            pollToken = j.getString("poll_token"),
            expiresIn = j.optInt("expires_in", 600),
            interval = j.optInt("interval", 3),
            verifyUrl = j.optString("verify_url"),
        )
    }

    /** Returns the device token once the code is confirmed, null while waiting; throws when expired. */
    suspend fun pollPairing(pollToken: String): String? {
        val j = call("POST", "/api/pair/poll", JSONObject().put("poll_token", pollToken))
        return when (j.optString("status")) {
            "paired" -> j.getString("device_token")
            "expired" -> throw ApiException(410, "Code expired")
            else -> null
        }
    }

    suspend fun listTitles(): List<Title> {
        val arr = call("GET", "/api/titles").getJSONArray("titles")
        return (0 until arr.length()).map { i ->
            val t = arr.getJSONObject(i)
            Title(
                id = t.getString("id"),
                title = t.getString("title"),
                year = t.intOrNull("year"),
                description = t.strOrNull("description"),
                durationSeconds = t.intOrNull("duration_seconds"),
                resumeAt = t.optInt("resume_at", 0),
                posterUrl = t.strOrNull("poster_url"),
            )
        }
    }

    suspend fun play(titleId: String): PlayInfo {
        val j = call("GET", "/api/titles/${enc(titleId)}/play")
        return PlayInfo(j.getString("url"), j.strOrNull("content_type"), j.optInt("resume_at", 0))
    }

    suspend fun saveProgress(titleId: String, positionSeconds: Long, durationSeconds: Long?) {
        val body = JSONObject().put("position_seconds", positionSeconds)
        if (durationSeconds != null && durationSeconds > 0) body.put("duration_seconds", durationSeconds)
        call("PUT", "/api/titles/${enc(titleId)}/progress", body)
    }

    private suspend fun call(method: String, path: String, body: JSONObject? = null): JSONObject =
        withContext(Dispatchers.IO) {
            val base = prefs.apiBase.trimEnd('/')
            if (base.isEmpty()) throw ApiException(0, "No server address set")
            val request = try {
                Request.Builder()
                    .url(base + path)
                    .method(method, body?.toString()?.toRequestBody(JSON))
                    .apply { prefs.token?.let { header("Authorization", "Bearer $it") } }
                    .build()
            } catch (e: IllegalArgumentException) {
                throw ApiException(0, "Server address is not valid: $base")
            }
            try {
                http.newCall(request).execute().use { res ->
                    val text = res.body?.string().orEmpty()
                    val json = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
                    if (!res.isSuccessful) {
                        throw ApiException(res.code, json.strOrNull("error") ?: "HTTP ${res.code}")
                    }
                    json
                }
            } catch (e: IOException) {
                throw ApiException(0, e.message ?: "Network error")
            }
        }

    companion object {
        private val JSON = "application/json; charset=utf-8".toMediaType()
        private val http = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()

        private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")
        private fun JSONObject.strOrNull(name: String): String? =
            if (!has(name) || isNull(name)) null else optString(name).takeIf { it.isNotEmpty() }
        private fun JSONObject.intOrNull(name: String): Int? =
            if (!has(name) || isNull(name)) null else optInt(name)
    }
}
