# Kintsugi Remote — Control Your PC from Your Phone or Laptop

Kintsugi Remote lets you control the live AI workspaces, terminals, Kin MCP inboxes, Task Board, Memory, and Activity Log running on your Windows PC from your **phone (as an installable PWA)** or your **laptop browser**, securely tunneled over **Tailscale**.

## Why Tailscale?

- **End-to-end encrypted WireGuard tunnel** between your PC, phone, and laptop — no router port-forwarding and nothing exposed to the public internet.
- **Works anywhere**: in bed on home Wi-Fi or away on 4G/5G.
- **Automatic HTTPS/WSS** via `tailscale serve`, which lets iOS Safari and Android Chrome install Kintsugi as a full-screen Home Screen app (PWA) with zero certificate warnings.

---

## Step-by-Step Setup

### 1. Install Tailscale on Your Devices
1. Install **Tailscale** on your Windows PC, your phone (iPhone App Store / Android Play Store), and your laptop.
2. Sign in on all devices using the **same Tailscale account** so they join your private tailnet.

### 2. Enable Remote Access in Kintsugi (on Your PC)
1. Open **Kintsugi → Settings**.
2. Under **Windows**, keep **Run in system tray** enabled so closing the PC window keeps your workspaces and agents alive in the background.
3. Under **Remote Access (Phone & Laptop)**, turn on **Enable local Remote Access server** (listens locally on `127.0.0.1:4790`).

### 3. Connect Tailscale Serve (One-Time Setup)
In **Settings → Remote Access**, click **Configure Tailscale Serve** — or run this command once in Windows PowerShell:

```powershell
tailscale serve --bg http://127.0.0.1:4790
```

> If Tailscale says Serve or HTTPS certificates need to be enabled on your tailnet, open the link it prints (in your Tailscale Admin Console) and click **Enable**, then run the command once more.

To verify it is active:
```powershell
tailscale serve status
```

To turn it off later:
```powershell
tailscale serve --https=443 off
```

### 4. Pair Your Phone or Laptop
1. In **Settings → Remote Access** on your PC, click **Pair new device**.
2. **Phone**: Scan the QR code with your phone camera (opens your private `https://<pc>.tailnet.ts.net` URL and pairs automatically).
3. **Laptop**: Open `https://<pc>.tailnet.ts.net` in Chrome/Edge/Safari and enter the 6-character code shown on your PC.

Pairing codes expire after 2 minutes and are single-use. You can revoke any paired device at any time from **Settings → Remote Access → Paired devices**.

### 5. Install on Your Phone Home Screen (PWA)
Once paired in your phone's browser:
- **iPhone (Safari)**: Tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome)**: Tap **Menu (⋮)** → **Install app** (or **Add to Home screen**).

---

## Using Kintsugi Remote in Bed

- **Prompt Composer & Voice (Phone)**: Tap the **Mic** icon beside the text bar to dictate cleanly, or type/edit your prompt and tap **Send** (messages automatically fall back to HTTP if the WebSocket is waking from phone sleep).
- **Scrolling Terminal Output (Phone)**: Swipe vertically anywhere on the active terminal pane to scroll — works for both normal shells and mouse-tracking AI TUIs (`agy`, `claude`, `codex`) — or tap **`PgUp` / `PgDn` / `⤓`** in the Quick-Key bar.
- **Voice to Terminal (Laptop & Desktop)**: Click the toolbar **Mic** icon or press **`Alt + Shift + V`** to open the floating Voice-to-Terminal dock.
- **Local 4090 GPU Whisper (Optional Upgrade)**: In **Settings → Voice to Terminal (Local GPU Whisper)** on your PC, click **Install Local Whisper** to set up an isolated `faster-whisper` + CUDA 12 environment. Once enabled, PC desktop, laptop, and phone all transcribe locally on your GPU in ~0.3s with coding vocabulary hints (`large-v3-turbo`).
- **Quick-Key Bar (Phone)**: Tap the `⌘` button beside the composer to toggle one-tap terminal keys (`PgUp`, `PgDn`, `⤓`, `Esc`, `Tab`, `Ctrl+C`, `↑`, `↓`, `Enter`, `Shift+↵`, and quick `y`/`n`/`1`/`2`/`3` agent approval buttons).
- **Fit to phone vs. Desktop width**: Tap the viewport pill in the pane bar to switch between resizing the terminal cleanly to your phone width (`Fit to phone`) or keeping your PC's wide desktop layout untouched and panning horizontally (`Desktop width · Pan`).
- **Windows Power Tip**: In Windows **Settings → System → Power & battery**, set **Put my device to sleep when plugged in** to **Never** so your PC doesn't sleep mid-task while you're controlling agents from bed.
