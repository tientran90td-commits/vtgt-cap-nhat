"""Kiểm tra nhanh phần TikFinity (không cần mạng): chạy trong thư mục Luna AI."""
import os, sys, time
sys.path.insert(0, os.getcwd())
from luna.platforms.tikfinity import TikFinityBridge
import luna.platforms.tikfinity as tf

class FakeConfig:
    def get(self, *a):
        return ["comment", "gift", "entrance", "follow"] if a[-1] == "trigger_type" else None

class FakeHandle:
    def __init__(self): self.got = []
    def process_data(self, data, kind): self.got.append((kind, data))

h = FakeHandle()
b = TikFinityBridge(FakeConfig(), h, "tikfinity")
b.dispatch({"event": "chat", "data": {"nickname": "Minh", "comment": "xin chào"}})
b.dispatch({"event": "member", "data": {"nickname": "Lan"}})
b.dispatch({"event": "follow", "data": {"nickname": "Lan"}})
b.dispatch({"event": "roomUser", "data": {"viewerCount": 12}})
for n, end in ((1, False), (3, False), (5, True)):
    b.dispatch({"event": "gift", "data": {"nickname": "Hoa", "giftName": "Rose", "giftId": 1, "giftType": 1, "repeatCount": n, "repeatEnd": end, "diamondCount": 1}})
b.dispatch({"event": "gift", "data": {"nickname": "Tú", "giftName": "Heart", "giftId": 2, "giftType": 1, "repeatCount": 2, "repeatEnd": False, "diamondCount": 5}})
b.dispatch({"event": "gift", "data": {"user": {"nickname": "An"}, "giftName": "Galaxy", "giftType": 2, "diamondCount": 1000}})
tf.GIFT_STREAK_TIMEOUT = 0
b.flush_streaks()
kinds = [k for k, _ in h.got]
gifts = [(d["username"], d["gift_name"], d["num"], d["total_price"]) for k, d in h.got if k == "gift"]
assert kinds.count("comment") == 1 and kinds.count("entrance") == 1 and kinds.count("follow") == 1, kinds
assert ("Hoa", "Rose", 5, 0.5) in gifts and ("An", "Galaxy", 1, 100.0) in gifts and ("Tú", "Heart", 2, 1.0) in gifts, gifts
assert len(gifts) == 3, gifts
import luna.infra.my_global as g
assert g.last_liveroom_data["OnlineUserCount"] == 12
print("KIEM TRA TIKFINITY: OK")
