package com.tvstream.app

import android.content.Context
import android.os.Build
import androidx.core.content.edit

/** What this TV remembers: the server address, its device token and its name. */
class Prefs(context: Context) {
    private val sp = context.applicationContext.getSharedPreferences("tvstream", Context.MODE_PRIVATE)

    /** Server typed on the setup screen, else the one built into the app. */
    var apiBase: String
        get() = sp.getString("api_base", null)?.takeIf { it.isNotBlank() } ?: BuildConfig.API_BASE
        set(value) = sp.edit { putString("api_base", value.trim().trimEnd('/')) }

    var token: String?
        get() = sp.getString("device_token", null)
        set(value) = sp.edit { if (value == null) remove("device_token") else putString("device_token", value) }

    /** Set once the built-in family code has been turned down, so we ask for the new one. */
    var builtInCodeRejected: Boolean
        get() = sp.getBoolean("built_in_code_rejected", false)
        set(value) = sp.edit { putBoolean("built_in_code_rejected", value) }

    var deviceName: String
        get() = sp.getString("device_name", null) ?: defaultDeviceName()
        set(value) = sp.edit { putString("device_name", value.trim()) }

    private fun defaultDeviceName(): String {
        val maker = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
        val model = Build.MODEL
        return if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model"
    }
}
