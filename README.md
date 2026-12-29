# Conn

**The code editor for the AI subscription you already have.**

Conn is a full code editor, built on VS Code, with your agents beside the code. It is also an agent window, where they work on their own next to a terminal and a live browser. `Ctrl+E` goes from one to the other.

Conn turns the agent CLIs you already use into teammates: agents with a name, a role and a memory, that work in your folders, run routines on a schedule, message each other, and use a browser you can watch and take over. Everything runs on your own computer.

[![Release](https://img.shields.io/github/v/release/umarbashirr/Conn?filter=v*&label=release)](https://github.com/umarbashirr/Conn/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS%20%7C%20Android-lightgrey)](#install)
[![Stars](https://img.shields.io/github/stars/umarbashirr/Conn?style=social)](https://github.com/umarbashirr/Conn/stargazers)

![Conn's editor: a file open, with an agent's change marked in it, and the chat on the right](docs/media/editor.webp)

## Bring the agent you already use

Conn runs the agent CLI you already have, with its own login. No API key and no new plan. If `claude --version` works in your terminal, it works in Conn.

**Claude Code** · **Codex** · **Cursor** · **Grok** · **OpenCode** · **GitHub Copilot**

## The editor

- **The chat is beside your files.** Select code and press `Ctrl+L` to talk about those lines, or `Ctrl+K` to have them rewritten in place.
- **Keep or undo.** What an agent changes is marked in the file, and you settle each change or all of them at once.
- **It is VS Code underneath.** Files, search, git, debugging, themes and the keys you know are where you expect them. Extensions come from Open VSX.

## Teammates

- **Agents you talk to by name.** Start from a role (Builder, Tester, Researcher, Writer, Chief of staff) and give it a face, a folder and instructions. Each teammate chat reads like a messenger, and a teammate asks you with a card when it needs a decision.
- **Routines.** Weekdays at 9:00, every Friday, or whenever you press Run now. Keep Conn in the tray and they run while the window is closed.
- **A team, not a single agent.** Teammates message each other, a lead hands out work, and a teammate can hand a task to a project chat and report back.
- **Memory, history and skills.** Teammates save short notes as they work, search their own past chats, and keep procedures they worked out as skills. All of it stays on your computer.
- **Sign-ins they never see.** When a teammate needs a login, a card or a code, a card in the chat asks you for it. It goes into Conn's encrypted Vault, and Conn fills the page.
- **Apps.** Connect GitHub and Gmail from the Marketplace, with secrets kept in Conn's Vault, and choose which teammates may use them.

## The agent window

![The agent applies a coupon on a cart page, then checks the new total in Conn's browser](docs/media/demo.gif)

- **A browser the agent can drive.** It loads your app, reads the page, clicks, fills forms, waits, reads the console and network, and takes screenshots it can actually see. Several steps go in one call, which keeps usage close to the agent on its own.
- **Point instead of describe.** Press `Ctrl+Shift+E`, click any element, and it lands in your message with its selector, size and a screenshot.
- **You decide how much it can do.** Four permission modes, the same for every agent: Plan only looks, Ask asks before each change, Auto stops on dangerous commands, and Full bypass asks for nothing. Your Claude Code permission rules and hooks still apply.
- **Any shell can drive the browser.** Scripts, tests and other agents use the same browser through the `conn` command, or through MCP with `conn setup project`.
- **It fits how you already work.** A local URL in the terminal becomes a one-click preview. Claude chats are the same ones `claude --resume` sees. Record the page as a video when a screenshot won't do. Keep up to eight projects and their worktrees in one window.
- **Pipelines.** Save a workflow you repeat (plan, build, review, fix) as a YAML file, and start it in one go. Each stage runs in its own chat, optionally in a new worktree, and a gate waits for you before the next.
- **A phone companion.** Pair the Android app with a scan, then read your chats and send messages and photos from your phone. It works on your own network, or from any network through a [Conn server](server/README.md) you host.

![Conn with five teammates in the list on the left, a chat with Bram the builder, and the cart page open on the right](docs/media/conn.png)

## Install

**Linux** (Debian, Ubuntu, or any distro through the AppImage):

```sh
curl -fsSL https://raw.githubusercontent.com/umarbashirr/Conn/main/install.sh | sh
```

On Debian and Ubuntu you can add Conn's signed apt source instead, and new versions come with your system's updates:

```sh
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://useconn.dev/apt/conn.asc | sudo tee /etc/apt/keyrings/conn.asc >/dev/null
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/conn.asc] https://useconn.dev/apt stable main" | sudo tee /etc/apt/sources.list.d/conn.list
sudo apt update && sudo apt install conn
```

**Windows 10 and 11**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/umarbashirr/Conn/main/install.ps1 | iex
```

The first and the Windows one open the Conn installer window, which downloads and installs the newest release. On Linux without a desktop, it runs in the terminal instead. Run the same command again to upgrade.

**Android:** download the phone companion `.apk` from the [releases](https://github.com/umarbashirr/Conn/releases), then pair it from **Settings → Phone** in Conn.

**macOS** (Apple silicon): download the `.dmg` from the [releases](https://github.com/umarbashirr/Conn/releases/latest). It isn't notarized yet, so if macOS won't open it, go to System Settings, then Privacy & Security, and choose Open Anyway.

Every release, with checksums, is on the [releases page](https://github.com/umarbashirr/Conn/releases). The [site](https://useconn.dev) has direct downloads.

## Quick start

1. Open Conn. First-run setup picks your agent CLI, your folders and a first teammate.
2. Start your dev server in Conn's terminal (`` Ctrl+` ``). When it prints a local URL, open it in the browser pane.
3. Ask the agent for a change and to check it in the browser, for example: *"Make the signup button the same height as the email field, and check it in the browser."*

## Documentation

The [Conn guide](docs/guide.md) covers everything in detail:

- [Install options](docs/guide.md#install) and building from source
- [Teammates](docs/guide.md#teammates): routines, memory, the browser, apps and the Vault
- [Your phone](docs/guide.md#your-phone), and [hosting a Conn server](server/README.md) to reach your computer from any network
- [Projects](docs/guide.md#opening-a-project) and [worktrees](docs/guide.md#worktrees)
- [The agent panel](docs/guide.md#the-agent-panel), [pipelines](docs/guide.md#pipelines) and [skills and MCP servers](docs/guide.md#skills-and-mcp-servers)
- [The terminal](docs/guide.md#the-terminal) and [recording the page](docs/guide.md#recording-the-page)
- [Using Conn from another agent](docs/guide.md#using-it-from-another-agent) and [keyboard shortcuts](docs/guide.md#keys)
- [How it fits together](docs/guide.md#how-it-fits-together) and [limits worth knowing](docs/guide.md#limits-worth-knowing)

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and [open an issue](https://github.com/umarbashirr/Conn/issues/new) before you start on anything large.

If Conn is useful to you, a ⭐ on GitHub helps other people find it.

## License

[MIT](LICENSE) © Umar Bashir Rather
