package com.tensei.ytxtube

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CloudDownload
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.RecordVoiceOver
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.Timer
import androidx.compose.material.icons.rounded.VolumeDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DubSheet(player: PlayerState, onDismiss: () -> Unit) {
    val c = MaterialTheme.colorScheme
    var original by remember { mutableFloatStateOf(DubSettings.originalVolume) }
    var rate by remember { mutableFloatStateOf(DubSettings.voiceRate) }
    var lead by remember { mutableIntStateOf(DubSettings.leadMs) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = c.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
        ) {
            Text(
                I18n.t("dub_title", "Lồng tiếng Việt (AI)"),
                fontFamily = RoundedHeavy,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 18.sp,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                I18n.t(
                    "dub_explain",
                    "Khi mở video nước ngoài, AI sẽ nhận diện giọng nói, dịch sang tiếng Việt rồi đọc lồng tiếng. " +
                        "Video sẽ dừng vài giây lúc đầu để chuẩn bị.",
                ),
                color = c.onSurfaceVariant,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
            Spacer(Modifier.height(14.dp))

            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(c.surfaceContainerHigh.copy(alpha = 0.6f))
                    .padding(start = 14.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Rounded.RecordVoiceOver, null, tint = c.primary, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(12.dp))
                Text(
                    I18n.t("dub_switch", "Bật lồng tiếng Việt"),
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.5.sp,
                    modifier = Modifier.weight(1f),
                )
                Switch(checked = DubSettings.enabled, onCheckedChange = { DubSettings.switchOn(it) })
            }

            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    player.dub.voiceLabel?.let { I18n.t("dub_voice", "Giọng đọc") + ": " + it }
                        ?: I18n.t("dub_voice_hint", "Bấm Nghe thử để kiểm tra giọng đọc tiếng Việt"),
                    color = c.onSurfaceVariant,
                    fontSize = 12.5.sp,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    I18n.t("dub_test", "Nghe thử"),
                    color = c.onSecondaryContainer,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(c.secondaryContainer)
                        .clickable { player.dub.testVoice() }
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                )
            }

            Spacer(Modifier.height(10.dp))
            VoicePicker(player)

            Spacer(Modifier.height(14.dp))
            GenderVoices(player)

            Spacer(Modifier.height(18.dp))
            SliderRow(
                icon = { Icon(Icons.Rounded.VolumeDown, null, tint = c.onSurfaceVariant, modifier = Modifier.size(20.dp)) },
                title = I18n.t("dub_original_volume", "Âm lượng giọng gốc khi lồng tiếng"),
                value = "${(original * 100).roundToInt()}%",
            )
            Slider(
                value = original,
                onValueChange = { original = it },
                onValueChangeFinished = { DubSettings.changeOriginalVolume(original) },
                valueRange = 0f..1f,
                steps = 19,
            )

            Spacer(Modifier.height(8.dp))
            SliderRow(
                icon = { Icon(Icons.Rounded.Timer, null, tint = c.onSurfaceVariant, modifier = Modifier.size(20.dp)) },
                title = I18n.t("dub_lead", "Căn thời gian giọng đọc"),
                value = when {
                    lead > 0 -> I18n.t("dub_earlier", "Sớm") + " " + String.format(java.util.Locale.US, "%.2f s", lead / 1000f)
                    lead < 0 -> I18n.t("dub_later", "Muộn") + " " + String.format(java.util.Locale.US, "%.2f s", -lead / 1000f)
                    else -> I18n.t("dub_on_time", "Đúng giờ")
                },
            )
            Slider(
                value = lead.toFloat(),
                onValueChange = { lead = ((it / 250f).roundToInt() * 250) },
                onValueChangeFinished = { DubSettings.changeLead(lead) },
                valueRange = -2_000f..2_000f,
                steps = 15,
            )
            player.dub.timing?.let {
                Text(it, color = c.onSurfaceVariant, fontSize = 11.5.sp)
            }

            Spacer(Modifier.height(8.dp))
            SliderRow(
                icon = { Icon(Icons.Rounded.Speed, null, tint = c.onSurfaceVariant, modifier = Modifier.size(20.dp)) },
                title = I18n.t("dub_voice_rate", "Tốc độ giọng đọc"),
                value = "${(rate * 10).roundToInt() / 10f}×",
            )
            Slider(
                value = rate,
                onValueChange = { rate = it },
                onValueChangeFinished = { DubSettings.changeVoiceRate(rate) },
                valueRange = 0.7f..1.6f,
                steps = 8,
            )

            (player.dub.status ?: player.dub.lastResult)?.let {
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(it, color = c.primary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    if (DubSettings.enabled && !player.dub.active) {
                        Text(
                            I18n.t("dub_retry", "Thử lại"),
                            color = c.onPrimary,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .background(c.primary)
                                .clickable { player.dub.retry() }
                                .padding(horizontal = 14.dp, vertical = 6.dp),
                        )
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                I18n.t(
                    "dub_note",
                    "Cần video có phụ đề (kể cả phụ đề tự động). Giọng đọc dùng bộ chuyển văn bản thành giọng nói " +
                        "tiếng Việt của máy; lần đầu có thể phải tải gói giọng/gói dịch.",
                ),
                color = c.onSurfaceVariant,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
        }
    }
}

