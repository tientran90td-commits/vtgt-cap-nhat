"""
Đặt cấu hình mặc định tiếng Việt cho bản Luna AI + TikFinity.
Chạy:  python cau-hinh-viet.py <đường-dẫn-config.json>
Chỉ đổi những mục cần cho tiếng Việt / TikFinity / Gemini; các mục khác giữ nguyên của Luna AI.
Không ghi khóa API nào: người dùng tự dán khóa Gemini trong trang cài đặt.
"""

import json
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

path = sys.argv[1] if len(sys.argv) > 1 else "config.json"
with open(path, encoding="utf-8") as f:
    c = json.load(f)


def need(key):
    if key not in c:
        raise SystemExit(f"config.json thiếu mục {key!r} - bản Luna AI gốc đã đổi cấu trúc")
    return c[key]


# --- nguồn bình luận: TikFinity ---
c["platform"] = "tikfinity"
c["room_display_id"] = ""
c["tikfinity"] = {"url": "ws://127.0.0.1:21213/"}

# --- não AI: Gemini qua cổng tương thích OpenAI (gói miễn phí của Google AI Studio) ---
c["chat_type"] = "chatgpt"
need("openai")
c["openai"]["api"] = "https://generativelanguage.googleapis.com/v1beta/openai/"
c["openai"]["api_key"] = [""]
gpt = need("chatgpt")
gpt["model"] = "gemini-3.8-flash"
gpt["max_tokens"] = 300
gpt["stream"] = True
gpt["preset"] = (
    "Bạn là một MC ảo dễ thương đang livestream trên TikTok, nói chuyện với người xem Việt Nam. "
    "Luôn trả lời bằng tiếng Việt, ngắn gọn 1-2 câu, vui vẻ, lịch sự, tự nhiên như nói. "
    "Không dùng biểu tượng cảm xúc, không dùng ký hiệu markdown. "
    "Không bàn chuyện chính trị, tôn giáo, nội dung người lớn hay nhạy cảm. "
    "Không xin quà, không hứa hẹn phần thưởng."
)
c["before_prompt"] = "Trả lời ngắn gọn bằng tiếng Việt: "
c["after_prompt"] = ""
c["need_lang"] = "none"
if isinstance(c.get("gemini"), dict):
    c["gemini"]["http_proxy"] = ""
    c["gemini"]["https_proxy"] = ""

# --- giọng nói: Edge-TTS tiếng Việt (miễn phí) ---
c["audio_synthesis_type"] = "edge-tts"
tts = need("edge-tts")
tts["voice"] = "vi-VN-HoaiMyNeural"
tts["proxy"] = ""

# --- đọc bình luận & cảm ơn bằng tiếng Việt ---
rc = need("read_comment")
rc["read_username_copywriting"] = ["{username} nói:", "{username} hỏi:"]

th = need("thanks")
th["entrance_copy"] = [
    "Chào {username} nha",
    "{username} vào rồi kìa, chào bạn",
    "Chào mừng {username} đến với LIVE",
]
th["gift_copy"] = [
    "Cảm ơn {username} đã tặng {gift_name} nha",
    "Cảm ơn {username} vì {gift_num} {gift_name}, thương lắm",
]
th["follow_copy"] = [
    "Cảm ơn {username} đã theo dõi nha",
    "{username} vừa theo dõi, cảm ơn bạn nhiều",
]

flt = need("filter")
flt["username_convert_digits_to_chinese"] = False

rt = c.get("reply_template")
if isinstance(rt, dict):
    rt["copywriting"] = ["Trả lời {username}: {data}", "{username} ơi, {data}"]
ct = c.get("comment_template")
if isinstance(ct, dict):
    ct["copywriting"] = "{username} nói: {comment}"

talk = c.get("talk")
if isinstance(talk, dict):
    talk["username"] = "Chủ nhân"
    if isinstance(talk.get("google"), dict):
        talk["google"]["tgt_lang"] = "vi-VN"

web = need("webui")
web["title"] = "Luna AI - TikFinity"

with open(path, "w", encoding="utf-8") as f:
    json.dump(c, f, ensure_ascii=False, indent=2)
print("Đã đặt cấu hình tiếng Việt + TikFinity + Gemini:", path)
