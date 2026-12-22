# TelePulse Omnichannel CRM — User Guide / ব্যবহারকারী নির্দেশিকা

This guide explains how to operate **TelePulse** cleanly and safely across all messaging platforms (`Telegram`, `WhatsApp`, `Viber`, `Instagram`, `Messenger`, `TikTok`, `Snapchat`, `TextNow`, `Google Voice`, and `SMS`).

---

## English Guide

### 1. Getting Started & Roles
- **Super Admin / Admin**: Full access to Team Management, Integrations, Contact Management, Duplicate Cleanup, Broadcasts, Cache/Sync, and Live Chat.
- **Editor / Moderator**: Access to assigned platforms, Contacts, Duplicate Cleanup, and Live Chat.
- **Member**: Focused Live Chat & Fullscreen Chat view for assigned conversations.
- Always configure **Integrations** (Telegram Bot API, MTProto/Userbot, Telethon, or Omnichannel webhooks/tokens) before sending live replies.

### 2. Live Chat Best Practices
- **Chronological Order (`Newest First`)**: Chats are sorted newest-to-oldest by default. Toggle between `Newest First` and `Unread First` from the left sidebar if needed.
- **Real-Time Media**: Text, photos, videos, audio files, voice clips, GIFs, stickers, and documents appear in real time without duplicate bubbles.
- **Same-Number Reply Protection**:
  - Every conversation automatically locks to the exact phone number, Userbot, Telethon session, or channel connection that started or last received it.
  - If the pinned line is offline or restricted, the system refuses to silently switch to another number and displays an error naming the owning line. Reconnect that line in **Integrations** before replying.
- **Auto-Sync & Auto-Clear Cache**:
  - Use the **Auto / Paused** toggle and interval selector (`15s`, `30s`, `60s`, `2m`) in the Live Chat toolbar to keep threads synchronized automatically.
  - Click **Clear Cache** (`Eraser` icon) to purge stale lookup/peer caches and clean any duplicate cached message bubbles.
- **Voice Notes**:
  - Allow microphone permission in your browser when prompted. If your browser or embedded preview blocks microphone access, click **Upload Audio** directly in the banner to send a recorded voice/audio file.
- **Customer Identity & Location (`User Info` Sidebar)**:
  - Open the right-hand **User Info** panel to view the customer's **Real Name**, **Country** (flag, code, and dial-code match from phone number), and optional **IP Address Lookup**.
  - Note: Messaging platforms like Telegram and WhatsApp do not share customer IP addresses automatically due to privacy rules. When you obtain a customer's public IP (for example from a website/checkout webhook), enter it in **Customer IP Address** and click **Lookup**.
- **Deleting a Chat**:
  - Click the trash icon (`Delete Chat`) from the sidebar row hover actions, the chat header `⋮` menu, or the right-hand **User Info** panel.
  - Check **Also remove contact from Live Chat list** if you want to permanently remove both the chat thread and the contact entry.

### 3. Contact Management & Duplicate Cleanup
- **Adding & Importing Contacts**:
  - Contacts added manually, imported via CSV/Excel, or created from live messages are automatically checked against existing phone digits, `@username`, platform user ID, and email to prevent duplicates.
- **Finding & Removing Duplicate Contacts**:
  1. Open **Contact Management**.
  2. If duplicates exist, click the **Duplicates (N)** button or the **Review & Select** button in the amber alert banner.
  3. Each group highlights the recommended **Original · Keep** entry. Click **Keep as Original** on any other row if you prefer to preserve that record instead.
  4. Use individual or group checkboxes to select specific duplicates, or click **Delete All Duplicates (N)** to remove every duplicate in one click.
  5. Confirm inside the modal—chat history, tags, metadata, pinned line/number, and **opt-out / DNC compliance status** are merged into the preserved original contact.
- **Deleting a Contact Permanently**:
  - Deleting a contact individually (`Trash` icon), in bulk (`Delete Selected`), or via `Delete All` in **Contact Management** also **permanently removes its conversation thread from Live Chat** across the backend, open browser tabs, and Firestore.

