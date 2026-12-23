"""
code by Jubair bro 
telegram : @JubairZ
"""


import os
import json
import re
import time
import asyncio
import math
import shutil
import html
from datetime import datetime, timedelta
from pyrogram import Client, filters, enums
from pyrogram.types import InlineKeyboardMarkup, InlineKeyboardButton, Message, CallbackQuery
from pyrogram.errors import FloodWait, UserNotParticipant

# --- CONFIGURATION ---
API_ID = int(os.environ["API_ID"])
API_HASH = os.environ["API_HASH"]
BOT_TOKEN = os.environ["BOT_TOKEN"]
ADMIN_IDS = [int(x) for x in os.environ.get("ADMIN_IDS", "").split(",") if x.strip()]

# Directories
DATA_DIR = os.environ.get("VC_DATA_DIR", os.path.join(os.getcwd(), "data", "video-compressor"))
DOWNLOAD_DIR = os.path.join(DATA_DIR, "downloads")
TEMP_DIR = os.path.join(DATA_DIR, "temp")
os.makedirs(DOWNLOAD_DIR, exist_ok=True)
os.makedirs(TEMP_DIR, exist_ok=True)

FORCEJOIN_FILE = os.path.join(DATA_DIR, "forcejoin.json")
DEFAULT_CHANNELS = ["@M_S_K_Internet"]

def normalize_channel(text):
    if not text:
        return None
    t = str(text).strip()
    t = re.sub(r"^(https?://)?(t\.me|telegram\.me)/", "", t, flags=re.I)
    t = t.split("/")[0].split("?")[0].lstrip("@").strip()
    if not re.fullmatch(r"[A-Za-z0-9_]{5,}", t):
        return None
    return "@" + t

