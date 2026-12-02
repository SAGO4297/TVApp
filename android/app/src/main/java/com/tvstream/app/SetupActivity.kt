package com.tvstream.app

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * First launch. With a family code built into the app this connects on its own and the
 * person never sees a form. Otherwise they type the code once. Pairing (code confirmed
 * on the admin page) stays available as a fallback.
 */
class SetupActivity : FragmentActivity() {
    private val prefs by lazy { Prefs(this) }
    private val api by lazy { Api(prefs) }

    private lateinit var message: TextView
    private lateinit var form: LinearLayout
    private lateinit var server: EditText
    private lateinit var code: EditText
    private lateinit var deviceName: EditText
    private lateinit var connect: Button
    private lateinit var usePairing: Button
    private lateinit var pairCode: TextView
    private lateinit var progress: ProgressBar
    private var job: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_setup)
        message = findViewById(R.id.message)
        form = findViewById(R.id.form)
        server = findViewById(R.id.server)
        code = findViewById(R.id.code)
        deviceName = findViewById(R.id.device_name)
        connect = findViewById(R.id.connect)
        usePairing = findViewById(R.id.use_pairing)
        pairCode = findViewById(R.id.pair_code)
        progress = findViewById(R.id.progress)

        // Only ask for the server when none is built in.
        server.visibility = if (BuildConfig.API_BASE.isBlank()) View.VISIBLE else View.GONE
        server.setText(prefs.apiBase)
        deviceName.setText(prefs.deviceName)

        connect.setOnClickListener { join(code.text.toString()) }
        usePairing.setOnClickListener { startPairing() }

        val builtIn = BuildConfig.FAMILY_CODE
        if (builtIn.isNotBlank() && !prefs.builtInCodeRejected && prefs.apiBase.isNotBlank()) {
            join(builtIn, automatic = true)
        } else {
            showForm(null)
        }
    }

    private fun showForm(error: String?) {
        progress.visibility = View.GONE
        pairCode.visibility = View.GONE
        form.visibility = View.VISIBLE
        if (error != null) showMessage(error, isError = true) else showMessage(getString(R.string.setup_intro), false)
        (if (code.text.isEmpty()) code else connect).requestFocus()
    }

    private fun showMessage(text: String, isError: Boolean) {
        message.text = text
        message.setTextColor(ContextCompat.getColor(this, if (isError) R.color.error else R.color.muted))
    }

    private fun saveFormFields() {
        if (server.visibility == View.VISIBLE) prefs.apiBase = server.text.toString()
        deviceName.text.toString().takeIf { it.isNotBlank() }?.let { prefs.deviceName = it }
    }

    private fun join(rawCode: String, automatic: Boolean = false) {
        if (!automatic) saveFormFields()
        if (prefs.apiBase.isBlank()) return showForm("Enter the server address first.")
        if (rawCode.isBlank()) return showForm("Enter the family code.")
        job?.cancel()
        form.visibility = View.GONE
        pairCode.visibility = View.GONE
        progress.visibility = View.VISIBLE
        showMessage(getString(R.string.connecting), false)
        job = lifecycleScope.launch {
            try {
                val token = api.joinWithFamilyCode(rawCode, prefs.deviceName)
                done(token)
            } catch (e: ApiException) {
                if (automatic && e.status == 401) {
                    prefs.builtInCodeRejected = true
                    showForm("The family code has changed. Enter the new one.")
                } else {
                    if (automatic) code.setText(rawCode)
                    showForm(
                        when (e.status) {
                            0 -> "Cannot reach the server (${e.message}). Check the internet connection and try again."
                            else -> e.message ?: "Something went wrong"
                        },
                    )
                }
            }
        }
    }

    private fun startPairing() {
        saveFormFields()
        if (prefs.apiBase.isBlank()) return showForm("Enter the server address first.")
        job?.cancel()
        form.visibility = View.GONE
        progress.visibility = View.VISIBLE
        showMessage(getString(R.string.connecting), false)
        job = lifecycleScope.launch {
            while (true) {
                try {
                    val p = api.startPairing(prefs.deviceName)
                    progress.visibility = View.GONE
                    pairCode.visibility = View.VISIBLE
                    pairCode.text = p.code
                    showMessage(getString(R.string.pair_instructions, p.verifyUrl), false)
                    val deadline = System.currentTimeMillis() + p.expiresIn * 1000L
                    while (System.currentTimeMillis() < deadline) {
                        delay(p.interval * 1000L)
                        val token = api.pollPairing(p.pollToken)
                        if (token != null) return@launch done(token)
                    }
                } catch (e: ApiException) {
                    if (e.status != 410) return@launch showForm("Pairing failed: ${e.message}")
                }
                // Code expired: loop round for a fresh one.
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // Back from the pairing screen returns to the form instead of closing the app.
        if (pairCode.visibility == View.VISIBLE) {
            job?.cancel()
            showForm(null)
        } else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    private fun done(token: String) {
        prefs.token = token
        prefs.builtInCodeRejected = false
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }
}