### 4. Compliance & Media Delivery Tips
- Contacts marked `opted_out` or `dnc_suppressed` are automatically blocked from outbound replies and bulk campaigns.
- For **Viber**, **WhatsApp**, and **Twilio SMS MMS** outbound media (images, videos, audio), ensure `PUBLIC_APP_URL` or `APP_URL` is configured with a public HTTPS address on the server.
- Back up your CRM data regularly and review **Audit Logs** under Website Settings for team activity.

---

## বাংলা নির্দেশিকা (Bengali Guide)

### ১. শুরু করা ও ব্যবহারকারীর ভূমিকা (Roles)
- **Super Admin / Admin**: Team Management, Integrations, Contact Management, Duplicate Cleanup, Broadcasts, Cache/Sync এবং Live Chat-এর পূর্ণ অ্যাক্সেস।
- **Editor / Moderator**: নির্ধারিত প্ল্যাটফর্ম, Contacts, Duplicate Cleanup এবং Live Chat ব্যবহার করতে পারবেন।
- **Member**: শুধুমাত্র নির্ধারিত চ্যাটের জন্য Live Chat ও Fullscreen Chat।
- লাইভ রিপ্লাই পাঠানোর আগে **Integrations** সেকশনে `Telegram Bot API`, `MTProto/Userbot`, `Telethon` অথবা অন্যান্য Omnichannel অ্যাকাউন্ট সঠিকভাবে কানেক্ট করুন।

### ২. Live Chat সঠিকভাবে ব্যবহারের নিয়ম
- **নতুন থেকে পুরাতন ক্রম (`Newest First`)**: ডিফল্টভাবে সব চ্যাট নতুন থেকে পুরাতন ক্রমে উপরে দেখাবে। প্রয়োজন হলে বাম সাইডবার থেকে `Unread First` চালু করতে পারবেন।
- **রিয়েল-টাইম মেসেজ ও মিডিয়া**: টেক্সট, ছবি, ভিডিও, অডিও, ভয়েস ক্লিপ, GIF, স্টিকার ও ডকুমেন্ট ডুপ্লিকেট ছাড়াই রিয়েল-টাইমে দেখাবে।
- **একই নাম্বার থেকে রিপ্লাই সুরক্ষা (Same-Number Lock)**:
  - যে ফোন নাম্বার, Userbot, Telethon সেশন বা চ্যানেল লাইন থেকে কনভারসেশনটি শুরু হয়েছে বা সর্বশেষ মেসেজ এসেছে, রিপ্লাই সবসময় সেই একই লাইনে লক থাকবে।
  - ওই লাইনটি অফলাইন বা সীমিত থাকলে সিস্টেম অটোমেটিক অন্য নাম্বার থেকে মেসেজ পাঠাবে না; বরং পরিষ্কার এরর মেসেজ দেখাবে। তখন **Integrations** থেকে সেই লাইনটি পুনরায় কানেক্ট করুন।
- **Auto-Sync ও Auto-Clear Cache**:
  - Live Chat টুলবারের **Auto / Paused** সুইচ এবং টাইমার (`15s`, `30s`, `60s`, `2m`) ব্যবহার করে চ্যাট অটোমেটিক সিঙ্ক রাখুন।
  - পুরানো ক্যাশ ও ডুপ্লিকেট ক্যাশড মেসেজ পরিষ্কার করতে **Clear Cache** (`Eraser` আইকন) বাটনে ক্লিক করুন।
- **ভয়েস নোট রেকর্ডিং**:
  - ব্রাউজারে মাইক্রোফোন পারমিশন দিন। যদি ব্রাউজার বা প্রিভিউ ফ্রেমে মাইক্রোফোন ব্লক থাকে, তবে ব্যানারের **Upload Audio** বাটন দিয়ে সরাসরি রেকর্ড করা অডিও ফাইল পাঠান।
