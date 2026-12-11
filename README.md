# AI Coder

AI Coder is a self-hosted interface for coding agents such as Claude Code and Codex.
It is an MIT-licensed fork of [T3 Code](https://github.com/pingdotgg/t3code), based
on upstream v0.1.10.

- Set an ordered list of providers and models to try when a run hits a usage limit.
- Organize chats into groups and choose whether to show Git controls.
- Require assistant replies to follow a Formal English Language (FEL) world model.
- Use the web interface to view or control a supported Linux desktop with an
  authorized session. Agents can request access to an existing terminal through
  an approval prompt.

See the [fork notes](FORK.md) for the full list of changes.

## Build and run the web app

Install [Vite+](docs/operations/development.md#first-checkout) and use Node
26.13.1, as pinned in `package.json`.

```sh
git clone https://github.com/dmsinstitute/ai-coder.git
cd ai-coder
vp i
vp run --filter t3 build
node apps/server/dist/bin.mjs serve --base-dir "$HOME/.ai-coder" --host 127.0.0.1 --port 3774
```

Open the pairing URL printed by the server to connect your browser. Install and
sign in to at least one [supported agent](docs/user/install.md#providers).
The [upstream documentation](docs/README.md) covers provider setup and remote access.
This repository distributes source code under the [MIT License](LICENSE).
