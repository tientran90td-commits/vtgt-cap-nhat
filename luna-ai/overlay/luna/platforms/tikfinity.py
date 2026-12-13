"""
TikFinity —— 通过 TikFinity Desktop 接收 TikTok LIVE 的弹幕 / 礼物 / 关注 / 进房 / 点赞。
NHẬN SỰ KIỆN TIKTOK LIVE QUA TIKFINITY (giống game Cờ Vua LIVE).

TikFinity Desktop tự kết nối TikTok LIVE rồi phát sự kiện qua WebSocket ws://127.0.0.1:21213/
dạng {"event": "chat" | "gift" | "like" | "follow" | "member" | "roomUser" ..., "data": {...}}.
Không cần ID TikTok, không cần proxy, không cần API key.

Địa chỉ có thể đổi bằng biến môi trường TIKFINITY_URL hoặc config.json:  "tikfinity": {"url": "ws://..."}
"""

import json
import os
import threading
import time
import traceback

from luna.infra.my_log import logger
import luna.infra.my_global as my_global

DEFAULT_URL = "ws://127.0.0.1:21213/"
# Combo quà (bấm liên tục) chưa báo kết thúc sau ngần này giây thì coi như đã xong.
GIFT_STREAK_TIMEOUT = 4.0


def _get_url(config):
    url = os.environ.get("TIKFINITY_URL", "").strip()
    if url:
        return url
    try:
        cfg = config.get("tikfinity")
        if isinstance(cfg, dict) and str(cfg.get("url", "")).strip():
            return str(cfg["url"]).strip()
    except Exception:
        pass
    return DEFAULT_URL


def _flat(data):
    """TikFinity để thông tin người dùng phẳng ngay trong data; một số bản để trong data.user."""
    if not isinstance(data, dict):
        return {}
    user = data.get("user")
    if isinstance(user, dict):
        merged = dict(user)
        merged.update({k: v for k, v in data.items() if k != "user"})
        return merged
    return data


def _name(d):
    return str(d.get("nickname") or d.get("uniqueId") or d.get("displayId") or "bạn").strip() or "bạn"


