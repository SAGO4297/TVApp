package com.tvstream.app

import android.app.AlertDialog
import android.os.Bundle
import android.view.KeyEvent
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Plays one title straight from R2 with ExoPlayer. Saves the position every 15 seconds and
 * when you leave, so the next launch (or the Samsung app) can resume.
 * Remote: OK shows the controls, left/right seek, play/pause and media keys work, Back exits.
 */
class PlayerActivity : FragmentActivity() {
    private val api by lazy { Api(Prefs(this)) }
    private lateinit var playerView: PlayerView
    private var player: ExoPlayer? = null
    private lateinit var titleId: String
    private var startPositionMs = 0L
    private var saveLoop: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_player)
        playerView = findViewById(R.id.player_view)
        titleId = intent.getStringExtra(EXTRA_ID) ?: return finish()
        startPositionMs = (savedInstanceState?.getLong(STATE_POSITION)
            ?: (intent.getIntExtra(EXTRA_START_SECONDS, 0) * 1000L))
    }

    override fun onStart() {
        super.onStart()
        if (::titleId.isInitialized) startPlayback()
    }

    override fun onStop() {
        super.onStop()
        player?.let {
            startPositionMs = it.currentPosition
            saveProgress(it)
        }
        releasePlayer()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putLong(STATE_POSITION, player?.currentPosition ?: startPositionMs)
    }

    private fun startPlayback() {
        lifecycleScope.launch {
            val info = try {
                api.play(titleId) // fresh signed link every time, so an old link never expires mid-film
            } catch (e: ApiException) {
                return@launch showError(e.message ?: "Error")
            }
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) || player != null) return@launch
            val p = ExoPlayer.Builder(this@PlayerActivity)
                .setSeekBackIncrementMs(10_000)
                .setSeekForwardIncrementMs(30_000)
                .build()
            player = p
            playerView.player = p
            p.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(state: Int) {
                    if (state == Player.STATE_ENDED) {
                        // Watched to the end: clear the resume point and go back to the library.
                        backgroundScope.launch { runCatching { api.saveProgress(titleId, 0, p.duration.takeIf { it > 0 }?.div(1000)) } }
                        startPositionMs = 0
                        finish()
                    }
                }

                override fun onPlayerError(error: PlaybackException) {
                    startPositionMs = p.currentPosition
                    showError(error.errorCodeName)
                }
            })
            p.setMediaItem(MediaItem.fromUri(info.url), startPositionMs)
            p.playWhenReady = true
            p.prepare()
            playerView.requestFocus()
            saveLoop = lifecycleScope.launch {
                while (isActive) {
                    delay(SAVE_EVERY_MS)
                    player?.takeIf { it.isPlaying }?.let { saveProgress(it) }
                }
            }
        }
    }

    private fun saveProgress(p: ExoPlayer) {
        val position = p.currentPosition / 1000
        val duration = p.duration.takeIf { it > 0 }?.div(1000)
        if (position <= 0 || p.playbackState == Player.STATE_ENDED) return
        // Runs outside the activity's scope so it still finishes when the screen closes.
        backgroundScope.launch { runCatching { api.saveProgress(titleId, position, duration) } }
    }

    private fun releasePlayer() {
        saveLoop?.cancel()
        saveLoop = null
        playerView.player = null
        player?.release()
        player = null
    }

    private fun showError(reason: String) {
        if (isFinishing) return
        releasePlayer()
        AlertDialog.Builder(this)
            .setMessage(getString(R.string.play_error, reason))
            .setPositiveButton(R.string.action_retry) { _, _ -> startPlayback() }
            .setNegativeButton(R.string.back) { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }

    // Send remote keys to the player first: OK shows the controls, media keys play and pause.
    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        playerView.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)

    companion object {
        const val EXTRA_ID = "title_id"
        const val EXTRA_START_SECONDS = "start_seconds"
        private const val STATE_POSITION = "position_ms"
        private const val SAVE_EVERY_MS = 15_000L
        private val backgroundScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}
