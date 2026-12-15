# Print4you beta — setup guide

Two parts, about 30 minutes in total. Nothing here costs money.

- **Part A · Google Sheet** (about 15 minutes): the backend that stores accounts and orders.
- **Part B · Mac helper** (about 10 minutes): prints approved orders on your Epson ET-2988.

Use the Google account you've chosen for Print4you (a new Print4you Gmail is best). Order emails go out from that address.

---

## Part A · The Google Sheet

### A1. Create the sheet and paste the script
1. Sign in to sheets.google.com with your Print4you Google account and create a blank sheet. Name it **Print4you**.
2. Menu **Extensions → Apps Script**. A script editor opens.
3. Delete what's in `Code.gs`, paste in the whole of `backend/Code.gs`, and click **Save** (disk icon).

### A2. Run setup once
1. In the toolbar's function menu pick **setup**, then click **Run**.
2. Google asks for permission. Choose your account. You'll see "Google hasn't verified this app". That's expected, because it's your own script: click **Advanced → Go to Print4you (unsafe) → Allow**.
3. Back in the sheet you now have three tabs: **Users**, **Orders** and **Events**. Drive has a folder called **Print4you uploads**.

### A3. Set the station password
On the **Users** tab there's already a row for `station` (that's you). Click its **password** cell, type a password and press Enter. Within a second it changes to **✓ set**.
- **Write the password down first.** Nobody can read it back afterwards.
- You'll use `station` and this password to sign in to the station app and the Mac helper.

### A4. Deploy
1. **Deploy → New deployment** → gear icon → **Web app**.
2. Description `beta`, **Execute as: Me**, **Who has access: Anyone**. ("Anyone" lets the app and the Mac reach it. The script still checks every username and password.)
3. Click **Deploy** and copy the **Web app URL** (ends in `/exec`). You'll need it in Part B, and for connecting the website.

If you change the script later: **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.

### A5. Add your friends
One row per friend on the **Users** tab:

| username | name | email | role | status | password |
|---|---|---|---|---|---|
| maya | Maya | maya@gmail.com | customer | Active | *(type it, becomes ✓ set)* |

- **username:** what they type to sign in. Capital letters don't matter.
- **email:** optional. Used only for the "your print is ready · code 1234" emails.
- **status:**
  - **Active:** normal.
  - **Paused:** can sign in and collect prints, can't place new orders.
  - **Deactivated:** can't sign in at all; signed out at once.
- **Forgotten password:** type a new one over **✓ set**. The old one stops working.
- **Remove someone completely:** delete their row. Their past orders stay on the Orders tab.
- Leave the hidden **pwhash** column alone. It holds the scrambled passwords.
- **welcome email:** pick **Yes** to send that friend the welcome email (their username, a sign-in button and how Print4you works). It never includes the password, so send that yourself, e.g. on WhatsApp. The cell changes to **Sent · date**, or tells you what's missing (for example **Add an email first**). Pick **Yes** again to resend. The column appears by itself the first time you edit the Users tab after updating the script.

### Optional settings
Script editor → **Project Settings** (gear) → **Script properties**:
- `STATION_NAME`: what friends see (default "Home Station")
- `MAX_PAGES` and `MAX_COPIES`: the beta limits (default 2 and 2)
- `FEEDBACK_EMAIL`: where tester feedback is emailed (default print4you.beta@gmail.com). Every piece of feedback is also saved on the **Feedback** tab, which appears by itself the first time someone sends some.
- `APP_URL`: the app's address, used for the buttons and logo in emails (default `https://print4you-three.vercel.app/`)

---

## Part B · The Mac helper

The helper is a small background program on the Mac connected to your printer. When you tap **Start printing** in the station app, it prints that order with the right pages, copies, colour and 2-sided settings. While it's running, the station shows as **Open**.

### B1. Before you start
- The Epson prints from this Mac normally (you've already tested this).
- You have the **Web app URL** from A4 and the **station password** from A3.

### B2. Install
1. Open **Terminal** (press Cmd+Space, type *Terminal*, press Enter).
2. Paste this line and press Enter:
   ```
   curl -fsSL https://raw.githubusercontent.com/rajesh171812/print4you/main/helper/install.sh | bash
   ```
3. Answer its questions:
   - **Backend address:** paste the Web app URL.
   - **Station username:** press Enter for `station`.
   - **Station password:** type it. Nothing shows while you type; that's normal.
   - **Which printer:** it suggests your Epson. Press Enter.
   - **Print a test page:** press Enter, and a page should come out.
4. It finishes by showing something like:
   ```
   Printer: EPSON_ET_2988_Series · idle
   Backend: connected
   Station: Open
   ```
   You can close Terminal. The helper keeps running, and starts by itself whenever you log in to the Mac.

### B3. Day to day
- Keep the Mac **on, plugged in and logged in** while the station is open. The helper stops the Mac from sleeping by itself, but closing the lid will still put it to sleep.
- **Mac off, asleep or logged out:** friends see **Closed** within about 2 minutes, but can still place orders. The orders wait in your queue.
- **To close while the Mac is on:** use the Open/Closed switch in the station app.
- **Printer problems** (out of paper, jam, cover open, printer off) show in the station app on the order. Fix the printer and the job continues by itself. If the Mac paused the printer, resume it in System Settings → Printers & Scanners.

### B4. If something goes wrong
- **Reinstall or update:** run the same line from B2 again. It keeps your settings and lets you sign in again.
- **Activity log:** in Finder, press Cmd+Shift+G and go to `~/Library/Application Support/Print4you/helper.log`.
- **Remove the helper:**
  ```
  curl -fsSL https://raw.githubusercontent.com/rajesh171812/print4you/main/helper/install.sh | bash -s uninstall
  ```

---

## Good to know
- **Speed:** each action takes about 1–2 seconds (that's Apps Script). The app checks for news every 8 seconds; the Mac checks in every 10.
- **Emails:** you get one for each new order. Friends with an email get one when the order is received, when printing starts, when it's ready, and a receipt when they collect it (plus one if you cancel). They're sent as "Print4you" from your Print4you Gmail, and replies come back to that inbox.
- **Beta limits:** 2 pages and 2 copies per order. PDFs and photos only, up to 20 MB.
- **Files:** moved to the Drive bin 2 days after pickup or cancel.
- **Your data:** everything stays in your sheet and Drive. Don't rename the header rows.
