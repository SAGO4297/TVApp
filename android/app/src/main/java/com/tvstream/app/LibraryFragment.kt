package com.tvstream.app

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import androidx.core.content.ContextCompat
import androidx.leanback.app.BrowseSupportFragment
import androidx.leanback.widget.ArrayObjectAdapter
import androidx.leanback.widget.HeaderItem
import androidx.leanback.widget.ListRow
import androidx.leanback.widget.ListRowPresenter
import androidx.leanback.widget.OnItemViewClickedListener
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

/** The library: "Continue watching", "All titles" and a settings row, moved through with the D-pad. */
class LibraryFragment : BrowseSupportFragment() {
    private val prefs by lazy { Prefs(requireContext()) }
    private val api by lazy { Api(prefs) }
    private val rows = ArrayObjectAdapter(ListRowPresenter())
    private var shown: List<Title>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = getString(R.string.app_name)
        headersState = HEADERS_DISABLED
        brandColor = ContextCompat.getColor(requireContext(), R.color.brand)
        adapter = rows
        onItemViewClickedListener = OnItemViewClickedListener { _, item, _, _ ->
            when (item) {
                is Title -> play(item)
                is Action -> onAction(item)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        load() // also refreshes resume points after watching
    }

    private fun load() {
        viewLifecycleOwnerLiveData.value ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            try {
                val titles = api.listTitles()
                if (titles != shown) render(titles)
            } catch (e: ApiException) {
                if (e.status == 401) {
                    (activity as? MainActivity)?.signOut()
                } else {
                    shown = null
                    rows.clear()
                    val msg = if (e.status == 0) "Cannot reach the server: ${e.message}" else e.message ?: "Error"
                    rows.add(actionRow(msg, listOf(Action(ACTION_REFRESH, getString(R.string.action_retry)))))
                    rows.add(settingsRow())
                }
            }
        }
    }

    private fun render(titles: List<Title>) {
        shown = titles
        rows.clear()
        val continueWatching = titles.filter { it.inProgress }
        if (continueWatching.isNotEmpty()) rows.add(titleRow(getString(R.string.row_continue), continueWatching))
        if (titles.isEmpty()) {
            rows.add(actionRow(getString(R.string.empty_library), listOf(Action(ACTION_REFRESH, getString(R.string.action_refresh)))))
        } else {
            rows.add(titleRow(getString(R.string.row_all), titles))
        }
        rows.add(settingsRow())
    }

    private fun titleRow(name: String, titles: List<Title>): ListRow {
        val items = ArrayObjectAdapter(TitleCardPresenter())
        items.addAll(0, titles)
        return ListRow(HeaderItem(name), items)
    }

    private fun actionRow(name: String, actions: List<Action>): ListRow {
        val items = ArrayObjectAdapter(ActionPresenter())
        items.addAll(0, actions)
        return ListRow(HeaderItem(name), items)
    }

    private fun settingsRow() = actionRow(
        getString(R.string.row_settings),
        listOf(
            Action(ACTION_REFRESH, getString(R.string.action_refresh)),
            Action(ACTION_DISCONNECT, getString(R.string.action_disconnect)),
        ),
    )

    private fun onAction(action: Action) {
        when (action.id) {
            ACTION_REFRESH -> { shown = null; load() }
            ACTION_DISCONNECT -> AlertDialog.Builder(requireContext())
                .setMessage(R.string.disconnect_confirm)
                .setPositiveButton(R.string.disconnect) { _, _ -> (activity as? MainActivity)?.signOut() }
                .setNegativeButton(R.string.cancel, null)
                .show()
        }
    }

    private fun play(title: Title) {
        if (!title.inProgress) return startPlayer(title, 0)
        AlertDialog.Builder(requireContext())
            .setTitle(getString(R.string.resume_title, title.title))
            .setItems(
                arrayOf(getString(R.string.resume_from, formatTime(title.resumeAt)), getString(R.string.start_over)),
            ) { _, which -> startPlayer(title, if (which == 0) title.resumeAt else 0) }
            .show()
    }

    private fun startPlayer(title: Title, startAt: Int) {
        startActivity(
            Intent(requireContext(), PlayerActivity::class.java)
                .putExtra(PlayerActivity.EXTRA_ID, title.id)
                .putExtra(PlayerActivity.EXTRA_START_SECONDS, startAt),
        )
    }

    companion object {
        private const val ACTION_REFRESH = 1
        private const val ACTION_DISCONNECT = 2
    }
}
