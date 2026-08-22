# Agent Console Mobile (Android)

The mobile client is designed around a Pixel 6-sized portrait layout and targets Android 17 / API 37, while retaining minSdk 26 compatibility for Android-capable Huawei/HarmonyOS devices. It is a real signed client for the existing localhost Gateway; the APK does not scan Linux processes directly and does not contain a mock process backend.

## Connection path

The app follows the deployment already documented in `docs/REMOTE-DEPLOYMENT.md`:

```text
Android phone HTTPS -> VPS :443 -> loopback reverse-forward -> Mint Gateway -> private Core socket
```

It does not require Tailscale and does not change the workstation's tunnel-mode DNS. The VPS public URL must have a valid system-trusted HTTPS certificate. Cleartext HTTP and user-added certificate authorities are rejected by the Android network policy.

## Pair a phone

1. Build or install Agent Console from this checkout so the desktop/Core contains the Mobile Remote API used by this client.
2. Configure and enable **Settings -> Mobile Remote** on the Mint workstation.
3. Ensure the Gateway and autossh tunnel are healthy with `agent-console-remote doctor --network`.
4. Choose **Add phone**, scan the one-time QR code in the Android app, and sign in with the same verified Mobile Remote account. The in-app scanner uses CameraX and a bundled ML Kit barcode model, so it does not require a Google Play services scanner module.
   If camera scanning is unavailable, use **Copy one-time pairing content** on the desktop and paste the whole value into the app. Treat it like the QR itself: it includes a one-time pairing secret and expires in about five minutes.
5. Compare the six-digit SAS on both devices and confirm it on the desktop. The phone waits until the device has synchronized to the active state before opening the dashboard.
6. On the desktop, enable the desired per-Agent permissions for the newly paired phone. Terminal input needs **Status/Events** and **Message**; Ctrl+C also needs **Interrupt**.

The QR contains a one-time secret, workstation/Gateway identifiers, and the Supabase public URL/publishable key. It never contains a password, access token, refresh token, device private key, VPS SSH key, or service-role key. The P-256 device key is non-exportable in Android Keystore; session tokens are AES-GCM encrypted with a separate Keystore key.

## Live terminal contract

An active single-pane tmux session remains the full-fidelity path. When Codex, Claude, Gemini, or Antigravity is the verified foreground process, Core checks the pane, foreground PID, process start time, and provider before and after each capture, and submits input through a temporary tmux buffer as one bracketed-paste event followed by Enter without invoking a shell. Status-only task version changes do not invalidate a message; the adapter still revalidates the exact process immediately before every effect. Session names use tmux's forced exact-match target syntax so a short name such as `codex` cannot resolve to `codex3` or a linked-session alias. If Core restarts or replaces a verified task binding, the terminal page refreshes the dashboard and follows the replacement task instead of retrying a stale task ID forever. When the reader is already at the bottom, scrolling is synchronized after the new frame has been measured and uses its new content height; deliberate upward reading still preserves its position.

The **History** action opens a separate read-only transcript screen and never sends Ctrl+T to the live CLI. Core resolves the Agent's verified provider session internally; the phone cannot supply a file path. History is read backwards in pages, with a maximum 512 KiB scan and 20 returned entries per request, so even multi-gigabyte JSONL transcripts are not loaded at once. The Android view keeps a bounded 120-entry window, preserves the scroll anchor when prepending older messages, and supports native selection/copy. View permission is sufficient; Message permission is not required.

If a terminal-emulator window closes while tmux survives, the phone continues controlling the same pane and the Mint desktop can reattach it. If the complete tmux session exits, an offline card offers recovery when Core previously captured an exact provider conversation ID (or the Agent has a launch command). The signed Agent-level recovery action uses the Message grant and durable idempotency, recreates the configured tmux session, and invokes `codex resume`, `claude --resume`, or `agy --conversation` with the exact stored ID. The card shows the read-only provider ID and currently verified PID only to a signed, paired device with View permission for that Agent; neither field is stored in Supabase or the remote task ledger. Once Core verifies the replacement pane and task, the app refreshes and opens it automatically.

A supported AI CLI outside tmux can now receive one-line input and Ctrl+C on an X11 desktop. Core binds the exact PID/start time, command line, PTY, working directory, and a unique top-level window probe before every effect; an ambiguous or changed target fails closed. Keep that CLI in its own terminal window, or as the currently selected tab in that window, so a top-level window identity can be proven without guessing. A terminal emulator does not expose its scrollback through the child PTY, so this mode shows a bounded live status/provider-transcript summary instead of pretending that it captured the window text. `wmctrl` and `xdotool` are required and installed by the deb. Wayland direct-window input remains unsupported; use tmux there. Start long-running work in tmux when full live scrollback and session persistence matter.

## Build

Use JDK 17 or newer, Gradle 9.5+, Android SDK Platform 37, and Build Tools 37.0.0:

```bash
cd mobile/android
./gradlew test lint assembleDebug
```

Release signing is opt-in through local Gradle properties; no signing key or password belongs in the repository. Configure `agentConsoleReleaseStoreFile`, `agentConsoleReleaseStorePassword`, `agentConsoleReleaseKeyAlias`, and `agentConsoleReleaseKeyPassword`, then run `./gradlew assembleRelease`. Preserve the same signing key for future updates.

Debuggable builds accept `--ez preview true` only as an explicit local UI verification fixture. Non-debuggable APKs ignore that extra, so another app cannot present the fixture as a real workstation dashboard.