class TikFinityBridge:
    """Chuyển gói tin TikFinity thành dữ liệu Luna AI (my_handle.process_data)."""

    def __init__(self, config, my_handle, platform):
        self.config = config
        self.my_handle = my_handle
        self.platform = platform
        self.lock = threading.Lock()
        self.streaks = {}  # key -> {"d": data, "count": n, "at": time}
        self.seen = set()
        self.total = 0

    # ---------- sự kiện ----------
    def comment(self, d):
        content = str(d.get("comment") or d.get("content") or "").strip()
        if not content:
            return
        username = _name(d)
        my_global.idle_time_auto_clear(self.config, "comment")
        logger.info(f"[📧 Bình luận TikTok] [{username}]: {content}")
        my_global.add_username_to_last_username_list(username)
        self.my_handle.process_data({"platform": self.platform, "username": username, "content": content}, "comment")

    def entrance(self, d):
        username = _name(d)
        my_global.idle_time_auto_clear(self.config, "entrance")
        logger.info(f"[🚹🚺 Vào phòng] {username}")
        my_global.add_username_to_last_username_list(username)
        self.my_handle.process_data(
            {"platform": self.platform, "username": username, "content": "vào phòng LIVE"}, "entrance"
        )

    def follow(self, d):
        username = _name(d)
        my_global.idle_time_auto_clear(self.config, "follow")
        logger.info(f"[➕ Theo dõi] {username}")
        self.my_handle.process_data({"platform": self.platform, "username": username}, "follow")

    def room_user(self, d):
        try:
            n = int(d.get("viewerCount") or d.get("viewer_count") or 0)
        except (TypeError, ValueError):
            return
        my_global.last_liveroom_data = {
            "OnlineUserCount": n,
            "OnlineUserCountStr": str(n),
            "Content": f"Đang xem: {n}",
        }

    def gift(self, d):
        name = str(d.get("giftName") or (d.get("gift") or {}).get("name") or f"quà #{d.get('giftId', '')}")
        try:
            count = max(1, int(d.get("repeatCount") or 1))
        except (TypeError, ValueError):
            count = 1
        streakable = str(d.get("giftType", "")) == "1"
        ended = bool(d.get("repeatEnd"))
        if not streakable or ended:
            key = self._key(d, name)
            with self.lock:
                self.streaks.pop(key, None)
            self._send_gift(d, name, count)
            return
        # combo đang chạy: nhớ số mới nhất, chờ báo kết thúc (hoặc hết giờ)
        key = self._key(d, name)
        with self.lock:
            self.streaks[key] = {"d": d, "name": name, "count": count, "at": time.time()}

    def flush_streaks(self):
        """Combo quá GIFT_STREAK_TIMEOUT giây không cập nhật -> gửi luôn (phòng khi TikFinity không báo kết thúc)."""
        now = time.time()
        done = []
        with self.lock:
            for key, s in list(self.streaks.items()):
                if now - s["at"] >= GIFT_STREAK_TIMEOUT:
                    done.append(s)
                    del self.streaks[key]
        for s in done:
            self._send_gift(s["d"], s["name"], s["count"])

    @staticmethod
    def _key(d, name):
        return f"{d.get('userId') or d.get('uniqueId') or _name(d)}|{d.get('groupId') or d.get('giftId') or name}"

    def _send_gift(self, d, name, count):
        username = _name(d)
        try:
            diamonds = max(0, int(d.get("diamondCount") or 0))
        except (TypeError, ValueError):
            diamonds = 0
        if diamonds <= 0:
            diamonds = self._price_from_table(name)
        total = diamonds * count
        my_global.idle_time_auto_clear(self.config, "gift")
        logger.info(f"[🎁 Quà TikTok] {username} tặng {count} x {name} ({diamonds} kim cương/quà, tổng {total})")
        # giữ đúng quy ước của nền tảng tiktok gốc: giá trị = kim cương / 10
        self.my_handle.process_data(
            {
                "platform": self.platform,
                "gift_name": name,
                "username": username,
                "num": count,
                "unit_price": diamonds / 10,
                "total_price": total / 10,
            },
            "gift",
        )

    @staticmethod
    def _price_from_table(name):
        try:
            with open("data/tiktok礼物价格表.json", encoding="utf-8") as f:
                table = json.load(f)
            return int(table.get(name, 1))
        except Exception:
            return 1

    # ---------- phân loại gói tin ----------
    def dispatch(self, msg):
        if not isinstance(msg, dict):
            return None
        ev = str(msg.get("event") or "").strip()
        d = _flat(msg.get("data"))
        low = ev.lower()
        handled = None
        if low in ("chat", "comment"):
            self.comment(d)
            handled = "comment"
        elif low == "gift":
            self.gift(d)
            handled = "gift"
        elif low == "follow":
            self.follow(d)
            handled = "follow"
        elif low == "member":
            self.entrance(d)
            handled = "entrance"
        elif low == "roomuser":
            self.room_user(d)
            handled = "roomUser"
        elif low == "social":
            t = str(d.get("displayType") or d.get("label") or "").lower()
            if "follow" in t:
                self.follow(d)
                handled = "follow"
        self.total += 1
        if ev not in self.seen:
            self.seen.add(ev)
            logger.info(f'TikFinity gửi sự kiện "{ev}"' + ("" if handled else " (Luna AI không dùng loại này)"))
        return handled


def start_listen(config, common, my_handle, platform: str):
    """Chạy mãi: nối TikFinity, mất kết nối thì tự nối lại sau 3 giây."""
    from websockets.sync.client import connect

    url = _get_url(config)
    bridge = TikFinityBridge(config, my_handle, platform)

    def flusher():
        while True:
            time.sleep(1)
            try:
                bridge.flush_streaks()
            except Exception:
                logger.error(traceback.format_exc())

    threading.Thread(target=flusher, daemon=True, name="tikfinity-gift-flush").start()

    logger.info(f"Chế độ TIKFINITY: nhận sự kiện TikTok LIVE từ TikFinity Desktop ({url})")
    warned = False
    while True:
        try:
            with connect(url, open_timeout=5, max_size=None, ping_interval=None) as ws:
                warned = False
                logger.info("Đã nối TikFinity. Hãy thử bình luận trên LIVE để kiểm tra.")
                for raw in ws:
                    try:
                        msg = json.loads(raw)
                    except Exception:
                        continue
                    try:
                        bridge.dispatch(msg)
                    except Exception:
                        logger.error("Lỗi xử lý sự kiện TikFinity:\n" + traceback.format_exc())
        except Exception as e:
            if not warned:
                warned = True
                logger.warning(
                    f"Chưa nối được TikFinity ({url}): {e}. "
                    "Hãy mở TikFinity Desktop và kết nối LIVE, Luna AI sẽ tự nối lại."
                )
        time.sleep(3)
