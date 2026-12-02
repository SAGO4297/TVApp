package com.tvstream.app

import android.graphics.drawable.ColorDrawable
import android.view.Gravity
import android.view.ViewGroup
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.leanback.widget.ImageCardView
import androidx.leanback.widget.Presenter
import coil.load

/** A poster card: picture, title, and the year or where you stopped. */
class TitleCardPresenter : Presenter() {
    override fun onCreateViewHolder(parent: ViewGroup): ViewHolder {
        val card = ImageCardView(parent.context).apply {
            isFocusable = true
            isFocusableInTouchMode = true
            setMainImageDimensions(CARD_WIDTH, CARD_HEIGHT)
            setInfoAreaBackgroundColor(ContextCompat.getColor(context, R.color.card))
        }
        return ViewHolder(card)
    }

    override fun onBindViewHolder(viewHolder: ViewHolder, item: Any?) {
        val title = item as Title
        val card = viewHolder.view as ImageCardView
        card.titleText = title.title
        card.contentText = when {
            title.inProgress -> card.context.getString(R.string.resume_from, formatTime(title.resumeAt))
            title.year != null -> title.year.toString()
            else -> ""
        }
        val placeholder = ColorDrawable(ContextCompat.getColor(card.context, R.color.card))
        if (title.posterUrl != null) {
            card.mainImageView?.load(title.posterUrl) {
                crossfade(true)
                placeholder(placeholder)
                error(placeholder)
            }
        } else {
            card.mainImage = placeholder
        }
    }

    override fun onUnbindViewHolder(viewHolder: ViewHolder) {
        val card = viewHolder.view as ImageCardView
        card.badgeImage = null
        card.mainImage = null
    }

    companion object {
        const val CARD_WIDTH = 220
        const val CARD_HEIGHT = 330
    }
}

/** Simple text tiles for Refresh, Disconnect and messages. */
data class Action(val id: Int, val label: String)

class ActionPresenter : Presenter() {
    override fun onCreateViewHolder(parent: ViewGroup): ViewHolder {
        val ctx = parent.context
        val view = TextView(ctx).apply {
            layoutParams = ViewGroup.LayoutParams(420, 160)
            isFocusable = true
            isFocusableInTouchMode = true
            gravity = Gravity.CENTER
            textSize = 20f
            setPadding(24, 0, 24, 0)
            setTextColor(ContextCompat.getColor(ctx, R.color.text))
            setBackgroundColor(ContextCompat.getColor(ctx, R.color.card))
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(ContextCompat.getColor(ctx, if (hasFocus) R.color.card_focused else R.color.card))
            }
        }
        return ViewHolder(view)
    }

    override fun onBindViewHolder(viewHolder: ViewHolder, item: Any?) {
        (viewHolder.view as TextView).text = (item as Action).label
    }

    override fun onUnbindViewHolder(viewHolder: ViewHolder) = Unit
}
