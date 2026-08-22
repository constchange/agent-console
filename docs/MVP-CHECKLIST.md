# MVP implementation checklist

| Requirement | MVP implementation |
| --- | --- |
| Project tree | Collapsible Category → Project → Agent tree with search, three-level drag reorder, cross-Category Project moves, and cross-Project Agent moves |
| Dashboard first | Application opens on All Projects; no terminal is embedded or shown by default |
| Agent status | Running, Thinking, Waiting, Idle, Finished, Error, Stopped, and Offline models |
| Agent card data | Fixed-size Codex/Claude/Antigravity card with provider logo, Project/name, effective goal, edit/delete, creation time, cwd, first/latest user prompt, latest completed response, manual note, status, and Focus |
| Agent navigation | Sidebar single-click focuses and centers the exact external terminal; card Focus reuses the exact window and creates one only when no live instance exists |
| Terminal management | GNOME Terminal, Kitty, Ghostty, Konsole, XFCE Terminal, and x-terminal-emulator adapters |
| Window title | Unique `Agent Console · …` title; imported TTY processes receive an OSC title when possible |
| Workspace restore | Starts missing tmux sessions and opens configured Agents in Project order; new/imported Agents opt in by default |
| Auto-discovery | Unassigned interactive Codex (`codex`), Claude Code (`claude`), and Antigravity (`agy`) CLI processes only, including all three inside tmux panes; desktop renderers and headless helpers are excluded |
| Discovery import | Chinese/English keyword hints, exact TTY-identified direct window Focus, multi-select, and one-Project bulk import |
| AI session data | Provider-aware, read-only local summaries: exact Codex rollout plus `/goal`, Claude project JSONL with exact-ID/unique-cwd safeguards, and Antigravity `agy` presence-lock plus conversation transcript lifecycle |
| Agent identity | User-defined name, note, manual goal, and process matching; provider logos identify Codex/OpenAI, Antigravity/Gemini, and Claude/Anthropic in cards and the sidebar tree, while a live Codex `/goal` takes display priority and all user-selectable accents inherit from the Project |
| Local persistence | Console Core is the sole writer of the atomic JSON state file; local task events use a private SQLite ledger |
| Background continuity | A user-level Core stays active after the desktop window closes; `KillMode=process` avoids sending termination to tmux/Agent children when Core stops |
| Local IPC | Protocol-v6 JSON-RPC over separate desktop/Gateway `0600` Unix sockets in `0700` directories; channel-bound allowlists and package verification assert zero Core TCP listeners |
| Mobile Remote settings | Honest unconfigured/secure-storage states, account verification, enable/disable, pairing SAS, device revocation, per-Agent capabilities, workstation rename, and Doctor checks; workstation removal remains fail-closed |
| Android client | Pixel 6 portrait-first API 37 app with Category → Project → Agent navigation, desktop-equivalent cards, signed pairing, measured-layout bottom following, provider-aware byte-paged transcript history, and bounded live/input access for verified AI CLIs |
| Remote deployment | Private `remote.env`, localhost-only Gateway, autossh reverse tunnel, restricted VPS key/account, Caddy/Nginx 443 templates, install/render/doctor/uninstall CLI |
| Remote packaging | Exact extraResources allowlist, deb `agent-console-remote` PATH command, AppImage Settings/bootstrap route, systemd/package acceptance, and no configured env/key material |
| Security | Sandboxed renderer, context isolation, narrow contextBridge/RPC allowlists, navigation blocked, private umask |
| Editor reliability | Native Electron zoom, non-interactive hidden overlays, focus recovery, and deferred visual snapshots while forms are open |
| Scale direction | Compact cards, Project grouping, sidebar overview, global search, process classification |
| Application updates | Stable-channel checks, release notes, progress, checksum validation, and restart-to-install for AppImage/deb |

## Known MVP limits

- A generic external process does not expose its stdout to another application. Accurate last output therefore comes from tmux capture or an optional log file.
- When multiple plain Claude CLI processes run in the same cwd without an open transcript or explicit session ID, Agent Console leaves their session summaries empty instead of guessing across conversations; process discovery, status fallback, import, restore, and exact window Focus remain available.
- Reliable external window focus/close and verified non-tmux X11 input require `wmctrl` and `xdotool`; the deb installs both automatically, while source/AppImage runs rely on system-provided helpers.
- Existing manually configured non-AI Agents remain monitorable, but automatic discovery deliberately stays AI CLI-only.
- Windows process discovery and terminal adapters are a later cross-platform milestone; the current scanner is Linux-first.
- Mobile Remote is deliberately disabled until an administrator supplies a real Supabase project and VPS deployment; no production endpoint, service-role key, VPS host, or SSH key ships in the repository.
- Push-notification delivery, applying the production Supabase migration, DNS, certificates, firewall policy, and VPS operations still require environment-specific deployment and acceptance.