@Composable
private fun SliderRow(icon: @Composable () -> Unit, title: String, value: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        icon()
        Spacer(Modifier.width(10.dp))
        Text(title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Text(value, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = MaterialTheme.colorScheme.primary)
    }
}

/** Small status pill drawn over the video while the voice-over is getting ready. */
@Composable
fun DubStatusPill(text: String, modifier: Modifier = Modifier) {
    Row(
        modifier
            .clip(RoundedCornerShape(50))
            .background(Color.Black.copy(alpha = 0.68f))
            .padding(horizontal = 14.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.RecordVoiceOver, null, tint = Color(0xFFFF5A5F), modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(text, color = Color.White, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

/** Phone voice + the free offline voices (downloaded on first pick). */
@Composable
private fun VoicePicker(player: PlayerState) {
    val c = MaterialTheme.colorScheme
    @Suppress("UNUSED_VARIABLE") val refresh = OfflineVoices.installedVersion
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(c.surfaceContainerHigh.copy(alpha = 0.45f))
            .padding(vertical = 4.dp),
    ) {
        VoiceRow(
            name = I18n.t("dub_system_voice", "Giọng của máy"),
            description = I18n.t("dub_system_voice_desc", "Google TTS · cần cài giọng Tiếng Việt"),
            badge = null,
            selected = DubSettings.voiceId == OfflineVoices.SYSTEM,
        ) {
            DubSettings.changeVoice(OfflineVoices.SYSTEM)
            player.dub.onVoiceChanged()
        }
        OfflineVoices.voices.forEach { voice ->
            val downloading = voice.pack != null && OfflineVoices.downloading == voice.pack
            val badge = when {
                downloading -> "${(OfflineVoices.progress * 100).roundToInt()}%"
                OfflineVoices.isReady(voice) -> I18n.t("dub_offline", "Offline")
                else -> "${OfflineVoices.downloadMb(voice)} MB"
            }
            VoiceRow(
                name = voice.name,
                description = voice.description,
                badge = badge,
                selected = DubSettings.voiceId == voice.id,
                onDelete = if (OfflineVoices.isCustom(voice)) {
                    {
                        if (DubSettings.voiceId == voice.id) DubSettings.changeVoice(OfflineVoices.SYSTEM)
                        OfflineVoices.deleteCustom(voice)
                        player.dub.onVoiceChanged()
                    }
                } else null,
            ) {
                DubSettings.changeVoice(voice.id)
                player.dub.onVoiceChanged()
            }
        }

        // Import any Piper voice (.onnx + .onnx.json) the user has on the phone.
        val scope = rememberCoroutineScope()
        var importing by remember { mutableStateOf(false) }
        var importMessage by remember { mutableStateOf<String?>(null) }
        val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            importing = true
            importMessage = I18n.t("dub_importing", "Đang thêm giọng…")
            scope.launch {
                val result = runCatching { OfflineVoices.importVoice(uris) }
                importing = false
                result.onSuccess { added ->
                    importMessage = I18n.t("dub_import_done", "Đã thêm") + " ${added.size} " + I18n.t("dub_voices", "giọng")
                    added.firstOrNull()?.let {
                        DubSettings.changeVoice(it.id)
                        player.dub.onVoiceChanged()
                    }
                }.onFailure {
                    importMessage = I18n.t("dub_import_failed", "Không thêm được giọng") + ": " + (it.message ?: it.javaClass.simpleName)
                }
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(enabled = !importing) { picker.launch(arrayOf("*/*")) }
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Rounded.Add, null, tint = c.primary, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(I18n.t("dub_import", "Thêm giọng Piper từ file"), fontWeight = FontWeight.Bold, fontSize = 14.sp, color = c.primary)
                Text(
                    importMessage ?: I18n.t("dub_import_hint", "Chọn cùng lúc 2 file: model .onnx và .onnx.json"),
                    fontSize = 12.sp,
                    color = c.onSurfaceVariant,
                )
            }
        }

        FreeVoiceList(player)
    }
    Spacer(Modifier.height(4.dp))
    Text(
        I18n.t(
            "dub_voice_credit",
            "Giọng offline miễn phí: Piper/sherpa-onnx (Apache-2.0), dữ liệu VAIS-1000 (CC BY 4.0) và VIVOS (CC BY-NC-SA 4.0); " +
                "kho giọng cộng đồng NGHI-TTS (Apache-2.0) và congchualong/piper-voices (Apache-2.0). " +
                "Tải một lần, sau đó đọc không cần mạng.",
        ),
        color = c.onSurfaceVariant,
        fontSize = 11.sp,
        lineHeight = 15.sp,
    )
}

/** Free community Piper voices (NGHI-TTS, Hugging Face) downloadable with one tap. */
@Composable
private fun FreeVoiceList(player: PlayerState) {
    val c = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    @Suppress("UNUSED_VARIABLE") val refresh = OfflineVoices.installedVersion
    Row(
        Modifier
            .fillMaxWidth()
            .clickable { open = !open }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.CloudDownload, null, tint = c.primary, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(I18n.t("dub_free_voices", "Tải thêm giọng miễn phí"), fontWeight = FontWeight.Bold, fontSize = 14.sp, color = c.primary)
            Text(
                message ?: I18n.t("dub_free_voices_hint", "Ngọc Huyền, Mai Phương, Minh Quang, Lê Yến… · mã nguồn mở, khoảng 63 MB mỗi giọng"),
                fontSize = 12.sp,
                color = c.onSurfaceVariant,
            )
        }
        Icon(if (open) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null, tint = c.onSurfaceVariant)
    }
    if (!open) return
    LaunchedEffect(Unit) { if (OfflineVoices.catalog == null) OfflineVoices.loadCatalog() }
    val list = OfflineVoices.catalog
    OfflineVoices.catalogError?.let {
        Text(
            it,
            color = c.error,
            fontSize = 12.sp,
            modifier = Modifier
                .padding(horizontal = 16.dp, vertical = 4.dp)
                .clickable { scope.launch { OfflineVoices.loadCatalog() } },
        )
    }
    if (list == null) {
        Text(
            I18n.t("dub_free_loading", "Đang lấy danh sách giọng…"),
            color = c.onSurfaceVariant,
            fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )
        return
    }
    val installed = OfflineVoices.installedKeys()
    val busy = OfflineVoices.fetchingKey
    list.forEach { entry ->
        val have = entry.key in installed
        val loading = busy == entry.key
        Column(
            Modifier
                .fillMaxWidth()
                .clickable(enabled = busy == null) {
                    message = I18n.t("dub_free_downloading", "Đang tải") + " " + entry.name + "…"
                    scope.launch {
                        runCatching { OfflineVoices.installCatalog(entry) }
                            .onSuccess { added ->
                                message = I18n.t("dub_import_done", "Đã thêm") + " " + entry.name
                                added.firstOrNull()?.let {
                                    DubSettings.changeVoice(it.id)
                                    player.dub.onVoiceChanged()
                                }
                            }
                            .onFailure {
                                message = I18n.t("dub_import_failed", "Không thêm được giọng") + " " + entry.name + ": " +
                                    (it.message ?: it.javaClass.simpleName)
                            }
                    }
                }
                .padding(start = 48.dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(entry.name, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, color = c.onSurface)
                    Text(entry.description, fontSize = 11.5.sp, color = c.onSurfaceVariant)
                }
                Text(
                    when {
                        loading -> "${(OfflineVoices.progress * 100).roundToInt()}%"
                        have -> I18n.t("dub_free_have", "Đã tải")
                        else -> "${entry.sizeMb} MB"
                    },
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (have) c.primary else c.onSurfaceVariant,
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(c.surfaceContainerHighest)
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            if (loading) {
                Spacer(Modifier.height(6.dp))
                LinearProgressIndicator(progress = { OfflineVoices.progress }, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

/** Male and female speakers in one video read with different voices. */
@Composable
private fun GenderVoices(player: PlayerState) {
    val c = MaterialTheme.colorScheme
    @Suppress("UNUSED_VARIABLE") val refresh = OfflineVoices.installedVersion
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(c.surfaceContainerHigh.copy(alpha = 0.45f))
            .padding(vertical = 4.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 10.dp, top = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(I18n.t("dub_gender", "Nhận diện giọng nam / nữ"), fontWeight = FontWeight.Bold, fontSize = 14.sp, color = c.onSurface)
                Text(
                    I18n.t("dub_gender_desc", "Người nam nói thì đọc bằng giọng nam bên dưới, người nữ nói thì đọc bằng giọng đã chọn ở trên"),
                    fontSize = 12.sp,
                    color = c.onSurfaceVariant,
                )
            }
            Switch(checked = DubSettings.genderAware, onCheckedChange = {
                DubSettings.switchGender(it)
                player.dub.onVoiceChanged(testMale = it)
            })
        }
        if (DubSettings.genderAware) {
            Text(
                I18n.t("dub_male_voice", "Giọng cho nhân vật nam"),
                fontWeight = FontWeight.SemiBold,
                fontSize = 13.sp,
                color = c.primary,
                modifier = Modifier.padding(start = 16.dp, top = 10.dp, bottom = 2.dp),
            )
            OfflineVoices.voices.filter { it.id != DubSettings.voiceId }.forEach { voice ->
                val downloading = voice.pack != null && OfflineVoices.downloading == voice.pack
                val badge = when {
                    downloading -> "${(OfflineVoices.progress * 100).roundToInt()}%"
                    OfflineVoices.isReady(voice) -> I18n.t("dub_offline", "Offline")
                    else -> "${OfflineVoices.downloadMb(voice)} MB"
                }
                VoiceRow(
                    name = voice.name,
                    description = voice.description,
                    badge = badge,
                    selected = DubSettings.maleVoiceId == voice.id,
                ) {
                    DubSettings.changeMaleVoice(voice.id)
                    player.dub.onVoiceChanged(testMale = true)
                }
            }
        }
    }
}

@Composable
private fun VoiceRow(
    name: String,
    description: String,
    badge: String?,
    selected: Boolean,
    onDelete: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val c = MaterialTheme.colorScheme
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = onClick)
        Spacer(Modifier.width(4.dp))
        Column(Modifier.weight(1f)) {
            Text(name, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = c.onSurface)
            Text(description, fontSize = 12.sp, color = c.onSurfaceVariant)
        }
        if (onDelete != null) {
            Icon(
                Icons.Rounded.DeleteOutline,
                I18n.t("dub_delete", "Xoá"),
                tint = c.onSurfaceVariant,
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .clickable(onClick = onDelete)
                    .padding(6.dp)
                    .size(18.dp),
            )
        }
        if (badge != null) {
            Text(
                badge,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = c.onSurfaceVariant,
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(c.surfaceContainerHighest)
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            )
        }
    }
}
