package com.tvstream.app

import android.content.Intent
import android.os.Bundle
import androidx.fragment.app.FragmentActivity

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Prefs(this).token == null) {
            startActivity(Intent(this, SetupActivity::class.java))
            finish()
            return
        }
        setContentView(R.layout.activity_main)
        if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction()
                .replace(R.id.main_browse_fragment, LibraryFragment())
                .commit()
        }
    }

    /** The server no longer knows this TV (removed on the admin page), or the person disconnected it. */
    fun signOut() {
        Prefs(this).token = null
        startActivity(Intent(this, SetupActivity::class.java))
        finish()
    }
}
