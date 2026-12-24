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

# --- RESTART-RESUME JOBS ---
# Video ele kajer hisab jobs.json-e save thake, jate bot restart hole
# baki kaj nije theke abar shuru hoy. Kaj shesh/batil hole job muche jay.
JOBS_FILE = os.path.join(DATA_DIR, "jobs.json")

def load_jobs():
    try:
        with open(JOBS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        jobs = []
        for item in data:
            if isinstance(item, dict) and item.get("user_id") and item.get("chat_id") and item.get("message_id"):
                jobs.append(item)
        return jobs
    except Exception:
        return []

def save_jobs(jobs):
    tmp = JOBS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(jobs, f)
    os.replace(tmp, JOBS_FILE)

def _job_key(job):
    return (int(job["user_id"]), int(job["chat_id"]), int(job["message_id"]))

def upsert_job(job):
    """Ek-i video message-er job duplicate hobe na, agerta update hobe."""
    jobs = load_jobs()
    key = _job_key(job)
    for i, old in enumerate(jobs):
        if _job_key(old) == key:
            merged = dict(old)
            merged.update(job)
            merged["created_at"] = old.get("created_at", job.get("created_at"))
            merged["updated_at"] = time.time()
            jobs[i] = merged
            save_jobs(jobs)
            return merged
    job = dict(job)
    job.setdefault("created_at", time.time())
    job["updated_at"] = time.time()
    jobs.append(job)
    save_jobs(jobs)
    return job

def update_job(user_id, chat_id, message_id, **fields):
    jobs = load_jobs()
    key = (int(user_id), int(chat_id), int(message_id))
    for job in jobs:
        if _job_key(job) == key:
            job.update(fields)
            job["updated_at"] = time.time()
            save_jobs(jobs)
            return job
    return None

def remove_job(user_id, chat_id, message_id):
    jobs = load_jobs()
    key = (int(user_id), int(chat_id), int(message_id))
    kept = [j for j in jobs if _job_key(j) != key]
    if len(kept) != len(jobs):
        save_jobs(kept)

def find_job(user_id, chat_id, message_id):
    key = (int(user_id), int(chat_id), int(message_id))
    for job in load_jobs():
        if _job_key(job) == key:
            return job
    return None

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

def join_text(channels):
    lines = ["⚠️ <b>Age amader channel-e join korun!</b>",
             "Bot use korte hole prothome niche-r channel-gulo-te join thakte hobe."]
    lines += [f"📣 <b>{ch}</b>" for ch in channels]
    lines.append("Join kore <b>✅ Joined</b> button-e chap din.")
    return card("Force Join", lines)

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

CARD_DIVIDER = "━━━━━━━━━━━━━━"

def card(heading, lines, footer=None):
    """Mahiru style rich card: boro heading, divider, bullet, chhoto footer.
    Pyrogram-e inline button message-er nichei thake, card-er bhitore
    bosanor API nei; lekha-ta card design-e sajano hoy."""
    if footer is None:
        footer = f"🤖 @{BOT_USERNAME}" if globals().get("BOT_USERNAME") else "🤖 Video Compressor"
    body = "\n".join(f"• {line}" for line in lines)
    return (f"<b>{to_small_caps(heading)}</b>\n{CARD_DIVIDER}\n{body}\n"
            f"{CARD_DIVIDER}\n<i>{footer}</i>")

def humanbytes(size):
    if not size: return "0 B"
    for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
        if size < 1024.0: return f"{size:.2f} {unit}"
        size /= 1024.0

def render_bar(percentage):
    """Owner-er loading design: 10 box, bhora sada, baki faka."""
    percentage = max(0.0, min(100.0, percentage))
    filled = math.floor(percentage / 10)
    return "[{0}{1}]".format("■" * filled, "□" * (10 - filled))

async def progress_bar(current, total, text, message, start_time, base=0):
    now = time.time()
    diff = now - start_time
    if total and (round(diff % 5.00) == 0 or current == total):
        percentage = current * 100 / total
        speed = max(current - base, 0) / diff if diff > 0 else 0
        time_to_completion = round((total - current) / speed) if speed > 0 else 0
        estimated_total_time = round(diff + time_to_completion)

        progress = render_bar(percentage)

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


async def get_duration(file_path):
    """Video duration second-e. ffprobe, na hole ffmpeg stderr theke."""
    try:
        proc = await asyncio.create_subprocess_exec(
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "csv=p=0", file_path,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        out, _ = await proc.communicate()
        dur = float(out.decode().strip())
        if dur > 0:
            return dur
    except Exception as e:
        print(f"[COMPRESS] ffprobe duration payni: {e}")
    try:
        proc = await asyncio.create_subprocess_exec(
            "ffmpeg", "-i", file_path,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        _, err = await proc.communicate()
        m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", err.decode(errors="ignore"))
        if m:
            return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    except Exception as e:
        print(f"[COMPRESS] ffmpeg duration payni: {e}")
    return 0

def parse_progress_time(line):
    """ffmpeg -progress line theke second ber koro, na hole None."""
    line = line.strip()
    if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
        try:
            return int(line.split("=", 1)[1]) / 1000000.0
        except ValueError:
            return None
    if line.startswith("out_time="):
        m = re.match(r"out_time=(\d+):(\d+):(\d+(?:\.\d+)?)", line)
        if m:
            return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    return None

async def run_ffmpeg_progress(args, duration, quality, status_msg,
                              user_id, chat_id, message_id,
                              output_path=None, input_size=0):
    """ffmpeg chalao, asol ogrogoti onujayi 10-box bar edit koro.
    Double lekha noy: ek line heading, ek line bar + %. 100 hole ferot."""
    process = await asyncio.create_subprocess_exec(
        *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    err_task = asyncio.create_task(process.stderr.read())
    last_edit = 0.0
    last_pct = -1.0
    started = time.time()

    async def show(pct):
        nonlocal last_edit, last_pct
        pct = max(0.0, min(100.0, pct))
        now = time.time()
        if pct < 100 and now - last_edit < 5 and int(pct) == int(last_pct):
            return
        last_edit, last_pct = now, pct
        elapsed = max(now - started, 0.001)
        eta = round(elapsed * (100 - pct) / pct) if pct > 0 else 0
        out_size = 0
        if output_path and os.path.exists(output_path):
            out_size = os.path.getsize(output_path)
        speed = out_size / elapsed
        try:
            await status_msg.edit_text(
                f"⚙️ <b>Compressing ({quality}):</b>\n"
                f"<code>{render_bar(pct)}</code> <b>{round(pct, 2)}%</b>\n"
                f"<b>Size:</b> {humanbytes(out_size)} / {humanbytes(input_size)}\n"
                f"<b>Speed:</b> {humanbytes(speed)}/s\n"
                f"<b>ETA:</b> {str(timedelta(seconds=eta))}")
        except Exception:
            pass

    await show(0)
    try:
        while True:
            raw = await process.stdout.readline()
            if not raw:
                break
            if find_job(user_id, chat_id, message_id) is None:
                process.kill()
                await process.wait()
                err_task.cancel()
                raise JobCancelled()
            secs = parse_progress_time(raw.decode(errors="ignore"))
            if secs is not None and duration:
                await show(secs * 100.0 / duration)
        await process.wait()
    except JobCancelled:
        raise
    except Exception:
        if process.returncode is None:
            process.kill()
            await process.wait()
        raise
    err = b""
    try:
        err = await err_task
    except Exception:
        pass
    if process.returncode == 0:
        await show(100)
    return process.returncode, err

async def clean_old_files():
    """Background task to delete files older than 30 minutes."""
    while True:
        now = time.time()
        for root, dirs, files in os.walk(DOWNLOAD_DIR):
            for f in files:
                if f.endswith(".part"):
                    continue  # ordhek download, resume-r jonno thakbe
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
    return card(f"Welcome to {BOT_NAME}!", [
        "🎬 Send me any video to get started.",
        "📦 I can compress large files up to <b>2GB</b>.",
        "🖼️ Send an image to set it as a custom thumbnail.",
        "⚙️ Customize-e resolution ar target size-o bacha jay.",
    ])

def welcome_markup(user_id):
    if is_admin(user_id):
        return InlineKeyboardMarkup([[
            InlineKeyboardButton("🛠️ Admin Panel", callback_data="admin_panel")
        ]])
    channels = load_channels()
    if not channels:
        return None
    return InlineKeyboardMarkup([[
        InlineKeyboardButton("Join Channel", url=f"https://t.me/{channels[0].lstrip('@')}")
    ]])

def home_markup(user_id):
    rows = [[InlineKeyboardButton("🏠 Home", callback_data="home")]]
    if is_admin(user_id):
        rows.append([InlineKeyboardButton("🛠️ Admin Panel", callback_data="admin_panel")])
    return InlineKeyboardMarkup(rows)

@app.on_callback_query(filters.regex("^home$"))
async def home_callback(client, callback: CallbackQuery):
    await callback.answer()
    await callback.message.edit_text(welcome_text(),
                                     reply_markup=welcome_markup(callback.from_user.id))

@app.on_message(filters.command("start"))
async def start_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    remember_user(user_id)
    missing = await missing_channels(client, user_id)
    if missing:
        return await message.reply_text(join_text(missing), reply_markup=join_markup(missing))
    await message.reply_text(welcome_text(), reply_markup=welcome_markup(user_id))

@app.on_callback_query(filters.regex("^joined_check$"))
async def joined_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    remember_user(user_id)
    missing = await missing_channels(client, user_id)
    if missing:
        try:
            await callback.message.edit_text(join_text(missing), reply_markup=join_markup(missing))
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
        return await message.reply_text(card("Force-Join Channels", [
            "📣 <b>Niyom:</b> <code>/addchannel @username</code> ba t.me link din."]))
    channels = load_channels()
    if channel in channels:
        return await message.reply_text(card("Force-Join Channels", [
            f"ℹ️ <b>{channel}</b> age thekei list-e ache."]))
    channels.append(channel)
    save_channels(channels)
    await message.reply_text(card("Force-Join Channels", [
        f"✅ <b>{channel}</b> force-join list-e add hoyeche.",
        f"📣 Mot channel: <b>{len(channels)}</b>ta"]))

@app.on_message(filters.command("delchannel"))
async def delchannel_cmd(client, message):
    if not is_admin(message.from_user.id if message.from_user else None):
        return
    channel = normalize_channel(_command_arg(message))
    if not channel:
        return await message.reply_text(card("Force-Join Channels", [
            "📣 <b>Niyom:</b> <code>/delchannel @username</code> ba t.me link din."]))
    channels = load_channels()
    if channel not in channels:
        return await message.reply_text(card("Force-Join Channels", [
            f"ℹ️ <b>{channel}</b> list-e nei."]))
    channels.remove(channel)
    save_channels(channels)
    lines = [f"🗑️ <b>{channel}</b> list theke delete hoyeche.",
             f"📣 Mot channel: <b>{len(channels)}</b>ta"]
    if not channels:
        lines.append("Force-join ekhon <b>off</b> (list khali).")
    await message.reply_text(card("Force-Join Channels", lines))

def channels_list_text(channels):
    if not channels:
        return card("Force-Join Channels", [
            "📣 Channel list khali.",
            "Force-join ekhon <b>off</b> ache.",
            "Add korte: <code>/addchannel @username</code>",
        ])
    lines = [f"📣 <b>{ch}</b>" for ch in channels]
    lines.append("Delete korte niche-r button chap din.")
    return card(f"Force-Join Channels ({len(channels)})", lines)

def channels_list_markup(channels):
    rows = [[InlineKeyboardButton(f"🗑️ Delete {ch}", callback_data=f"delch_{ch}")]
            for ch in channels]
    rows.append([InlineKeyboardButton("⬅️ Back", callback_data="admin_panel")])
    return InlineKeyboardMarkup(rows)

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

def stats_text():
    return card("Bot Stats", [
        f"👥 Mot user: <b>{len(load_users())}</b>",
        f"📣 Force-join channel: <b>{len(load_channels())}</b>ta",
    ])

@app.on_message(filters.command("stats"))
async def stats_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    if not is_admin(user_id):
        return await message.reply_text(card("Admin Only", ["⛔ Ei command sudhu admin-er jonno."]))
    await message.reply_text(stats_text())

# --- ADMIN PANEL (button system) ---
# /admin dile button panel, button chaple eki message edit hoye result.
# Non-admin /admin dile kichu na. Ager command-gulo-o thakbe.

def admin_panel_text():
    return card("Admin Panel", [
        "📊 <b>Stats</b> — mot user songkhya",
        "📣 <b>Channels</b> — force-join channel list/delete",
        "📢 <b>Broadcast</b> — sob user-ke message pathano",
    ], footer="Button chaple eki message-e result asbe")

def admin_panel_markup():
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("📊 Stats", callback_data="admin_stats"),
         InlineKeyboardButton("📣 Channels", callback_data="admin_channels")],
        [InlineKeyboardButton("📢 Broadcast", callback_data="admin_broadcast")],
        [InlineKeyboardButton("🏠 Home", callback_data="admin_home")],
    ])

def admin_back_markup():
    return InlineKeyboardMarkup([[
        InlineKeyboardButton("⬅️ Back", callback_data="admin_panel"),
        InlineKeyboardButton("🏠 Home", callback_data="admin_home"),
    ]])

@app.on_message(filters.command("admin"))
async def admin_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    if not is_admin(user_id):
        return
    await message.reply_text(admin_panel_text(), reply_markup=admin_panel_markup())

@app.on_callback_query(filters.regex("^admin_panel$"))
async def admin_panel_callback(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    await callback.answer()
    await callback.message.edit_text(admin_panel_text(),
                                     reply_markup=admin_panel_markup())

@app.on_callback_query(filters.regex("^admin_home$"))
async def admin_home_callback(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    await callback.answer()
    await callback.message.edit_text(
        welcome_text(), reply_markup=welcome_markup(callback.from_user.id))

@app.on_callback_query(filters.regex("^admin_stats$"))
async def admin_stats_callback(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    await callback.answer()
    await callback.message.edit_text(stats_text(),
                                     reply_markup=admin_back_markup())

@app.on_callback_query(filters.regex("^admin_channels$"))
async def admin_channels_callback(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    await callback.answer()
    channels = load_channels()
    await callback.message.edit_text(channels_list_text(channels),
                                     reply_markup=channels_list_markup(channels))

@app.on_callback_query(filters.regex("^admin_broadcast$"))
async def admin_broadcast_callback(client, callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer("Sudhu admin.", show_alert=True)
    await callback.answer()
    await callback.message.edit_text(
        card("Broadcast", [
            "Je message-ta sob user-ke pathate chan, sei message-e reply diye <code>/broadcast</code> likhun.",
            "Tarpor preview asbe.",
            "<b>✅ Confirm</b> chaplei sob user-ke jabe.",
            "<b>❌ Cancel</b> chaple batil hobe.",
        ]),
        reply_markup=admin_back_markup())

# pending broadcast per admin: {admin_id: (chat_id, message_id)}
pending_broadcast = {}

@app.on_message(filters.command("broadcast"))
async def broadcast_cmd(client, message):
    user_id = message.from_user.id if message.from_user else None
    if not is_admin(user_id):
        return await message.reply_text(card("Admin Only", ["⛔ Ei command sudhu admin-er jonno."]))
    replied = message.reply_to_message
    if not replied:
        return await message.reply_text(card("Broadcast", [
            "Je message-ta sob user-ke pathate chan, sei message-e reply diye <code>/broadcast</code> likhun.",
            "Tarpor preview-te <b>✅ Confirm</b> chaplei sob user-ke jabe.",
        ]))
    pending_broadcast[user_id] = (replied.chat.id, replied.id)
    markup = InlineKeyboardMarkup([[
        InlineKeyboardButton("✅ Confirm", callback_data="bc_confirm"),
        InlineKeyboardButton("❌ Cancel", callback_data="bc_cancel"),
    ]])
    try:
        await replied.copy(message.chat.id, reply_markup=markup)
    except Exception:
        await message.reply_text(card("Broadcast Preview", [
            "Uporer message-tai sob user-ke jabe.",
            "<b>✅ Confirm</b> chaple pathano shuru hobe.",
            "<b>❌ Cancel</b> chaple batil hobe.",
        ]), reply_markup=markup)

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
    try:
        await callback.message.edit_text(
            card("Broadcast", ["❌ Broadcast batil kora hoyeche."]),
            reply_markup=home_markup(callback.from_user.id))
    except Exception:
        await callback.message.reply_text(
            card("Broadcast", ["❌ Broadcast batil kora hoyeche."]),
            reply_markup=home_markup(callback.from_user.id))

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
    try:
        await callback.message.edit_text(card("Broadcast Shesh", [
            f"✅ Peyeche: <b>{sent}</b> jon",
            f"❌ Fail: <b>{failed}</b> jon",
        ]), reply_markup=home_markup(admin_id))
    except Exception:
        await callback.message.reply_text(card("Broadcast Shesh", [
            f"✅ Peyeche: <b>{sent}</b> jon",
            f"❌ Fail: <b>{failed}</b> jon",
        ]), reply_markup=home_markup(admin_id))

QUALITY_CONFIGS = {
    "low": {"crf": "30", "preset": "ultrafast", "b_v": "800k"},
    "med": {"crf": "24", "preset": "veryfast", "b_v": "1500k"},
    "high": {"crf": "20", "preset": "medium", "b_v": "3000k"},
}

# Customize: resolution (0 = Original) ar target size MB (0 = No limit)
CUSTOM_RESOLUTIONS = [360, 480, 720, 1080, 0]
CUSTOM_TARGET_MB = [10, 25, 50, 100, 200, 500, 1000, 2000, 0]
CUSTOM_AUDIO_KBPS = 128
# Pyrogram (MTProto) bot account diye sorbochcho 2 GB pathano jay,
# tai target size-er sima 2000 MB. Er beshi chaile card-e janano hobe.
MAX_TARGET_MB = 2048
MIN_TARGET_MB = 1

BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")

def parse_custom_size(text):
    """User-er lekha size poro: '5', '5 MB', '5MB', '5 mb', Bangla
    songkhya '৫ MB', '1.5 GB', '1.5GB', '500 KB'.
    Ferot (value, unit) — unit 'mb'/'gb'/'kb', shudhu songkhya hole
    unit None (MB na GB card-e button diye jiggesh korte hobe).
    Bujhte na parle None."""
    if text is None:
        return None
    t = str(text).strip().lower().translate(BANGLA_DIGITS)
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(kb|mb|gb)?", t)
    if not m:
        return None
    value = float(m.group(1))
    if value <= 0:
        return None
    return value, m.group(2)

def size_to_mb(value, unit):
    if unit == "gb":
        return value * 1024
    if unit == "kb":
        return value / 1024
    return value

def parse_custom_size_mb(text):
    """Unit shoho lekha hole MB-te nao, na hole None."""
    parsed = parse_custom_size(text)
    if not parsed or not parsed[1]:
        return None
    return size_to_mb(parsed[0], parsed[1])

def format_size_mb(mb):
    if not mb:
        return "No limit"
    mb = float(mb)
    if mb >= 1024:
        gb = mb / 1024
        return f"{gb:g} GB"
    return f"{mb:g} MB"

def scale_filter(resolution):
    """Height thik resolution-e nao, aspect thik rekhe. Customize pothe
    boro korar badha nei: chhoto video 720p/1080p bachle upscale hobe.
    force_divisible_by=2 diye width/height jora songkhya thakbe."""
    return f"scale=-2:{int(resolution)}:force_divisible_by=2"

def calc_target_video_kbps(target_mb, duration):
    """Target size theke video bitrate (kbps). Audio 128k baad,
    container-er jonno 5% nirapod margin. Duration na janle None."""
    if not target_mb or not duration or duration <= 0:
        return None
    total_bits = float(target_mb) * 1024 * 1024 * 8
    video_bps = total_bits * 0.95 / float(duration) - CUSTOM_AUDIO_KBPS * 1000
    return max(100, int(video_bps // 1000))

def build_ffmpeg_args(file_path, output_path, quality, duration,
                      custom_resolution=0, custom_target_mb=0):
    args = ["ffmpeg", "-i", file_path]
    if quality == "custom":
        if custom_resolution:
            args += ["-vf", scale_filter(custom_resolution)]
        args += ["-c:v", "libx264", "-preset", "veryfast"]
        kbps = calc_target_video_kbps(custom_target_mb, duration)
        if kbps:
            # CBR + filler: na hole sohoj video-te encoder target bitrate
            # use-i kore na, file target-er cheye onek chhoto theke jay
            # (boro size chaileo bare na). minrate=maxrate ar nal-hrd=cbr
            # dile file sotti target size-er kachakachi hoy.
            args += ["-b:v", f"{kbps}k", "-minrate", f"{kbps}k",
                     "-maxrate", f"{kbps}k", "-bufsize", f"{kbps}k",
                     "-x264-params", "nal-hrd=cbr"]
        else:
            # Size bola nei ba duration jana nei: CRF poddhati
            args += ["-crf", "23"]
    else:
        cfg = QUALITY_CONFIGS[quality]
        args += ["-c:v", "libx264",
                 "-crf", str(cfg["crf"]), "-preset", cfg["preset"],
                 "-b:v", cfg["b_v"], "-maxrate", cfg["b_v"], "-bufsize", "2M"]
    args += ["-c:a", "aac", "-b:a", "128k", "-pix_fmt", "yuv420p",
             "-progress", "pipe:1", "-nostats", "-y", output_path]
    return args

def quality_label(quality, job=None):
    if quality != "custom":
        return quality
    job = job or {}
    res = job.get("custom_resolution") or 0
    target = job.get("custom_target_mb") or 0
    res_text = f"{res}p" if res else "Original"
    size_text = format_size_mb(target)
    return f"custom {res_text} · {size_text}"

def quality_markup(message_id):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("Low Compression", callback_data=f"comp_low_{message_id}")],
        [InlineKeyboardButton("Medium", callback_data=f"comp_med_{message_id}")],
        [InlineKeyboardButton("High Compression", callback_data=f"comp_high_{message_id}")],
        [InlineKeyboardButton("⚙️ Customize", callback_data=f"cust_{message_id}")],
        [InlineKeyboardButton("Set Thumbnail (Send Image)", callback_data="set_thumb")],
        [InlineKeyboardButton("❌ Cancel", callback_data=f"cancel_task_{message_id}")],
    ])

def resolution_markup(message_id):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("360p", callback_data=f"custres_360_{message_id}")],
        [InlineKeyboardButton("480p", callback_data=f"custres_480_{message_id}")],
        [InlineKeyboardButton("720p", callback_data=f"custres_720_{message_id}")],
        [InlineKeyboardButton("1080p", callback_data=f"custres_1080_{message_id}")],
        [InlineKeyboardButton("Original", callback_data=f"custres_0_{message_id}")],
        [InlineKeyboardButton("⬅️ Back", callback_data=f"custback_{message_id}"),
         InlineKeyboardButton("❌ Cancel", callback_data=f"cancel_task_{message_id}")],
    ])

def target_size_markup(message_id, resolution):
    rows = [[InlineKeyboardButton(label, callback_data=f"custsize_{resolution}_{mb}_{message_id}")]
            for label, mb in [("10 MB", 10), ("25 MB", 25), ("50 MB", 50),
                              ("100 MB", 100), ("200 MB", 200), ("500 MB", 500),
                              ("1 GB", 1000), ("2 GB", 2000), ("No limit", 0)]]
    rows.append([InlineKeyboardButton("✏️ Nijer size likhun",
                                      callback_data=f"custtext_{resolution}_{message_id}")])
    rows.append([InlineKeyboardButton("⬅️ Back", callback_data=f"cust_{message_id}"),
                 InlineKeyboardButton("❌ Cancel", callback_data=f"cancel_task_{message_id}")])
    return InlineKeyboardMarkup(rows)

def custom_size_prompt_markup(message_id, resolution):
    return InlineKeyboardMarkup([
        [InlineKeyboardButton("⬅️ Back", callback_data=f"custsizeback_{resolution}_{message_id}"),
         InlineKeyboardButton("❌ Cancel", callback_data=f"cancel_task_{message_id}")],
    ])

def custom_size_prompt_text(job, resolution):
    res_text = f"{resolution}p" if resolution else "Original"
    return card("Customize", [
        f"🎬 <b>File:</b> <code>{html.escape(str(job.get('file_name') or 'video.mp4'))}</code>",
        f"📺 <b>Resolution:</b> {res_text}",
        "✏️ <b>Target size likhe pathan</b> — jemon <code>200 MB</code>, <code>5 MB</code> ba <code>1.5 GB</code>.",
        "Shudhu songkhya likhle MB na GB, button diye jiggesh korbo.",
        f"📦 Sima: {MIN_TARGET_MB} MB theke {format_size_mb(MAX_TARGET_MB)} porjonto (Telegram bot-er upload sima).",
        "ℹ️ Boro size dile file boro hobe, kintu asol quality/detail barbe na.",
    ], footer="Size likhe message pathan, ba Back chapen")

def file_card_text(file_name, file_size):
    return card("File Received", [
        f"🎬 <b>File:</b> <code>{html.escape(str(file_name or 'video.mp4'))}</code>",
        f"📦 <b>Size:</b> {humanbytes(file_size)}",
        "⚙️ Quality bachun, ba <b>Customize</b>-e resolution ar target size din.",
    ], footer="Button chaple kaj shuru hobe")

def file_received_text(file):
    return file_card_text(file.file_name, file.file_size)

@app.on_message(filters.video | filters.document)
async def handle_video(client, message: Message):
    user_id = message.from_user.id

    # Check if document is a video
    file = message.video or message.document
    if message.document and not (file.mime_type or "").startswith("video/"):
        return

    remember_user(user_id)
    missing = await missing_channels(client, user_id)
    if missing:
        return await message.reply_text(join_text(missing), reply_markup=join_markup(missing))

    # Kajer hisab save, jate restart holeo kaj hariye na jay.
    prev = user_data.get(user_id, {})
    upsert_job({
        "user_id": user_id,
        "chat_id": message.chat.id,
        "message_id": message.id,
        "quality": None,
        "custom_resolution": None,
        "custom_target_mb": None,
        "stage": "waiting_quality",
        "thumb_path": prev.get("thumb"),
        "thumb_message_id": prev.get("thumb_message_id"),
        "file_name": file.file_name or "video.mp4",
        "file_size": file.file_size,
        "partial_path": partial_path_for(user_id, message.id),
        "downloaded_bytes": (os.path.getsize(partial_path_for(user_id, message.id))
                             if os.path.exists(partial_path_for(user_id, message.id)) else 0),
    })

    # Initialize user state (cholti task thakle seta noshto hobe na)
    user_data[user_id] = {
        "video_msg": message,
        "thumb": prev.get("thumb"),
        "thumb_message_id": prev.get("thumb_message_id"),
        "task": prev.get("task", False),
    }

    await message.reply_text(file_received_text(file),
                             reply_markup=quality_markup(message.id))

@app.on_message(filters.photo)
async def handle_thumb(client, message: Message):
    user_id = message.from_user.id
    if user_id not in user_data:
        user_data[user_id] = {}

    path = os.path.join(DOWNLOAD_DIR, f"thumb_{user_id}.jpg")
    await message.download(file_name=path)
    user_data[user_id]["thumb"] = path
    user_data[user_id]["thumb_message_id"] = message.id
    # Baki job-gulo-teo thumbnail-er hisab save thakuk
    for job in load_jobs():
        if int(job["user_id"]) == int(user_id) and job.get("stage") in ("waiting_quality", "queued"):
            update_job(user_id, job["chat_id"], job["message_id"],
                       thumb_path=path, thumb_message_id=message.id)
    await message.reply_text(card("Thumbnail", [
        "✅ <b>Thumbnail saved!</b>",
        "🖼️ It will be applied to your next compression."]),
        reply_markup=home_markup(user_id))


# --- ORDHEK DOWNLOAD RESUME ---
# Pyrogram stream_media-r offset byte noy, 1 MiB chunk hisabe. Tai partial
# file-er size theke chunk offset ber kore prothom chunk-er ager ongsho
# kete baki-ta append kora hoy. Restart hole ordhek thekei continue.
CHUNK_SIZE = 1024 * 1024

class JobCancelled(Exception):
    pass

def partial_path_for(user_id, message_id):
    return os.path.join(DOWNLOAD_DIR, f"{user_id}_{message_id}_input.mp4.part")

async def _stream_to_partial(client, video_msg, partial_path, have, total,
                             user_id, chat_id, message_id, status_msg):
    """have byte theke stream kore partial-e append. Mot byte ferot dey."""
    offset_chunks = have // CHUNK_SIZE
    skip = have - offset_chunks * CHUNK_SIZE
    start_time = time.time()
    done = have
    with open(partial_path, "ab") as f:
        async for chunk in client.stream_media(video_msg, offset=offset_chunks):
            if skip:
                chunk = chunk[skip:]
                skip = 0
                if not chunk:
                    continue
            f.write(chunk)
            f.flush()
            done += len(chunk)
            # Cancel hole job muche jay, tokhon theme partial muchte hobe
            if find_job(user_id, chat_id, message_id) is None:
                raise JobCancelled()
            update_job(user_id, chat_id, message_id,
                       partial_path=partial_path, downloaded_bytes=done)
            if total:
                await progress_bar(done, total, "📥 <b>Downloading:</b>",
                                   status_msg, start_time, base=have)
    return done

async def download_with_resume(client, user_id, chat_id, video_msg, file_path, status_msg):
    """Chunked download, ordhek thakle sekhan thekei. Shesh hole .part
    theke asol naam. Offset poddhati fail hole goda theke fallback."""
    message_id = video_msg.id
    media = getattr(video_msg, "video", None) or getattr(video_msg, "document", None)
    total = getattr(media, "file_size", None) or 0
    partial_path = partial_path_for(user_id, message_id)
    have = os.path.getsize(partial_path) if os.path.exists(partial_path) else 0
    if total and have > total:
        print(f"[RESUME-DL] partial size ({have}) mot size ({total})-er beshi, goda theke nambe")
        have = 0
        os.remove(partial_path)
    update_job(user_id, chat_id, message_id, stage="downloading",
               partial_path=partial_path, downloaded_bytes=have,
               file_size=total or None)
    if total and have == total:
        print(f"[RESUME-DL] puro file-i nama ache ({have} byte), download lagbe na")
    else:
        if have:
            print(f"[RESUME-DL] ordhek download paoa geche {have}/{total} byte, sekhan thekei continue")
        try:
            done = await _stream_to_partial(client, video_msg, partial_path, have, total,
                                            user_id, chat_id, message_id, status_msg)
        except JobCancelled:
            raise
        except Exception as e:
            print(f"[RESUME-DL] offset stream fail ({e}), goda theke download hobe")
            with open(partial_path, "wb"):
                pass
            update_job(user_id, chat_id, message_id, downloaded_bytes=0)
            try:
                done = await _stream_to_partial(client, video_msg, partial_path, 0, total,
                                                user_id, chat_id, message_id, status_msg)
            except JobCancelled:
                raise
            except Exception as e2:
                print(f"[RESUME-DL] stream fail ({e2}), download_media fallback")
                start_time = time.time()
                await video_msg.download(
                    file_name=file_path,
                    progress=progress_bar,
                    progress_args=("📥 <b>Downloading:</b>", status_msg, start_time))
                try:
                    os.remove(partial_path)
                except Exception:
                    pass
                return file_path
        if total and done != total:
            raise Exception(f"Download incomplete: {done}/{total} byte")
    os.replace(partial_path, file_path)
    update_job(user_id, chat_id, message_id, downloaded_bytes=total or have)
    return file_path

async def run_compression(client, user_id, chat_id, video_msg, quality, status_msg):
    """Download -> compress -> upload. Stage jobs.json-e update hoy,
    shesh hole job muche jay. Restart hole resume_jobs abar ekhan thekei
    (download theke) shuru kore."""
    message_id = video_msg.id
    file_path = os.path.join(DOWNLOAD_DIR, f"{user_id}_{message_id}_input.mp4")
    output_path = os.path.join(DOWNLOAD_DIR, f"{user_id}_{message_id}_compressed.mp4")
    user_data.setdefault(user_id, {})["task"] = True
    partial_path = partial_path_for(user_id, message_id)
    try:
        # 1. Download Video (ordhek thakle sekhan thekei continue)
        update_job(user_id, chat_id, message_id, quality=quality, stage="downloading")
        await status_msg.edit_text(card("Downloading", ["📥 Video download hocche..."]))
        await download_with_resume(client, user_id, chat_id, video_msg,
                                   file_path, status_msg)

        # 2. Compress Video (asol ogrogoti-r 10-box loading bar)
        update_job(user_id, chat_id, message_id, stage="compressing")
        duration = await get_duration(file_path)
        job = find_job(user_id, chat_id, message_id) or {}
        ffmpeg_args = build_ffmpeg_args(
            file_path, output_path, quality, duration,
            custom_resolution=job.get("custom_resolution") or 0,
            custom_target_mb=job.get("custom_target_mb") or 0)
        rc, err = await run_ffmpeg_progress(
            ffmpeg_args, duration, quality_label(quality, job), status_msg,
            user_id, chat_id, message_id,
            output_path=output_path,
            input_size=os.path.getsize(file_path) if os.path.exists(file_path) else 0)
        if rc != 0:
            raise Exception(f"FFmpeg error: {err.decode(errors='ignore')[-200:]}")

        # 3. Upload Video
        update_job(user_id, chat_id, message_id, stage="uploading")
        await status_msg.edit_text(card("Uploading", ["📤 Compressed video upload hocche..."]))
        start_time = time.time()
        orig_size = os.path.getsize(file_path)
        new_size = os.path.getsize(output_path)
        saving = ((orig_size - new_size) / orig_size) * 100 if orig_size else 0

        job = find_job(user_id, chat_id, message_id) or {}
        thumb = user_data.get(user_id, {}).get("thumb") or job.get("thumb_path")
        if thumb and not os.path.exists(thumb):
            thumb = None

        await client.send_video(
            chat_id=chat_id,
            video=output_path,
            caption=card("Compression Complete", [
                f"📁 <b>Original:</b> {humanbytes(orig_size)}",
                f"📉 <b>Compressed:</b> {humanbytes(new_size)}",
                f"✨ <b>Saved:</b> {saving:.1f}%",
                f"⚙️ <b>Quality:</b> {quality_label(quality, job)}",
            ]),
            thumb=thumb,
            progress=progress_bar,
            progress_args=("📤 <b>Uploading:</b>", status_msg, start_time)
        )
        await status_msg.delete()
        remove_job(user_id, chat_id, message_id)
        return True
    except JobCancelled:
        # Cancel hole partial-o muche jabe, error message noy
        try:
            os.remove(partial_path)
        except Exception:
            pass
        return False
    except Exception as e:
        # Error hole job rekhe dile prottek restart-e abar fail korbe,
        # tai muche diye user-ke janiye dao.
        remove_job(user_id, chat_id, message_id)
        try:
            os.remove(partial_path)
        except Exception:
            pass
        try:
            await client.send_message(chat_id, card("Error", [
                "❌ Kaj-ta shesh kora jayni.",
                f"<code>{html.escape(str(e))}</code>",
                "Video-ta abar pathiye try korun."]))
        except Exception:
            pass
        return False
    finally:
        if user_id in user_data:
            user_data[user_id]["task"] = False
        for path in (file_path, output_path):
            try:
                if os.path.exists(path):
                    os.remove(path)
            except Exception:
                pass

async def process_queued_jobs(client, user_id):
    """Ek-i user-er queue-te thaka job por por chalao."""
    while True:
        queued = [j for j in load_jobs()
                  if int(j["user_id"]) == int(user_id)
                  and j.get("stage") == "queued" and j.get("quality")]
        if not queued:
            return
        queued.sort(key=lambda j: j.get("created_at", 0))
        job = queued[0]
        video_msg = await fetch_job_message(client, job)
        if video_msg is None:
            continue  # fetch_job_message job muche user-ke janiye diyeche
        status_msg = await client.send_message(
            job["chat_id"], card("Queue", ["⏳ Queue-r kaj shuru hoyeche..."]))
        await run_compression(client, user_id, job["chat_id"], video_msg,
                              job["quality"], status_msg)

async def fetch_job_message(client, job):
    """Asol video message ene dao. Na paoa gele job muche user-ke bolo."""
    user_id, chat_id, message_id = job["user_id"], job["chat_id"], job["message_id"]
    try:
        video_msg = await client.get_messages(chat_id, message_id)
    except Exception as e:
        print(f"[RESUME] message ana jayni ({chat_id}/{message_id}): {e}")
        video_msg = None
    file = None
    if video_msg is not None and not getattr(video_msg, "empty", False):
        file = getattr(video_msg, "video", None) or getattr(video_msg, "document", None)
        if getattr(video_msg, "document", None) and not (file.mime_type or "").startswith("video/"):
            file = None
    if not file:
        remove_job(user_id, chat_id, message_id)
        try:
            await client.send_message(chat_id, card("Video Paoya Jayni", [
                "⚠️ Ager video-ta ar paoa jacche na.",
                "Dayakore video-ta abar pathan, ami compress kore dibo."]))
        except Exception:
            pass
        return None
    return video_msg

async def restore_thumbnail(client, job):
    """Save kora thumbnail file na thakle asol photo message theke ano."""
    user_id = job["user_id"]
    path = job.get("thumb_path") or os.path.join(DOWNLOAD_DIR, f"thumb_{user_id}.jpg")
    if os.path.exists(path):
        user_data.setdefault(user_id, {})["thumb"] = path
        return path
    thumb_msg_id = job.get("thumb_message_id")
    if thumb_msg_id:
        try:
            thumb_msg = await client.get_messages(job["chat_id"], thumb_msg_id)
            if thumb_msg is not None and getattr(thumb_msg, "photo", None):
                await thumb_msg.download(file_name=path)
                user_data.setdefault(user_id, {})["thumb"] = path
                user_data[user_id]["thumb_message_id"] = thumb_msg_id
                return path
        except Exception as e:
            print(f"[RESUME] thumbnail ana jayni: {e}")
    return None

async def resume_jobs(client):
    """Bot start-e baki kaj por por abar shuru koro."""
    jobs = load_jobs()
    if not jobs:
        return
    jobs.sort(key=lambda j: j.get("created_at", 0))
    print(f"[RESUME] {len(jobs)}-ta baki kaj paoa geche, abar shuru hocche")
    for job in jobs:
        # Majhkhane kaj shesh/batil hoye gele skip
        if find_job(job["user_id"], job["chat_id"], job["message_id"]) is None:
            continue
        user_id, chat_id = job["user_id"], job["chat_id"]
        video_msg = await fetch_job_message(client, job)
        if video_msg is None:
            continue
        await restore_thumbnail(client, job)
        user_data.setdefault(user_id, {})["video_msg"] = video_msg
        quality = job.get("quality")
        if not quality or (quality not in QUALITY_CONFIGS and quality != "custom"):
            update_job(user_id, chat_id, job["message_id"],
                       awaiting_custom_size=False)
            # Quality bacha hoyni, button abar pathao
            file = video_msg.video or video_msg.document
            try:
                await client.send_message(
                    chat_id,
                    card("Bot Restart", [
                        "♻️ Bot restart hoyeche, apnar ager video-ta ache.",
                        f"🎬 <b>File:</b> <code>{html.escape(str(file.file_name or 'video.mp4'))}</code>",
                        f"📦 <b>Size:</b> {humanbytes(file.file_size)}",
                        "⚙️ Quality bachun, ba <b>Customize</b>-e resolution ar target size din.",
                    ], footer="Button chaple kaj shuru hobe"),
                    reply_markup=quality_markup(video_msg.id),
                    reply_to_message_id=video_msg.id)
            except Exception as e:
                print(f"[RESUME] quality button pathano jayni: {e}")
            continue
        try:
            status_msg = await client.send_message(
                chat_id,
                card("Bot Restart", [
                    "♻️ Bot restart hoyeche, apnar ager kaj abar shuru hoyeche..."]),
                reply_to_message_id=video_msg.id)
        except Exception:
            status_msg = await client.send_message(
                chat_id, card("Bot Restart", [
                    "♻️ Bot restart hoyeche, apnar ager kaj abar shuru hoyeche..."]))
        await run_compression(client, user_id, chat_id, video_msg, quality, status_msg)
        await process_queued_jobs(client, user_id)

async def start_job(client, callback, quality, message_id, extra_fields=None):
    """Quality (ba customize) bacha hole kaj shuru ba queue-te rakho.
    Bachai jobs.json-e save thake, resume-eo eki thakbe."""
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id

    async def edit_status(text):
        return await callback.message.edit_text(text)

    async def answer(text, alert=False):
        return await callback.answer(text, show_alert=alert)

    await start_job_common(client, user_id, chat_id, quality, message_id,
                           extra_fields, edit_status, answer)

async def start_job_common(client, user_id, chat_id, quality, message_id,
                           extra_fields, edit_status, answer):
    extra_fields = extra_fields or {}
    job = find_job(user_id, chat_id, message_id) if message_id else None
    if job is None:
        # Purono button (message_id chara) hole memory-r video diye job banao
        video_msg = user_data.get(user_id, {}).get("video_msg")
        if not video_msg:
            return await answer("No active file found. Send the video again.", True)
        message_id = video_msg.id
        job = upsert_job({
            "user_id": user_id, "chat_id": chat_id, "message_id": message_id,
            "quality": quality, "stage": "waiting_quality",
            "thumb_path": user_data.get(user_id, {}).get("thumb"),
            "thumb_message_id": user_data.get(user_id, {}).get("thumb_message_id"),
            **extra_fields,
        })
    else:
        video_msg = await fetch_job_message(client, job)
        if video_msg is None:
            return await answer("Video-ta ar paoa jacche na. Abar pathan.", True)

    # Onno kaj cholle queue-te rakho, shesh hole nijei shuru hobe
    if user_data.get(user_id, {}).get("task"):
        update_job(user_id, chat_id, message_id, quality=quality,
                   stage="queued", awaiting_custom_size=False, **extra_fields)
        await answer("Queue-te rakha hoyeche.")
        return await edit_status(card("Queue", [
            "⏳ <b>Queue-te ache.</b>",
            "Ager kaj shesh holei eta nije shuru hobe."]))

    update_job(user_id, chat_id, message_id, quality=quality,
               stage="downloading", awaiting_custom_size=False, **extra_fields)
    user_data.setdefault(user_id, {})["video_msg"] = video_msg
    status_msg = await edit_status(
        card("Please Wait", ["⏳ Kaj shuru hocche..."]))
    await run_compression(client, user_id, chat_id, video_msg, quality, status_msg)
    await process_queued_jobs(client, user_id)

@app.on_callback_query(filters.regex("^comp_"))
async def compression_callback(client, callback: CallbackQuery):
    parts = callback.data.split("_")
    quality = parts[1] if len(parts) > 1 else ""
    if quality not in QUALITY_CONFIGS:
        return await callback.answer("Bujhte parini. Video-ta abar pathan.", show_alert=True)
    message_id = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    await start_job(client, callback, quality, message_id,
                    {"custom_resolution": None, "custom_target_mb": None})

@app.on_callback_query(filters.regex(r"^cust_\d+$"))
async def customize_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id
    message_id = int(callback.data.split("_")[1])
    job = find_job(user_id, chat_id, message_id)
    if job is None:
        return await callback.answer("No active file found. Send the video again.", show_alert=True)
    await callback.answer()
    await callback.message.edit_text(
        card("Customize", [
            f"🎬 <b>File:</b> <code>{html.escape(str(job.get('file_name') or 'video.mp4'))}</code>",
            f"📦 <b>Size:</b> {humanbytes(job.get('file_size'))}",
            "📺 Prothome <b>resolution</b> bachun:",
            "Chhoto video boro resolution bachle upscale-o hobe.",
        ], footer="⬅️ Back chaple quality screen-e ferot"),
        reply_markup=resolution_markup(message_id))

@app.on_callback_query(filters.regex(r"^custback_\d+$"))
async def customize_back_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id
    message_id = int(callback.data.split("_")[1])
    job = find_job(user_id, chat_id, message_id)
    if job is None:
        return await callback.answer("No active file found. Send the video again.", show_alert=True)
    await callback.answer()
    await callback.message.edit_text(
        file_card_text(job.get("file_name"), job.get("file_size")),
        reply_markup=quality_markup(message_id))

@app.on_callback_query(filters.regex(r"^custres_\d+_\d+$"))
async def customize_resolution_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id
    _, resolution, message_id = callback.data.split("_")
    resolution, message_id = int(resolution), int(message_id)
    if resolution not in CUSTOM_RESOLUTIONS:
        return await callback.answer("Bujhte parini. Video-ta abar pathan.", show_alert=True)
    if find_job(user_id, chat_id, message_id) is None:
        return await callback.answer("No active file found. Send the video again.", show_alert=True)
    update_job(user_id, chat_id, message_id, custom_resolution=resolution)
    await callback.answer()
    res_text = f"{resolution}p" if resolution else "Original"
    job = find_job(user_id, chat_id, message_id) or {}
    await callback.message.edit_text(
        card("Customize", [
            f"🎬 <b>File:</b> <code>{html.escape(str(job.get('file_name') or 'video.mp4'))}</code>",
            f"📺 <b>Resolution:</b> {res_text}",
            "📦 Ebar <b>target file size</b> bachun:",
            "Original-er cheye boro size dile file boro-o hobe, asol quality barbe na.",
            f"📦 Sima {format_size_mb(MAX_TARGET_MB)} porjonto, ba nijer size likhun.",
        ], footer="⬅️ Back chaple resolution abar bacha jabe"),
        reply_markup=target_size_markup(message_id, resolution))

@app.on_callback_query(filters.regex(r"^custsize_\d+_\d+_\d+$"))
async def customize_size_callback(client, callback: CallbackQuery):
    _, resolution, target_mb, message_id = callback.data.split("_")
    resolution, target_mb, message_id = int(resolution), int(target_mb), int(message_id)
    if resolution not in CUSTOM_RESOLUTIONS or target_mb not in CUSTOM_TARGET_MB:
        return await callback.answer("Bujhte parini. Video-ta abar pathan.", show_alert=True)
    await start_job(client, callback, "custom", message_id,
                    {"custom_resolution": resolution,
                     "custom_target_mb": target_mb})

@app.on_callback_query(filters.regex(r"^custtext_\d+_\d+$"))
async def customize_text_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id
    _, resolution, message_id = callback.data.split("_")
    resolution, message_id = int(resolution), int(message_id)
    if resolution not in CUSTOM_RESOLUTIONS:
        return await callback.answer("Bujhte parini. Video-ta abar pathan.", show_alert=True)
    job = find_job(user_id, chat_id, message_id)
    if job is None:
        return await callback.answer("No active file found. Send the video again.", show_alert=True)
    # Bachai jobs.json-e save: restart holeo size lekhar opekkha thakbe
    update_job(user_id, chat_id, message_id, custom_resolution=resolution,
               awaiting_custom_size=True)
    await callback.answer()
    await callback.message.edit_text(
        custom_size_prompt_text(job, resolution),
        reply_markup=custom_size_prompt_markup(message_id, resolution))

@app.on_callback_query(filters.regex(r"^custsizeback_\d+_\d+$"))
async def customize_size_back_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id
    _, resolution, message_id = callback.data.split("_")
    resolution, message_id = int(resolution), int(message_id)
    job = find_job(user_id, chat_id, message_id)
    if job is None:
        return await callback.answer("No active file found. Send the video again.", show_alert=True)
    update_job(user_id, chat_id, message_id, awaiting_custom_size=False)
    await callback.answer()
    res_text = f"{resolution}p" if resolution else "Original"
    await callback.message.edit_text(
        card("Customize", [
            f"🎬 <b>File:</b> <code>{html.escape(str(job.get('file_name') or 'video.mp4'))}</code>",
            f"📺 <b>Resolution:</b> {res_text}",
            "📦 Ebar <b>target file size</b> bachun:",
            "Original-er cheye boro size dile file boro-o hobe, asol quality barbe na.",
            f"📦 Sima {format_size_mb(MAX_TARGET_MB)} porjonto, ba nijer size likhun.",
        ], footer="⬅️ Back chaple resolution abar bacha jabe"),
        reply_markup=target_size_markup(message_id, resolution))

@app.on_callback_query(filters.regex(r"^custunit_(mb|gb)_[0-9p]+_\d+_\d+$"))
async def customize_unit_callback(client, callback: CallbackQuery):
    _, unit, value_code, resolution, message_id = callback.data.split("_")
    resolution, message_id = int(resolution), int(message_id)
    try:
        value = float(value_code.replace("p", "."))
    except ValueError:
        return await callback.answer("Bujhte parini. Size-ta abar likhun.", show_alert=True)
    target_mb = size_to_mb(value, unit)
    if target_mb < MIN_TARGET_MB or target_mb > MAX_TARGET_MB:
        return await callback.answer(
            f"Size sima {MIN_TARGET_MB} MB theke {format_size_mb(MAX_TARGET_MB)}. Abar likhun.",
            show_alert=True)
    if float(target_mb).is_integer():
        target_mb = int(target_mb)
    await start_job(client, callback, "custom", message_id,
                    {"custom_resolution": resolution,
                     "custom_target_mb": target_mb})

@app.on_message(filters.text & ~filters.command(
    ["start", "addchannel", "delchannel", "channels", "stats",
     "admin", "broadcast"]))
async def handle_custom_size_text(client, message: Message):
    """Customize-e nijer size lekhar opekkha thakle ei text-i size."""
    if not message.from_user:
        return
    user_id = message.from_user.id
    chat_id = message.chat.id
    job = None
    for item in load_jobs():
        if (int(item["user_id"]) == int(user_id)
                and int(item["chat_id"]) == int(chat_id)
                and item.get("awaiting_custom_size")):
            job = item
            break
    if job is None:
        return
    resolution = job.get("custom_resolution") or 0
    message_id = job["message_id"]
    parsed = parse_custom_size(message.text)
    target_mb = None
    if parsed and parsed[1]:
        target_mb = size_to_mb(parsed[0], parsed[1])
    if parsed and not parsed[1]:
        # Shudhu songkhya: MB na GB bujha jay na, button diye jiggesh
        value = parsed[0]
        value_text = f"{value:g}"
        value_code = value_text.replace(".", "p")
        return await message.reply_text(card("Customize", [
            f"🤔 <b>{value_text}</b> — MB na GB?",
            "Button chepe bachun, tarpor kaj shuru hobe.",
        ], footer="MB/GB likhe dile sorasori nebo"),
            reply_markup=InlineKeyboardMarkup([
                [InlineKeyboardButton(f"{value_text} MB",
                                      callback_data=f"custunit_mb_{value_code}_{resolution}_{message_id}"),
                 InlineKeyboardButton(f"{value_text} GB",
                                      callback_data=f"custunit_gb_{value_code}_{resolution}_{message_id}")],
                [InlineKeyboardButton("⬅️ Back", callback_data=f"custsizeback_{resolution}_{message_id}"),
                 InlineKeyboardButton("❌ Cancel", callback_data=f"cancel_task_{message_id}")],
            ]))
    if target_mb is None or target_mb < MIN_TARGET_MB or target_mb > MAX_TARGET_MB:
        return await message.reply_text(card("Customize", [
            "⚠️ Size-ta bujhte parini, ba simar baire.",
            f"✏️ {MIN_TARGET_MB} MB theke {format_size_mb(MAX_TARGET_MB)}-er moddhe likhun — jemon <code>200 MB</code> ba <code>1.5 GB</code>.",
        ], footer="Abar size likhun, ba Back chapen"),
            reply_markup=custom_size_prompt_markup(message_id, resolution))
    if float(target_mb).is_integer():
        target_mb = int(target_mb)

    status_holder = {}
    async def edit_status(text):
        if "msg" not in status_holder:
            status_holder["msg"] = await message.reply_text(text)
        else:
            await status_holder["msg"].edit_text(text)
        return status_holder["msg"]

    async def answer(text, alert=False):
        await message.reply_text(card("Customize", [f"⚠️ {html.escape(str(text))}"]))

    await start_job_common(client, user_id, chat_id, "custom", message_id,
                           {"custom_resolution": resolution,
                            "custom_target_mb": target_mb},
                           edit_status, answer)

@app.on_callback_query(filters.regex("^cancel_task"))
async def cancel_callback(client, callback: CallbackQuery):
    user_id = callback.from_user.id
    chat_id = callback.message.chat.id
    parts = callback.data.split("_")
    message_id = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    if message_id:
        remove_job(user_id, chat_id, message_id)
        try:
            os.remove(partial_path_for(user_id, message_id))
        except Exception:
            pass
    else:
        for job in load_jobs():
            if int(job["user_id"]) == int(user_id) and job.get("stage") == "waiting_quality":
                remove_job(user_id, job["chat_id"], job["message_id"])
                try:
                    os.remove(partial_path_for(user_id, job["message_id"]))
                except Exception:
                    pass
    if not any(int(j["user_id"]) == int(user_id) for j in load_jobs()):
        user_data.pop(user_id, None)
    await callback.message.edit_text(card("Cancelled", [
        "❌ Task cancelled.",
        "🧹 Temporary data cleared."]),
        reply_markup=home_markup(user_id))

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
    asyncio.create_task(resume_jobs(app))
    await asyncio.Event().wait()

if __name__ == "__main__":
    loop = asyncio.get_event_loop()
    loop.run_until_complete(main())