def load_channels():
    try:
        with open(FORCEJOIN_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        channels = []
        for item in data:
            ch = normalize_channel(item)
            if ch and ch not in channels:
                channels.append(ch)
        return channels
    except FileNotFoundError:
        return list(DEFAULT_CHANNELS)
    except Exception as e:
        print(f"[FORCEJOIN] channel list pora jayni, default use hocche: {e}")
        return list(DEFAULT_CHANNELS)

def save_channels(channels):
    tmp = FORCEJOIN_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(channels, f)
    os.replace(tmp, FORCEJOIN_FILE)

USERS_FILE = os.path.join(DATA_DIR, "users.json")

def load_users():
    try:
        with open(USERS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        return set(int(x) for x in data)
    except Exception:
        return set()

def remember_user(user_id):
    if not user_id:
        return
    users = load_users()
    if user_id in users:
        return
    users.add(int(user_id))
    tmp = USERS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(sorted(users), f)
    os.replace(tmp, USERS_FILE)

def is_admin(user_id):
    return bool(user_id) and int(user_id) in ADMIN_IDS

async def missing_channels(client, user_id):
    """Channels the user still has to join. Admin exempt, empty list = force-join off.
    Fail-open per channel on API errors so the bot never locks up."""
    if is_admin(user_id):
        return []
    missing = []
    for channel in load_channels():
        try:
            member = await client.get_chat_member(channel, user_id)
        except UserNotParticipant:
            missing.append(channel)
            continue
        except Exception as e:
            print(f"[FORCEJOIN] {channel} check failed, letting user through: {e}")
            continue
        status = str(getattr(member, "status", "")).lower().rsplit(".", 1)[-1]
        if status in ("member", "administrator", "creator", "owner"):
            continue
        if status == "restricted" and getattr(member, "is_member", False):
            continue
        missing.append(channel)
    return missing

def join_markup(channels):
    rows = [[InlineKeyboardButton(f"Join {ch}", url=f"https://t.me/{ch.lstrip('@')}")]
            for ch in channels]
    rows.append([InlineKeyboardButton("✅ Joined", callback_data="joined_check")])
    return InlineKeyboardMarkup(rows)

JOIN_TEXT = ("<b>⚠️ Age amader channel-e join korun!</b>\n\n"
             "Bot use korte hole prothome niche-r channel-gulo-te join thakte hobe. "
             "Join kore \"✅ Joined\" button-e chap din.")

# In-memory storage for user states
# { user_id: { "video": path, "thumb": path, "msg_id": int, "task": bool } }
user_data = {}

# --- HELPER FUNCTIONS ---

def to_small_caps(text):
    """Converts text to small caps unicode characters."""
    chars = "abcdefghijklmnopqrstuvwxyz"
    small_caps = "ᴀʙᴄᴅᴇғɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ"
    table = str.maketrans(chars, small_caps)
    return text.translate(table)

def humanbytes(size):
    if not size: return "0 B"
    for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
        if size < 1024.0: return f"{size:.2f} {unit}"
        size /= 1024.0

async def progress_bar(current, total, text, message, start_time):
    now = time.time()
    diff = now - start_time
    if round(diff % 5.00) == 0 or current == total:
        percentage = current * 100 / total
        speed = current / diff if diff > 0 else 0
        time_to_completion = round((total - current) / speed) if speed > 0 else 0
        estimated_total_time = round(diff + time_to_completion)

        progress = "[{0}{1}]".format(
            ''.join(["■" for i in range(math.floor(percentage / 10))]),
            ''.join(["□" for i in range(10 - math.floor(percentage / 10))])
        )

        # Using HTML tags here
        tmp = f"{text}\n<code>{progress}</code> <b>{round(percentage, 2)}%</b>\n" \
              f"<b>Size:</b> {humanbytes(current)} / {humanbytes(total)}\n" \
              f"<b>Speed:</b> {humanbytes(speed)}/s\n" \
              f"<b>ETA:</b> {str(timedelta(seconds=time_to_completion))}"
        
        try:
            await message.edit_text(tmp)
        except:
            pass

async def run_ffmpeg(command):
    process = await asyncio.create_subprocess_shell(
        command,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )
    stdout, stderr = await process.communicate()
    return process.returncode, stdout, stderr

async def clean_old_files():
    """Background task to delete files older than 30 minutes."""
    while True:
        now = time.time()
        for root, dirs, files in os.walk(DOWNLOAD_DIR):
            for f in files:
                path = os.path.join(root, f)
                if os.stat(path).st_mtime < now - 1800:
                    try: os.remove(path)
                    except: pass
        await asyncio.sleep(600)

# --- BOT HANDLERS ---

# Enable HTML parsing globally
app = Client("MSKVideoCompressorBot", workdir=DATA_DIR, api_id=API_ID, api_hash=API_HASH, bot_token=BOT_TOKEN, parse_mode=enums.ParseMode.HTML)

# Bot-er naam hardcode noy: start-e get_me() diye first_name cache hoy,
# owner BotFather-e naam bodlale restart/.update-er por automatic notun
# naam asbe. get_me fail hole fallback naam thakbe.
BOT_NAME = "Video Compressor"
BOT_USERNAME = ""

def welcome_text():
    header = to_small_caps(f"Welcome to {BOT_NAME}!")
    footer = f"\n\n🤖 @{BOT_USERNAME}" if BOT_USERNAME else ""
    return (f"<b>{header}</b>\n\n"
            "Send me any video to get started. I can compress large files up to 2GB.\n"
            "You can also send an image to set it as a custom thumbnail."
            f"{footer}")

def welcome_markup(user_id):
    if is_admin(user_id):
        return None
    channels = load_channels()
    if not channels:
        return None
    return InlineKeyboardMarkup([[
        InlineKeyboardButton("Join Channel", url=f"https://t.me/{channels[0].lstrip('@')}")
    ]])

@app.on_message(filters.command("start"))
async def start_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    remember_user(user_id)
    missing = await missing_channels(client, user_id)
    if missing:
        return await message.reply_text(JOIN_TEXT, reply_markup=join_markup(missing))
    await message.reply_text(welcome_text(), reply_markup=welcome_markup(user_id))

@app.on_callback_query(filters.regex("^joined_check$"))
async def joined_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    remember_user(user_id)
    missing = await missing_channels(client, user_id)
    if missing:
        try:
            await callback.message.edit_text(JOIN_TEXT, reply_markup=join_markup(missing))
        except Exception:
            pass
        return await callback.answer("Apni ekhono sob channel-e join koren ni. Age join korun, tarpor abar chap din.", show_alert=True)
    await callback.answer("✅ Dhonnobad! Ekhon video pathate paren.")
    try:
        await callback.message.edit_text(welcome_text(), reply_markup=welcome_markup(user_id))
    except Exception:
        await callback.message.reply_text(welcome_text(), reply_markup=welcome_markup(user_id))


def _command_arg(message):
    parts = (message.text or "").split(maxsplit=1)
    return parts[1].strip() if len(parts) > 1 else ""

@app.on_message(filters.command("addchannel"))
async def addchannel_cmd(client, message):
    if not is_admin(message.from_user.id if message.from_user else None):
        return
    channel = normalize_channel(_command_arg(message))
    if not channel:
        return await message.reply_text(
            "📣 <b>Niyom:</b> <code>/addchannel @username</code> ba t.me link din.")
    channels = load_channels()
    if channel in channels:
        return await message.reply_text(f"ℹ️ <b>{channel}</b> age thekei list-e ache.")
    channels.append(channel)
    save_channels(channels)
    await message.reply_text(f"✅ <b>{channel}</b> force-join list-e add hoyeche.\nMot channel: <b>{len(channels)}</b>")

@app.on_message(filters.command("delchannel"))
async def delchannel_cmd(client, message):
    if not is_admin(message.from_user.id if message.from_user else None):
        return
    channel = normalize_channel(_command_arg(message))
    if not channel:
        return await message.reply_text(
            "📣 <b>Niyom:</b> <code>/delchannel @username</code> ba t.me link din.")
    channels = load_channels()
    if channel not in channels:
        return await message.reply_text(f"ℹ️ <b>{channel}</b> list-e nei.")
    channels.remove(channel)
    save_channels(channels)
    note = "\nForce-join ekhon <b>off</b> (list khali)." if not channels else ""
    await message.reply_text(f"🗑️ <b>{channel}</b> list theke delete hoyeche.\nMot channel: <b>{len(channels)}</b>{note}")

def channels_list_text(channels):
    if not channels:
        return "📣 <b>Force-join channel list khali.</b>\nForce-join ekhon <b>off</b> ache."
    lines = "\n".join(f"{i}. {ch}" for i, ch in enumerate(channels, 1))
    return f"📣 <b>Force-join channels ({len(channels)}):</b>\n\n{lines}\n\nDelete korte niche-r button chap din."

def channels_list_markup(channels):
    if not channels:
        return None
    return InlineKeyboardMarkup([
        [InlineKeyboardButton(f"🗑️ Delete {ch}", callback_data=f"delch_{ch}")]
        for ch in channels
    ])

@app.on_message(filters.command("channels"))
async def channels_cmd(client, message):
    if not is_admin(message.from_user.id if message.from_user else None):
        return
    channels = load_channels()
    await message.reply_text(channels_list_text(channels), reply_markup=channels_list_markup(channels))

@app.on_callback_query(filters.regex("^delch_"))
async def delchannel_callback(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    channel = normalize_channel(callback.data.split("_", 1)[1])
    channels = load_channels()
    if channel in channels:
        channels.remove(channel)
        save_channels(channels)
        await callback.answer(f"{channel} delete hoyeche.")
    else:
        await callback.answer("Ei channel list-e nei.", show_alert=True)
    try:
        await callback.message.edit_text(channels_list_text(channels),
                                         reply_markup=channels_list_markup(channels))
    except Exception:
        pass

@app.on_message(filters.command("stats"))
async def stats_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    if not is_admin(user_id):
        return await message.reply_text("⛔ <b>Ei command sudhu admin-er jonno.</b>")
    total = len(load_users())
    await message.reply_text(f"📊 <b>Bot Stats</b>\n\n👥 Mot user: <b>{total}</b>")

# pending broadcast per admin: {admin_id: (chat_id, message_id)}
pending_broadcast = {}

@app.on_message(filters.command("broadcast"))
async def broadcast_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    if not is_admin(user_id):
        return await message.reply_text("⛔ <b>Ei command sudhu admin-er jonno.</b>")
    replied = message.reply_to_message
    if not replied:
        return await message.reply_text(
            "📣 <b>Broadcast niyom:</b> je message-ta sob user-ke pathate chan, "
            "sei message-e reply diye <code>/broadcast</code> likhun.")
    pending_broadcast[user_id] = (replied.chat.id, replied.id)
    markup = InlineKeyboardMarkup([[
        InlineKeyboardButton("✅ Confirm", callback_data="bc_confirm"),
        InlineKeyboardButton("❌ Cancel", callback_data="bc_cancel"),
    ]])
    try:
        await replied.copy(message.chat.id, reply_markup=markup)
    except Exception:
        await message.reply_text("📣 <b>Broadcast preview</b>\nUporer message-tai sob user-ke jabe. Confirm korben?",
                                 reply_markup=markup)

@app.on_callback_query(filters.regex("^bc_cancel$"))
async def broadcast_cancel(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    pending_broadcast.pop(callback.from_user.id, None)
    try:
        await callback.message.edit_reply_markup(None)
    except Exception:
        pass
    await callback.answer("Broadcast batil kora hoyeche.")
    await callback.message.reply_text("❌ <b>Broadcast batil.</b>")

@app.on_callback_query(filters.regex("^bc_confirm$"))
async def broadcast_confirm(client, callback: CallbackQuery):
    admin_id = callback.from_user.id
    if not is_admin(admin_id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    pending = pending_broadcast.pop(admin_id, None)
    if not pending:
        return await callback.answer("Broadcast korar moto kichu nei. Abar /broadcast din.", show_alert=True)
    from_chat_id, msg_id = pending
    try:
        await callback.message.edit_reply_markup(None)
    except Exception:
        pass
    await callback.answer("Broadcast shuru hoyeche...")
    users = sorted(load_users())
    sent = failed = 0
    for uid in users:
        try:
            await client.copy_message(chat_id=uid, from_chat_id=from_chat_id, message_id=msg_id)
            sent += 1
        except FloodWait as e:
            await asyncio.sleep(e.value + 1)
            try:
                await client.copy_message(chat_id=uid, from_chat_id=from_chat_id, message_id=msg_id)
                sent += 1
            except Exception:
                failed += 1
        except Exception:
            failed += 1
        await asyncio.sleep(0.05)
    await callback.message.reply_text(
        f"📣 <b>Broadcast shesh!</b>\n\n✅ Peyeche: <b>{sent}</b> jon\n❌ Fail: <b>{failed}</b> jon")

@app.on_message(filters.video | filters.document)
async def handle_video(client, message: Message):
    user_id = message.from_user.id
    
    # Check if document is a video
    file = message.video or message.document
    if message.document and not file.mime_type.startswith("video/"):
        return

    remember_user(user_id)
    missing = await missing_channels(client, user_id)
    if missing:
        return await message.reply_text(JOIN_TEXT, reply_markup=join_markup(missing))

    if user_id in user_data and user_data[user_id].get("task"):
        return await message.reply_text("⚠️ <b>You already have a task running. Please wait.</b>")

    # Initialize user state
    user_data[user_id] = {
        "video_msg": message,
        "thumb": user_data.get(user_id, {}).get("thumb"), # Preserve existing thumb if any
        "task": False
    }

    buttons = [
        [InlineKeyboardButton("Low Compression", callback_data="comp_low"),
         InlineKeyboardButton("Medium", callback_data="comp_med")],
        [InlineKeyboardButton("High Compression", callback_data="comp_high")],
        [InlineKeyboardButton("Set Thumbnail (Send Image)", callback_data="set_thumb")],
        [InlineKeyboardButton("❌ Cancel", callback_data="cancel_task")]
    ]
    
    label_file = to_small_caps("File Received")
    label_size = to_small_caps("Size")
    
    await message.reply_text(
        f"<b>{label_file}:</b> <code>{file.file_name or 'video.mp4'}</code>\n"
        f"<b>{label_size}:</b> {humanbytes(file.file_size)}\n\n"
        "Choose an action below:",
        reply_markup=InlineKeyboardMarkup(buttons)
    )

@app.on_message(filters.photo)
async def handle_thumb(client, message: Message):
    user_id = message.from_user.id
    if user_id not in user_data:
        user_data[user_id] = {}
    
    path = os.path.join(DOWNLOAD_DIR, f"thumb_{user_id}.jpg")
    await message.download(file_name=path)
    user_data[user_id]["thumb"] = path
    await message.reply_text("✅ <b>Thumbnail saved!</b> It will be applied to your next compression.")

@app.on_callback_query(filters.regex("^comp_"))
async def compression_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    if user_id not in user_data or not user_data[user_id].get("video_msg"):
        return await callback.answer("No active file found. Send the video again.", show_alert=True)

    quality = callback.data.split("_")[1]
    user_data[user_id]["task"] = True
    video_msg = user_data[user_id]["video_msg"]
    
    # Mapping CRF and Bitrates
    configs = {
        "low": {"crf": "30", "preset": "ultrafast", "b_v": "800k"},
        "med": {"crf": "24", "preset": "veryfast", "b_v": "1500k"},
        "high": {"crf": "20", "preset": "medium", "b_v": "3000k"}
    }
    cfg = configs[quality]

    status_msg = await callback.message.edit_text("⏳ <b>Initializing...</b>")
    
    try:
        # 1. Download Video
        start_time = time.time()
        file_path = os.path.join(DOWNLOAD_DIR, f"{user_id}_input.mp4")
        await status_msg.edit_text("📥 <b>Downloading video...</b>")
        
        await video_msg.download(
            file_name=file_path,
            progress=progress_bar,
            progress_args=("📥 <b>Downloading:</b>", status_msg, start_time)
        )

        # 2. Compress Video
        output_path = os.path.join(DOWNLOAD_DIR, f"{user_id}_compressed.mp4")
        await status_msg.edit_text(f"⚙️ <b>Compressing ({quality})... Please wait.</b>")
        
        # Optimized FFmpeg command for mobile-friendly MP4
        ffmpeg_cmd = (
            f'ffmpeg -i "{file_path}" -c:v libx264 -crf {cfg["crf"]} -preset {cfg["preset"]} '
            f'-b:v {cfg["b_v"]} -maxrate {cfg["b_v"]} -bufsize 2M -c:a aac -b:a 128k '
            f'-pix_fmt yuv420p -y "{output_path}"'
        )
        
        rc, _, err = await run_ffmpeg(ffmpeg_cmd)
        if rc != 0:
            raise Exception(f"FFmpeg error: {err.decode()[-200:]}")

        # 3. Upload Video
        await status_msg.edit_text("📤 <b>Uploading...</b>")
        start_time = time.time()
        
        orig_size = os.path.getsize(file_path)
        new_size = os.path.getsize(output_path)
        saving = ((orig_size - new_size) / orig_size) * 100
        
        thumb = user_data[user_id].get("thumb")
        
        header_complete = to_small_caps("Compression Complete")
        label_orig = to_small_caps("Original")
        label_comp = to_small_caps("Compressed")
        label_saved = to_small_caps("Saved")

        await client.send_video(
            chat_id=callback.message.chat.id,
            video=output_path,
            caption=(
                f"✅ <b>{header_complete}!</b>\n\n"
                f"📁 <b>{label_orig}:</b> {humanbytes(orig_size)}\n"
                f"📉 <b>{label_comp}:</b> {humanbytes(new_size)}\n"
                f"✨ <b>{label_saved}:</b> {saving:.1f}%"
            ),
            thumb=thumb,
            progress=progress_bar,
            progress_args=("📤 <b>Uploading:</b>", status_msg, start_time)
        )
        
        await status_msg.delete()

    except Exception as e:
        await callback.message.reply_text(f"❌ <b>Error:</b> <code>{str(e)}</code>")
    finally:
        # Cleanup
        user_data[user_id]["task"] = False
        if os.path.exists(file_path): os.remove(file_path)
        if os.path.exists(output_path): os.remove(output_path)

@app.on_callback_query(filters.regex("cancel_task"))
async def cancel_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    user_data.pop(user_id, None)
    await callback.message.edit_text("❌ <b>Task cancelled and temporary data cleared.</b>")

@app.on_callback_query(filters.regex("set_thumb"))
async def set_thumb_btn(client, callback: CallbackQuery):
    await callback.answer("Just send me a photo now!", show_alert=True)

# --- STARTUP ---

async def main():
    global BOT_NAME, BOT_USERNAME
    print("--- Video Compressor Bot Starting ---")
    asyncio.create_task(clean_old_files())
    await app.start()
    try:
        me = await app.get_me()
        if me and me.first_name:
            BOT_NAME = html.escape(me.first_name.strip())
        if me and me.username:
            BOT_USERNAME = me.username.strip().lstrip("@")
    except Exception as e:
        print(f"get_me fail, fallback naam thaklo: {e}")
    print(f"--- {BOT_NAME} (@{BOT_USERNAME}) Bot is Online ---")
    await asyncio.Event().wait()

if __name__ == "__main__":
    loop = asyncio.get_event_loop()
    loop.run_until_complete(main())