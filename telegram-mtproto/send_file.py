# Control bot MTProto upload/download helper (Msk 2026-12-25).
# Upload-only client: no_updates=True, in-memory session — Bot API
# polling of the same control bot token is never touched, so there is
# no update conflict. Credentials come only from env (MT_API_ID,
# MT_API_HASH, MT_BOT_TOKEN) set by lib/mtprotoSend.js; never argv,
# never logged. Usage:
#   send_file.py send <chat_id> <file_path> <caption_file> <file_name>
#   send_file.py download <file_id> <out_path>
# Prints one JSON line: {"ok": true, ...} or {"ok": false, "error": ...}
import asyncio
import json
import os
import sys


def fail(msg):
    print(json.dumps({"ok": False, "error": str(msg)[:300]}))
    return 1


async def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    api_id = os.environ.get("MT_API_ID", "").strip()
    api_hash = os.environ.get("MT_API_HASH", "").strip()
    bot_token = os.environ.get("MT_BOT_TOKEN", "").strip()
    if not (api_id.isdigit() and api_hash and bot_token):
        return fail("mtproto env nai")
    try:
        from pyrogram import Client
    except Exception as e:
        return fail("pyrogram nai: %s" % e)
    app = Client(
        "mahiru-control-upload",
        api_id=int(api_id),
        api_hash=api_hash,
        bot_token=bot_token,
        in_memory=True,
        no_updates=True,
    )
    try:
        await app.start()
        if mode == "send":
            chat_id = int(sys.argv[2])
            file_path = sys.argv[3]
            caption = ""
            if len(sys.argv) > 4 and sys.argv[4]:
                with open(sys.argv[4], "r", encoding="utf-8") as fh:
                    caption = fh.read()[:1024]
            file_name = sys.argv[5] if len(sys.argv) > 5 else os.path.basename(file_path)
            msg = await app.send_document(
                chat_id, file_path, caption=caption or None, file_name=file_name
            )
            doc = getattr(msg, "document", None)
            print(json.dumps({"ok": True, "message_id": getattr(msg, "id", None),
                              "file_id": getattr(doc, "file_id", None)}))
            return 0
        if mode == "download":
            file_id = sys.argv[2]
            out_path = sys.argv[3]
            got = await app.download_media(file_id, file_name=out_path)
            if not got or not os.path.exists(out_path):
                return fail("download hoy nai")
            print(json.dumps({"ok": True, "bytes": os.path.getsize(out_path)}))
            return 0
        return fail("unknown mode")
    except Exception as e:
        # Error text-e credential thakte pare na; tobuo chhoto rakha hoy.
        return fail("%s: %s" % (type(e).__name__, e))
    finally:
        try:
            await app.stop()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
