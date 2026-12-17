# Bot Style — Msk (note, 2026-12-16)

Next time সব command/screen এমন করেই বানানো হবে (TelebotCreator video style):

1. **Heading** — বড় heading, তারপর category heading
2. **Dropdown row** — প্রত্যেক item dropdown row, click-এ expand, আবার click-এ বন্ধ; **একটা খুললে বাকি বন্ধ** (accordion, `<details name="...">` group); summary-তে বাড়তি ⌄ চিহ্ন নয়, শুধু Telegram-এর নিজের arrow (Msk 2026-12-17)
3. **📋 Copy pill button** — যেখানে copy করার কিছু আছে, pill button, tap-এই copy (Help-e Copy Help nai, category button-o na, **নিজের Show more button/paging-o না** (Msk 2026-12-17 22:54) — Help এক message-এই dropdown row button আগের মতো, Show more কার্ডের ভিতরে Telegram-এর নিজেরটাই, কার্ডের বাইরে আলাদা inline button না; শুধু শেষে Back/Main Menu footer)
4. **Rich card** — heading, bold, bullets, links, file/media এক card-এ, footer
5. Ephemeral edit-in-place inline flow (step, button grid, chips, Back, result, Revert) আগের মতোই
6. বাড়তি লেখা না — শুধু main content; English command/button নাম, Bangla explanation
7. লম্বা screen partial-first: **আগে full screen জুড়ে partial/category dropdown, তারপর Show more row** — heading-এর পরেই Show more না, inline button-ও না (⌄ details row / Telegram Show more); Help-এ compact heading + হালকা html যাতে প্রথম screen full screen জুড়ে dropdown row দেখায়, তারপর Telegram-এর Show more; ছোট text-এ expand না
8. Toggle screen-এ ON/OFF list + edit-in-place, green=ON red=OFF; time `15/12/2026, 2:10 AM` (Asia/Dhaka)
9. **ঘর/table সাজানো** — details ঘরে ঘরে table-এ, EN/BN মিলাইয়া label (Work — কী কাজ করে / Path — কিভাবে যাবা / Who — কে পারবে); English নাম, Bangla explanation; **পুরা text, অর্ধেক/truncate (…) না** — লম্বা details complete রাইখাই ছোট কইরা লিখবা যাতে এক message-এ ধরে
10. **Show more সবসময় full screen-এর পর** (Msk 2026-12-16) — লম্বা screen-এ প্রথমে full screen partial, তারপর Show more row; Help-এ dropdown row full screen জুড়ে, তারপর কার্ডের ভিতরে Telegram-এর নিজের Show more — নিজের Show more button বসানো যাবে না (Msk 2026-12-17)
