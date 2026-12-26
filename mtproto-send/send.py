"""One-shot MTProto sender for @Mahiru_shiina1Bot /video and /play.

Reads a JSON job file (path in argv[1]), sends ONE video or audio message
as the same Mahiru bot through Pyrogram (MTProto, so the Bot API 20 MB
download / 50 MB upload ceiling does not apply), prints one JSON line
{"ok": true, "message_id": N} or {"ok": false, "error": "..."}.

no_updates=True: this client never polls, so it cannot steal webhook
updates from Telebot Creator. Secrets arrive only through the
environment (API_ID / API_HASH reused from the compressor sidecar,
BOT_TOKEN = @Mahiru_shiina1Bot token) and are never printed.
"""
import asyncio
import json
import time
import os
import sys



def human(n):
    n = float(n or 0)
    if n >= 1073741824:
        return "%.2f GB" % (n / 1073741824)
    if n >= 1048576:
        return "%.1f MB" % (n / 1048576)
    if n >= 1024:
        return "%.1f KB" % (n / 1024)
    return "%d B" % n


def loading_text(title, done, total, speed, elapsed=0):
    # Card lore na: protita line sthir, title choto ek line,
    # songkhya pad kora, Speed/ETA/elapsed line sobsomoy.
    pct = min(100.0, done * 100.0 / total) if total else 0.0
    filled = int(round(pct / 10))
    bar = "▰" * filled + "▱" * (10 - filled)
    short = " ".join(str(title or "").split())[:28]
    eta = ("%ds" % int((total - done) / speed + 0.999)
           if speed > 0 and total > done else "--")
    lines = [
        "📤 %-11s%s" % ("Uploading", ": " + short if short else ""),
        "[%s] %6.2f%%" % (bar, pct),
        "📦 Size: %9s / %9s" % (human(done), human(total) if total else "--"),
        "⚡ Speed: %11s" % (human(speed) + "/s"),
        "⏳ ETA: %6s  ⏱ %4ds" % (eta, int(elapsed or 0)),
        "Mahiru Shiina",
    ]
    return "\n".join(lines)


async def main():
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        job = json.load(f)
    from pyrogram import Client, enums

    workdir = os.environ.get("MTPROTO_DATA_DIR") or os.path.join(
        os.getcwd(), "data", "mtproto-sender")
    os.makedirs(workdir, exist_ok=True)
    app = Client(
        "MahiruShiinaMtprotoSender",
        workdir=workdir,
        api_id=int(os.environ["API_ID"]),
        api_hash=os.environ["API_HASH"],
        bot_token=os.environ["BOT_TOKEN"],
        no_updates=True,
        parse_mode=enums.ParseMode.HTML,
    )
    try:
        import tgcrypto  # noqa: F401
        print("tgcrypto: yes", file=sys.stderr)
    except Exception:
        print("tgcrypto: MISSING (upload slow hobe)", file=sys.stderr)
    await app.start()
    try:
        _state = {"last": 0.0, "pct": -1, "start": time.time()}

        async def progress(done, total):
            # Loading message-e asol upload ogrogoti; proti 1s-e asol
            # mapano Speed/ETA update, edit fail hole upload thambe na.
            loading_id = job.get("loading_message_id")
            if not loading_id or not total:
                return
            now = time.time()
            pct = int(done * 100 / total)
            if now - _state["last"] < 1 or pct == _state["pct"]:
                return
            _state["last"] = now
            _state["pct"] = pct
            speed = done / max(0.2, now - _state["start"])
            text = loading_text(job.get("title"), done, total, speed, now - _state["start"])
            # Loading thumbnail chobi + caption; caption edit-i asol poth,
            # text edit chobir message-e fail kore. Fail log-e thakbe.
            try:
                await app.edit_message_caption(
                    int(job["chat_id"]), int(loading_id), caption=text)
            except Exception as e1:
                try:
                    await app.edit_message_text(
                        int(job["chat_id"]), int(loading_id), text)
                except Exception:
                    if not _state.get("logged"):
                        _state["logged"] = True
                        print("loading edit fail: %s" % str(e1)[:200],
                              file=sys.stderr)
                    # Mora loading id-te edit kore jawa noy: nijer
                    # thumbnail loading bosiye setar id dhore rakho,
                    # video ashle oi loading-i muchbe.
                    if not _state.get("replaced"):
                        _state["replaced"] = True
                        try:
                            thumb = job.get("thumb_path")
                            if thumb and os.path.exists(thumb):
                                sent = await app.send_photo(
                                    int(job["chat_id"]), thumb, caption=text)
                            else:
                                sent = await app.send_message(
                                    int(job["chat_id"]), text)
                            job["loading_message_id"] = sent.id
                        except Exception as e2:
                            print("loading replace fail: %s" % str(e2)[:200],
                                  file=sys.stderr)

        common = {
            "chat_id": int(job["chat_id"]),
            "caption": job.get("caption") or None,
            "reply_to_message_id": job.get("reply_to_message_id") or None,
        }
        thumb = job.get("thumb_path") or None
        if thumb and not os.path.exists(thumb):
            thumb = None
        if job["kind"] == "video":
            try:
                msg = await app.send_video(
                    video=job["file_path"],
                    duration=int(job.get("duration") or 0) or None,
                    width=int(job.get("width") or 0) or None,
                    height=int(job.get("height") or 0) or None,
                    thumb=thumb,
                    supports_streaming=True,
                    progress=progress,
                    **common,
                )
            except Exception as e:
                # Invalid media-te Pyrogram to_bytes fail (2026-12-26
                # live): document hisebe pathiye dao, video harabe na.
                print("send_video fail, document fallback: %s" % str(e)[:200],
                      file=sys.stderr)
                msg = await app.send_document(
                    document=job["file_path"], thumb=thumb,
                    progress=progress, **common)
        else:
            msg = await app.send_audio(
                audio=job["file_path"],
                duration=int(job.get("duration") or 0) or None,
                title=job.get("title") or None,
                performer=job.get("performer") or None,
                thumb=thumb,
                progress=progress,
                **common,
            )
        # Loading message video/audio asar porei muchbe, age noy.
        loading_id = job.get("loading_message_id")
        if loading_id:
            try:
                await app.delete_messages(int(job["chat_id"]), int(loading_id))
            except Exception:
                pass
        print(json.dumps({"ok": True, "message_id": msg.id}))
    finally:
        await app.stop()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as e:  # never leak env values in the error line
        print(json.dumps({"ok": False, "error": type(e).__name__ + ": " + str(e)[:300]}))
        sys.exit(1)