- **গ্রাহকের দেশ, আসল নাম ও IP Lookup (`User Info` সাইডবার)**:
  - ডানদিকের **User Info** প্যানেলে গ্রাহকের **Real Name**, ফোন নাম্বার থেকে শনাক্তকৃত **Country** (পতাকা ও কোডসহ), এবং ঐচ্ছিক **IP Address Lookup** দেখা যাবে।
  - নোট: Telegram বা WhatsApp-এর মতো প্ল্যাটফর্মগুলো প্রাইভেসি নীতির কারণে গ্রাহকের IP অটোমেটিক দেয় না। কোনো ওয়েবসাইট/ওয়েবহুক থেকে গ্রাহকের public IP পেলে `Customer IP Address` বক্সে বসিয়ে **Lookup** ক্লিক করুন।
- **চ্যাট ডিলিট করা**:
  - সাইডবারের রো hover, চ্যাট হেডারের `⋮` মেনু অথবা ডানদিকের `User Info` প্যানেল থেকে **Delete Chat** বাটনে ক্লিক করুন।
  - কনট্যাক্টসহ পুরোপুরি মুছে ফেলতে **Also remove contact from Live Chat list** চেকবক্সে টিক দিন।

### ৩. Contact Management ও ডুপ্লিকেট ক্লিনআপ
- **নতুন কনট্যাক্ট অ্যাড ও ইমপোর্ট**:
  - ম্যানুয়াল অ্যাড, CSV/Excel ইমপোর্ট বা লাইভ মেসেজ থেকে কনট্যাক্ট তৈরি হওয়ার সময় সিস্টেম ফোন ডিজিট, `@username`, platform user ID ও email চেক করে ডুপ্লিকেট তৈরি হওয়া প্রতিরোধ করে।
- **ডুপ্লিকেট কনট্যাক্ট খোঁজা ও ডিলিট করা**:
  1. **Contact Management** সেকশনে যান।
  2. ডুপ্লিকেট থাকলে **Duplicates (N)** বাটন অথবা অ্যাম্বার অ্যালার্ট ব্যানারের **Review & Select** বাটনে ক্লিক করুন।
  3. প্রতিটি গ্রুপে প্রস্তাবিত **Original · Keep** এন্ট্রিটি সবুজ রঙে চিহ্নিত থাকবে। অন্য কোনো এন্ট্রি মূল হিসেবে রাখতে চাইলে **Keep as Original** বাটনে ক্লিক করুন।
  4. চেকবক্স ব্যবহার করে একটি একটি অথবা গ্রুপভিত্তিক ডুপ্লিকেট সিলেক্ট করুন, অথবা এক ক্লিকে **Delete All Duplicates (N)** নির্বাচন করুন।
  5. কনফার্ম করলে চ্যাট হিস্ট্রি, ট্যাগ, মেটাডাটা, নির্ধারিত লাইন/নাম্বার এবং **opt-out / DNC স্ট্যাটাস** মূল কনট্যাক্টে মার্জ হয়ে বাকি ডুপ্লিকেটগুলো স্থায়ীভাবে মুছে যাবে।
- **কনট্যাক্ট স্থায়ীভাবে ডিলিট করা**:
  - **Contact Management** থেকে কোনো কনট্যাক্ট এককভাবে (`Trash`), নির্বাচিতভাবে (`Delete Selected`), বা সব একসাথে (`Delete All`) ডিলিট করলে **Live Chat থেকেও তার পুরো কনভারসেশন স্থায়ীভাবে মুছে যাবে** (সার্ভার, সব ওপেন ট্যাব ও Firestore থেকে)।

### ৪. কমপ্লায়েন্স ও মিডিয়া ডেলিভারি টিপস
- `opted_out` বা `dnc_suppressed` হিসেবে চিহ্নিত কনট্যাক্টে সিস্টেম স্বয়ংক্রিয়ভাবে কোনো আউটবাউন্ড মেসেজ বা ক্যাম্পেইন পাঠায় না।
- **Viber**, **WhatsApp** এবং **Twilio SMS MMS**-এ ছবি, ভিডিও বা অডিও পাঠানোর জন্য সার্ভারে একটি public HTTPS `PUBLIC_APP_URL` বা `APP_URL` সেট থাকা প্রয়োজন।
- নিয়মিত ব্যাকআপ রাখুন এবং টিমের অ্যাক্টিভিটি দেখতে **Audit Logs** পরীক্ষা করুন।
