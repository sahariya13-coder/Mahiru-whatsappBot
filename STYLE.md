# Bot Style — Msk (note, 2026-12-16)

Next time সব command/screen এমন করেই বানানো হবে (TelebotCreator video style):

1. **Heading** — বড় heading, তারপর category heading
2. **⌄ Dropdown row** — প্রত্যেক item ⌄ row, click-এ expand, আবার click-এ বন্ধ; **একটা খুললে বাকি বন্ধ** (accordion, `<details name="...">` group)
3. **📋 Copy pill button** — যেখানে copy করার কিছু আছে, pill button, tap-এই copy (Help-e Copy Help nai; Help-e KONO button nai — category button-o na, Next/Prev-o na, shudhu ⌄ dropdown row, **এক message-এই সব** — আলাদা আলাদা chunk message না, sheshe Back/Main Menu footer)
4. **Rich card** — heading, bold, bullets, links, file/media এক card-এ, footer
5. Ephemeral edit-in-place inline flow (step, button grid, chips, Back, result, Revert) আগের মতোই
6. বাড়তি লেখা না — শুধু main content; English command/button নাম, Bangla explanation
7. লম্বা screen partial-first (Help 10–12 line), তারপর dropdown expand; ছোট text-এ expand না
8. Toggle screen-এ ON/OFF list + edit-in-place, green=ON red=OFF; time `15/12/2026, 2:10 AM` (Asia/Dhaka)
9. **ঘর/table সাজানো** — details ঘরে ঘরে table-এ, EN/BN মিলাইয়া label (Work — কী কাজ করে / Path — কিভাবে যাবা / Who — কে পারবে); English নাম, Bangla explanation
