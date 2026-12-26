package com.personal.tbrowser

import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.slider.Slider
import kotlinx.coroutines.launch

/** Settings for Vietnamese subtitles and voice-over: switches, speech model, voices, volume and speed. */
class DubSheet(private val activity: AppCompatActivity, private val dubber: Dubber) {
    private val sheet = BottomSheetDialog(activity)
    private val box = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(14), 0, dp(14), dp(20))
    }

    private fun dp(v: Int) = (v * activity.resources.displayMetrics.density).toInt()
    private fun color(id: Int) = ContextCompat.getColor(activity, id)

    fun show() {
        build()
        sheet.setContentView(ScrollView(activity).apply { addView(box) })
        sheet.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        sheet.behavior.skipCollapsed = true
        sheet.show()
    }

    private fun build() {
        box.removeAllViews()
        box.addView(View(activity).apply { setBackgroundResource(R.drawable.handle) }, LinearLayout.LayoutParams(dp(36), dp(4)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            topMargin = dp(10)
            bottomMargin = dp(16)
        })
        box.addView(text("Phụ đề & lồng tiếng Việt", 21f, R.color.bar_fg, bold = true).apply { setPadding(dp(6), 0, 0, dp(2)) })
        box.addView(
            text(
                "Video nước ngoài trên mọi trang web: lấy phụ đề có sẵn, hoặc để AI tự nghe lời thoại, rồi dịch sang tiếng Việt. " +
                    "Dùng 2 nút trên video: CC để chỉ hiện phụ đề, nút lồng tiếng để đọc to, hoặc bật cả hai. " +
                    "Lần đầu sẽ hiện % tiến trình rồi mới phát để chữ và giọng khớp; lần sau mở lại là có ngay.",
                13f, R.color.bar_dim,
            ).apply { setPadding(dp(6), 0, dp(6), dp(12)) },
        )

        card {
            addView(switchRow("Phụ đề tiếng Việt", "Hiện chữ tiếng Việt trên video · tự bật với video có sẵn phụ đề", DubSettings.subtitles) {
                DubSettings.switchSubtitles(it)
                dubber.applySettings()
            })
            addView(switchRow("Lồng tiếng Việt", dubber.lastResult ?: dubber.voiceLabel ?: "Đọc lời thoại bằng giọng Việt · tự bật với video có sẵn phụ đề", DubSettings.enabled) {
                DubSettings.switchOn(it)
                dubber.applySettings()
            })
        }

        section("AI tự nghe (video không có phụ đề)")
        card {
            setPadding(dp(16), dp(12), dp(16), dp(12))
            addView(text(
                if (SpeechModel.isInstalled()) "Đã cài · nghe tiếng Anh, Trung, Nhật, Hàn, Quảng Đông. Chạy offline trên máy."
                else "Nghe tiếng Anh, Trung, Nhật, Hàn, Quảng Đông ngay trên máy (offline). Tải một lần ${SpeechModel.SIZE_MB} MB.",
                13f, R.color.bar_dim,
            ))
            if (!SpeechModel.isInstalled()) {
                val button = pillButton(
                    if (SpeechModel.progress >= 0) "Đang tải… ${(SpeechModel.progress * 100).toInt()}%" else "Tải bộ AI nghe (${SpeechModel.SIZE_MB} MB)",
                    filled = true,
                ) {}
                button.setOnClickListener {
                    if (SpeechModel.progress >= 0) return@setOnClickListener
                    button.isEnabled = false
                    activity.lifecycleScope.launch {
                        val ticker = launch {
                            while (true) {
                                val p = SpeechModel.progress
                                button.text = if (p >= 0) "Đang tải… ${(p * 100).toInt()}%" else "Đang chuẩn bị…"
                                kotlinx.coroutines.delay(400)
                            }
                        }
                        val ok = SpeechModel.install()
                        ticker.cancel()
                        Downloads.toast(activity, if (ok) "Đã cài bộ AI nghe giọng nói" else "Tải thất bại, kiểm tra mạng rồi thử lại")
                        if (ok) dubber.retry()
                        if (sheet.isShowing) build()
                    }
                }
                addView(button, LinearLayout.LayoutParams(-1, dp(46)).apply { topMargin = dp(10) })
            }
        }

        box.addView(LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(10), 0, dp(4))
            addView(pillButton("Nghe thử", filled = true) { dubber.testVoice() }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(6) })
            addView(pillButton("Tạo lại", filled = false) {
                dubber.retry()
                sheet.dismiss()
            }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(6) })
        })

        section("Giọng đọc chính")
        card {
            addView(voiceRow("Giọng của máy", "Google TTS · cần cài giọng Tiếng Việt", null, DubSettings.voiceId == OfflineVoices.SYSTEM) {
                DubSettings.changeVoice(OfflineVoices.SYSTEM)
                dubber.onVoiceChanged()
                build()
            })
            OfflineVoices.voices.forEach { voice ->
                addView(voiceRow(voice.name, voice.description, badge(voice), DubSettings.voiceId == voice.id) {
                    DubSettings.changeVoice(voice.id)
                    dubber.onVoiceChanged()
                    build()
                })
            }
        }
        box.addView(pillButton("+  Tải thêm giọng miễn phí", filled = false) { showCatalog() }, LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(10) })

        section("Nhân vật nam / nữ")
        card {
            addView(switchRow(
                "Nhận diện giọng nam / nữ",
                "Người nam nói thì đọc bằng giọng nam bên dưới, người nữ nói thì đọc bằng giọng chính",
                DubSettings.genderAware,
            ) {
                DubSettings.switchGender(it)
                dubber.onVoiceChanged(testMale = it)
                build()
            })
            if (DubSettings.genderAware) {
                OfflineVoices.voices.filter { it.id != DubSettings.voiceId }.forEach { voice ->
                    addView(voiceRow(voice.name, voice.description, badge(voice), DubSettings.maleVoiceId == voice.id) {
                        DubSettings.changeMaleVoice(voice.id)
                        dubber.onVoiceChanged(testMale = true)
                        build()
                    })
                }
            }
        }

        section("Âm thanh")
        card {
            setPadding(dp(16), dp(10), dp(16), dp(10))
            addView(sliderRow("Âm lượng giọng gốc khi lồng tiếng", DubSettings.originalVolume, 0f, 1f, { "${(it * 100).toInt()}%" }) {
                DubSettings.changeOriginalVolume(it)
            })
            addView(sliderRow("Tốc độ đọc", DubSettings.voiceRate, 0.7f, 1.6f, { String.format(java.util.Locale.US, "%.1f×", it) }) {
                DubSettings.changeVoiceRate(it)
            })
        }
    }

    private fun badge(voice: OfflineVoices.Voice) =
        if (OfflineVoices.isReady(voice)) "Offline" else "${OfflineVoices.downloadMb(voice)} MB"

    private fun showCatalog() {
        Downloads.toast(activity, "Đang tải danh sách giọng…")
        activity.lifecycleScope.launch {
            OfflineVoices.loadCatalog()
            val list = OfflineVoices.catalog.orEmpty()
            if (list.isEmpty()) {
                Downloads.toast(activity, OfflineVoices.catalogError ?: "Không tải được danh sách giọng")
                return@launch
            }
            val installed = OfflineVoices.installedKeys()
            val labels = list.map { (if (it.key in installed) "✓ " else "") + it.name + " — " + it.description }
            MaterialAlertDialogBuilder(activity)
                .setTitle("Giọng miễn phí (Piper)")
                .setItems(labels.toTypedArray()) { _, which -> install(list[which]) }
                .setNegativeButton("Đóng", null)
                .show()
        }
    }

    private fun install(entry: OfflineVoices.CatalogVoice) {
        Downloads.toast(activity, "Đang tải giọng ${entry.name} (~${entry.sizeMb} MB)…")
        activity.lifecycleScope.launch {
            val added = runCatching { OfflineVoices.installCatalog(entry) }.getOrNull().orEmpty()
            val voice = added.firstOrNull()
            if (voice == null) {
                Downloads.toast(activity, "Không tải được giọng ${entry.name}")
                return@launch
            }
            MaterialAlertDialogBuilder(activity)
                .setTitle("Đã thêm giọng ${voice.name}")
                .setItems(arrayOf("Dùng làm giọng chính", "Dùng cho nhân vật nam", "Để sau")) { _, which ->
                    when (which) {
                        0 -> {
                            DubSettings.changeVoice(voice.id)
                            dubber.onVoiceChanged()
                        }
                        1 -> {
                            DubSettings.changeMaleVoice(voice.id)
                            DubSettings.switchGender(true)
                            dubber.onVoiceChanged(testMale = true)
                        }
                    }
                    build()
                }
                .show()
        }
    }

    // ------------------------------------------------------------------ small views

    private fun text(value: String, size: Float, colorId: Int, bold: Boolean = false) = TextView(activity).apply {
        text = value
        textSize = size
        setTextColor(color(colorId))
        if (bold) paint.isFakeBoldText = true
    }

    private fun section(title: String) {
        box.addView(text(title, 13.5f, R.color.accent, bold = true).apply { setPadding(dp(8), dp(20), 0, dp(8)) })
    }

    private fun card(fill: LinearLayout.() -> Unit) {
        box.addView(LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.card_bg)
            setPadding(0, dp(4), 0, dp(4))
            fill()
        }, LinearLayout.LayoutParams(-1, -2))
    }

    private fun pillButton(label: String, filled: Boolean, onClick: () -> Unit) = MaterialButton(activity).apply {
        text = label
        isAllCaps = false
        cornerRadius = dp(24)
        insetTop = 0
        insetBottom = 0
        if (filled) {
            backgroundTintList = android.content.res.ColorStateList.valueOf(color(R.color.accent))
            setTextColor(0xFFFFFFFF.toInt())
        } else {
            backgroundTintList = android.content.res.ColorStateList.valueOf(color(R.color.field_bg))
            setTextColor(color(R.color.bar_fg))
        }
        setOnClickListener { onClick() }
    }

    private fun switchRow(title: String, subtitle: String?, checked: Boolean, onChange: (Boolean) -> Unit) =
        LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(60)
            setPadding(dp(16), dp(8), dp(12), dp(8))
            setBackgroundResource(R.drawable.ripple_tile)
            val texts = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(text(title, 15f, R.color.bar_fg))
                if (!subtitle.isNullOrBlank()) addView(text(subtitle, 12.5f, R.color.bar_dim).apply { setPadding(0, dp(2), dp(8), 0) })
            }
            addView(texts, LinearLayout.LayoutParams(0, -2, 1f))
            val toggle = MaterialSwitch(context).apply {
                isChecked = checked
                setOnCheckedChangeListener { _, on -> onChange(on) }
            }
            addView(toggle)
            setOnClickListener { toggle.toggle() }
        }

    private fun voiceRow(name: String, description: String, badge: String?, selected: Boolean, onClick: () -> Unit) =
        LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(56)
            setPadding(dp(6), dp(4), dp(14), dp(4))
            setBackgroundResource(R.drawable.ripple_tile)
            addView(RadioButton(context).apply {
                isChecked = selected
                buttonTintList = android.content.res.ColorStateList.valueOf(color(if (selected) R.color.accent else R.color.bar_dim))
                isClickable = false
            })
            val texts = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(text(name, 15f, R.color.bar_fg, bold = selected))
                addView(text(description, 12.5f, R.color.bar_dim))
            }
            addView(texts, LinearLayout.LayoutParams(0, -2, 1f))
            if (badge != null) {
                addView(text(badge, 11.5f, if (badge == "Offline") R.color.accent else R.color.bar_dim).apply {
                    setBackgroundResource(R.drawable.badge_bg)
                    setPadding(dp(8), dp(3), dp(8), dp(3))
                })
            }
            setOnClickListener { onClick() }
        }

    private fun sliderRow(title: String, value: Float, from: Float, to: Float, label: (Float) -> String, onChange: (Float) -> Unit) =
        LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val head = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(text(title, 14.5f, R.color.bar_fg), LinearLayout.LayoutParams(0, -2, 1f))
            }
            val valueText = text(label(value), 14f, R.color.accent, bold = true)
            head.addView(valueText)
            addView(head)
            addView(Slider(context).apply {
                valueFrom = from
                valueTo = to
                this.value = value.coerceIn(from, to)
                trackActiveTintList = android.content.res.ColorStateList.valueOf(color(R.color.accent))
                thumbTintList = android.content.res.ColorStateList.valueOf(color(R.color.accent))
                setLabelFormatter { label(it) }
                addOnChangeListener { _, v, fromUser ->
                    valueText.text = label(v)
                    if (fromUser) onChange(v)
                }
            })
        }
}
