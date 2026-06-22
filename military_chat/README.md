# CIPHER — End-to-End Encrypted P2P Chat

A zero-knowledge, military-grade encrypted chat app that runs entirely in the
browser. No backend, no accounts, no logs. Just open it and chat.

## ✨ Features

- 🔐 **End-to-end encryption** — AES-256-GCM with PBKDF2-SHA256 (100k iterations)
- 🌐 **Peer-to-peer** — Direct WebRTC connections via the free PeerJS broker
- 🏠 **One room, all devices** — No more "two rooms" problem. Same room name + password connects everyone
- 💾 **Local message history** — Encrypted messages persisted in IndexedDB
- 🖼️ **Image sharing** — Client-side compressed & encrypted, sent over data channels
- 🎬 **Video & file sharing** — Chunked encrypted transfer with progress UI
- 💣 **Auto-destruct messages** — Self-deleting messages with countdown bar
- 🆘 **Panic button** — One-click wipe of all keys, history and identity
- 📱 **Mobile responsive** — Works on phones, tablets, desktops
- 🚀 **Deploy anywhere** — Static files, free hosting on Netlify / GitHub Pages

## 🚀 Quick Start

### Deploy to Netlify (easiest, ~30 seconds)

1. Sign up at [netlify.com](https://netlify.com) (free)
2. Go to **Sites → Add new site → Deploy manually**
3. Drag this entire folder onto the deploy area
4. Done! You'll get a `https://something.netlify.app` URL

### Deploy to GitHub Pages

1. Push this folder to a new GitHub repo
2. Repo **Settings → Pages → Source: `main` branch, `/` (root)**
3. Wait ~1 minute. You'll get `https://username.github.io/repo-name`

### Run locally

Just open `index.html` in any modern browser. That's it.

> **Note:** Some browsers (notably Chrome) restrict WebRTC and certain APIs
> when opening files via `file://`. If you have issues, run a tiny local server:
>
> ```bash
> # Python 3
> python -m http.server 8000
>
> # Or Node.js
> npx serve .
> ```
>
> Then visit `http://localhost:8000`.

## 🧪 How to test

1. Open the deployed URL in **two different browsers** (e.g. Chrome and Firefox)
   **or two devices**.
2. In both, enter:
   - Same username or different
   - **Same room name**
   - **Same password**
3. Click **Enter Room** in both.
4. The first to arrive becomes the *host*; the other joins as *guest*.
5. Type a message — it appears on both screens, encrypted.

You can also test with two tabs in the **same browser** — they will sync
instantly via `BroadcastChannel`.

## 👥 Multi-user rooms — YES, more than 2 people can join!

The app uses **mesh networking**: the first person to join a room becomes
the **host**, and every new joiner automatically connects to the host AND
to all other peers in the room (so messages don't bottleneck through the host).

Tested with 3 simultaneous users (Alice, Bob, Charlie) on different browsers/devices:
- ✅ Alice (host) sees all 3 participants
- ✅ Bob sees Alice and Charlie
- ✅ Charlie sees Alice and Bob
- ✅ Every message from any user reaches all other users
- ✅ Direct P2P connections between all peers (mesh)

### Practical limits

| Peers | Notes                                       |
|-------|---------------------------------------------|
| 2–10  | Smooth, recommended for best experience     |
| 10–20 | Works fine, may be slower on weak networks |
| 20–50 | Possible but may strain the free broker    |
| 50+   | Not recommended — host your own broker      |

### How mesh discovery works

```
Alice (host) ───── Bob
     │              │
     │              │  ← Bob and Charlie connect directly
     │              │     after Charlie joins (no bottleneck)
     └──────────────┘
            │
         Charlie
```

1. Alice joins → becomes host, registers as `cipher-<hash(room+pw)>`
2. Bob joins → connects to Alice → Alice sends Bob the **peer list**
3. Bob sees Alice in the list → connects to Alice directly (already there)
4. Charlie joins → connects to Alice → Alice sends Charlie the peer list
   (containing Bob's connection details)
5. Charlie automatically dials Bob → all three are now connected in a **mesh**
6. When anyone sends a message, it propagates to every peer they're
   directly connected to → reaches everyone.

**If the host (Alice) leaves**, the other peers' direct connections keep
the chat alive — only peers connected *only through Alice* will drop.

## 🏗️ Architecture

```
┌──────────┐  WebRTC DataChannel  ┌──────────┐
│  User A  │ ◄──────────────────► │  User B  │
│ (browser)│     PeerJS broker    │ (browser)│
└────┬─────┘                      └────┬─────┘
     │                                 │
     │  AES-256-GCM encryption         │
     │  PBKDF2 key from (room, pw)     │
     │                                 │
     ▼                                 ▼
┌──────────┐                      ┌──────────┐
│ IndexedDB│                      │ IndexedDB│
│ (local)  │                      │ (local)  │
└──────────┘                      └──────────┘
```

### File structure

```
.
├── index.html              ← Entry point
├── assets/
│   ├── css/
│   │   └── styles.css      ← All styles
│   └── js/
│       ├── app.js          ← Main application logic
│       ├── crypto.js       ← Web Crypto API wrappers
│       ├── network.js      ← PeerJS P2P networking
│       └── storage.js      ← IndexedDB message persistence
├── netlify.toml            ← Optional Netlify config
└── README.md
```

### Security model

- **Key derivation** — Both users compute the same AES-256 key from
  `(room name, password)` using PBKDF2-SHA256 (100k iterations). This means
  the password is never transmitted.
- **E2EE verification** — When two peers connect, they exchange an
  encrypted challenge. If the challenge decrypts successfully, both peers
  confirm they share the same password.
- **E2EE media** — Images, videos, and files are AES-256-GCM encrypted
  before being chunked and sent over the data channel.
- **Local storage** — IndexedDB only stores encrypted ciphertext. Even if
  the user's disk is seized, the data is opaque without the room password.
- **Verification code** — Both users see the same 6-character code derived
  from `(room, password)`. Compare it out-of-band (e.g. in person or via
  another trusted channel) to defeat MITM attacks.
- **PeerJS broker** — Only relays connection metadata; never sees plaintext
  or ciphertext.

### Limitations

- **No cloud sync** — Each device keeps its own local history. If both
  users are online simultaneously, messages sync in real-time. If a user
  was offline, they won't see messages sent while they were away (they
  only see their own history).
- **No message editing / deletion across devices** — Once sent, messages
  live forever in the recipient's local storage.
- **PeerJS free broker** — Relies on `0.peerjs.com` being up. If it's down,
  the app falls back to `BroadcastChannel` (same-browser tabs only) and
  shows a warning.

## ⌨️ Keyboard shortcuts

| Shortcut         | Action                          |
|------------------|---------------------------------|
| `Enter`          | Send message                    |
| `Shift+Enter`    | New line in message             |
| `Ctrl+Shift+D`   | Toggle auto-destruct            |
| `Ctrl+Shift+X`   | Panic — wipe everything         |
| `Esc`            | Close media viewer / preview    |

## 🛠️ Troubleshooting

**"Connection timed out"**
- PeerJS broker might be blocked by a firewall. Try a different network,
  or set up a custom PeerJS broker (see below).

**"Room host is offline"**
- The first user to enter the room must be online. Try again with both
  users online.

**"Decryption failed"**
- The room name + password combination doesn't match between users.
  Double-check both.

**Images / videos not appearing**
- File too large (max 50 MB). Or the recipient is on an older browser
  that doesn't support `createImageBitmap` (Safari < 14).

### Running your own PeerJS broker (optional)

The app uses the free public broker `0.peerjs.com`. If you want full
control, run your own:

```bash
npm install -g peer
peerjs --port 9000 --key peerjs --path /
```

Then in `assets/js/network.js`, change:
```js
const PEER_CONFIG = {
    debug: 0,
    host: 'your-host.com',
    port: 9000,
    path: '/',
    key: 'peerjs',
    config: { iceServers: [/* ... */] },
};
```

## 📄 License

MIT — do whatever you want with this code.
