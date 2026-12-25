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
import os
import sys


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
        common = {
            "chat_id": int(job["chat_id"]),
            "caption": job.get("caption") or None,
            "reply_to_message_id": job.get("reply_to_message_id") or None,
        }
        thumb = job.get("thumb_path") or None
        if thumb and not os.path.exists(thumb):
            thumb = None
        if job["kind"] == "video":
            msg = await app.send_video(
                video=job["file_path"],
                duration=int(job.get("duration") or 0) or None,
                width=int(job.get("width") or 0) or None,
                height=int(job.get("height") or 0) or None,
                thumb=thumb,
                supports_streaming=True,
                **common,
            )
        else:
            msg = await app.send_audio(
                audio=job["file_path"],
                duration=int(job.get("duration") or 0) or None,
                title=job.get("title") or None,
                performer=job.get("performer") or None,
                thumb=thumb,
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
