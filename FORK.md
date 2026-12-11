# AI Coder fork notes

AI Coder is based on [T3 Code v0.1.10](https://github.com/pingdotgg/t3code/tree/v0.1.10).
See the [README](README.md) for the build steps.

## Patches

### Let a usage-limited provider be switched away from

- **Problem:** after a provider hit its usage limit, switching the thread to another provider was
  refused with "The previous provider is still running background agents or commands, and
  switching would end them." The limit ends the turn before background subagents report back,
  so the adapter's background-work probe keeps reporting work that can never finish. With no turn
  running there was no Stop button either, so the thread was stuck on the exhausted provider.
- **Change:** `apps/server/src/orchestration-v2/Orchestrator.ts`, in the provider-switch guard in
  message dispatch: when the latest executed run failed with a `usage_limit` failure, skip the
  background-work check and let the switch release the old session. Fresh-context sends and
  switches after any other failure keep the original guard.
- **Test:** `testkit/ProviderSwitch.integration.test.ts`, "switches away from a usage-limited
  provider whose probe still reports background work". It fails with the original error without
  the change.

### Switch accounts on usage limits

- **Problem:** with several accounts of one provider (for example Claude d1 and d2), a thread that
  hit its usage limit sat waiting for the reset even though another signed-in account was free.
- **Change:** a server setting, `switchLimitedThreadAccounts` (Settings → Threads → Usage limits,
  "Switch accounts on usage limits", off by default). `UsageLimitRecoveryWorker` continues a
  freshly limited thread through the same manual-continuation path as the Continue button, on
  another enabled, signed-in instance that is not itself limited. It prefers an instance with the
  same driver that offers the same model, and keeps the model selection's options (reasoning
  level included) unchanged. Only when no such account is free does it fall back to another
  provider, keeping the model if offered, else that provider's default, and carrying the reasoning
  level over where the target model has a matching option. Accounts are treated as limited from
  their own failed threads (until the reset, or an hour when no reset time is known) and from
  usage probes at 100%. Each limited run gets one switch attempt; a thread already armed to wait
  for its reset is left alone. `ProjectionStore.getLimitRecoveryCandidates` returns recent limits
  when the setting is on, including those without a reset time.
- **Test:** `UsageLimitRecoveryWorker.test.ts` (target selection, model and option carry-over,
  skipping limited or unavailable accounts, armed threads) and `ProjectionStore.test.ts`
  (candidate query with the setting on).

### Brighter sidebar chat highlight

- **Problem:** the active and selected chats in the sidebar were hard to tell apart from the rest.
- **Change:** stronger default `sidebarRowActive` / `sidebarRowSelected` colors in
  `apps/web/src/index.css`, `packages/shared/src/themePalettes.ts` and generated themes
  (`createVividThemeColors`). The theme editor gets an "Active chat highlight" color of its own,
  in simple mode too, and "Sidebar selection" becomes "Selected chats".

### Sidebar chat groups, dividers and active-chat contrast

- **Problem:** the open chat did not stand out enough, and a long chat list had no way to be
  split up or organised.
- **Change:** the active chat row gets an inset outline and a primary-colored accent bar on its
  left edge (`SidebarThreadRow.tsx`). Two client settings in Settings → General, both off by
  default: "Dividers between chats" (`sidebarThreadDividers`, a hairline between rows,
  `index.css`) and "Chat groups" (`sidebarChatGroupsEnabled`). Groups are thread tags prefixed
  `group:` (set with the existing `thread.tag.set` command through a new client `setTag`
  command), so they sync with the thread. Right-click one or several chats → "Move to group" to
  pick a group, create one, or remove it. Grouped active chats show under collapsible group
  headers after the ungrouped ones; collapsed groups still show the open chat. The boring
  sidebar's project folders take precedence over groups.
- **Test:** `apps/web/src/components/sidebar/chatGroups.test.ts` (reading, grouping, moving and
  name normalization).

### Swipe right on a chat to open the chat list (mobile app)

- **Problem:** on the phone, getting from a chat back to the chat list needed the back button or
  the system back gesture from the screen edge.
- **Change:** `apps/mobile/src/features/threads/useSwipeToChatList.ts`, attached in
  `ThreadScreenHost.tsx`. A mostly horizontal rightward swipe anywhere on the Thread page (at
  least 90 px, or a quick flick) goes back to the list on a phone (Android), and shows the hidden
  sidebar on wide layouts (tablet, unfolded). Vertical scrolling still wins for anything that
  isn't clearly horizontal. The detector stays mounted and is only enabled or disabled, so the
  composer never remounts. On iOS phones the Thread route turns on the native full-width back
  swipe (`fullScreenGestureEnabled` in `Stack.tsx`) instead.
- **Test:** none; check by hand on a device.

### Sign in to Claude again from the app

- **Problem:** when a Claude account's login expired ("401 OAuth access token has expired"),
  the only fix was running `claude auth login` with the right `CLAUDE_CONFIG_DIR` in a shell.
  Unlike ChatGPT, Claude had no in-app sign-in.
- **Change:** `apps/server/src/provider/Drivers/ClaudeAuth.ts` is a sign-in controller that runs
  `<binary> auth login` (and `auth logout`) in the in-app terminal, with the instance's own
  environment, so each account signs in to itself. `ClaudeDriver.ts` attaches it and reports
  `setup.canAuthenticate`, which turns on the existing Settings sign-in section for Claude
  instances. After sign-in the usage/auth probe cache is cleared and the provider re-checked.
  In chat, the "unauthenticated" provider banner's button now reads "Sign in again", and a run
  error that looks like a login failure (401, expired OAuth token, not logged in, …) gets a
  "Sign in again" button (`ThreadErrorBanner.tsx`, `ChatBannerLane.tsx`). Both open the
  provider's sign-in in Settings. The welcome page's "Use existing CLI" no longer waits on
  Claude's `canAuthenticate`.
- **Test:** none; check by hand by signing an account out and back in.

### Strict FEL replies

- **Problem:** in FEL world-model threads, replies drifted out of FEL into plain prose.
- **Change:** a per-thread option ("FEL replies: Required" in the thread menu) stored in
  `threadFelResponsePolicies`, with the world model folder (`felWorldModelPath`) and the folder
  holding `fel_response.py` (`felToolsPath`) under Settings → Threads. When a turn starts the model
  is told the rules (`provider/felResponse.ts`); each finished assistant reply is checked by
  `fel_response.py` before it is published, and a failing reply is replaced by the checker's
  problems with the original quoted. Partial (streaming) text is held back until it can be
  checked. `FelRetryWorker` asks the model to fix a failed reply.
- **Test:** `provider/felResponse.test.ts`, `orchestration-v2/FelRetryWorker.test.ts`.

### Never self-update to an official release

- **Problem:** official 0.1.10 sorted above `0.1.10-mine.1`, so the app updated itself to it on
  2026-11-18, replacing the fork and deleting its runtime (and the 0.1.7 rollback runtime).
- **Change:** `cloud/selfUpdate.ts` refuses every update while the version contains `-mine.`.
  The update pill may still offer a release; using it just shows the refusal. To take upstream
  changes, merge the upstream release tag and rebuild.

### Remove telemetry

- **Problem:** the server sent product analytics (PostHog events, through `ingest.t3.codes`),
  on by default, and builds made with T3's credentials also sent relay traces to T3's tracing
  service. AI Coder disables these telemetry paths.
- **Change:** `apps/server/src/telemetry/AnalyticsService.ts` is now a no-op service: events are
  dropped where they are recorded, with no buffer, PostHog key or HTTP client. Relay tracing is
  off for good: `resolveRelayClientTracingConfig` in `cloud/publicConfig.ts` always returns
  null, and neither `apps/server/vite.config.ts` nor `apps/web/vite.config.ts` embeds relay
  trace credentials any more. OTLP export you configure yourself (Settings → Diagnostics) and
  the local diagnostics in Settings are unchanged, since they only go where you point them.
- **Test:** `AnalyticsService.test.ts` records, reports owners and flushes with a layer that
  has no HTTP client.

### Coding-plan subscriptions through Claude Code

- **Problem:** only Anthropic, OpenAI and the other built-in providers' own accounts could be
  added, though many subscription coding plans (Z.ai/Zhipu GLM, Kimi Code, MiniMax, Alibaba
  Qwen, Volcengine and BytePlus Ark) serve Claude Code through an Anthropic-compatible endpoint.
- **Change:** Settings → Providers → Add → Claude gets a "Subscription" picker
  (`ClaudePlanSection.tsx`, presets in `claudeCompatiblePlans.ts`, plus "Other
  Anthropic-compatible endpoint"). Picking a plan asks for its key and editable model ids and
  saves the instance with `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` (sensitive), the model
  alias variables, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, the plan's extra variables,
  and the models as custom models. Account switching on usage limits treats such an instance
  as a different provider (keyed by driver plus custom endpoint), never as another account of
  the same one, and when falling back to it picks one of its own models. The first step of the
  Add provider dialog lists the plans as one-click shortcuts that open straight on the key, with
  a link to where each plan's key is made; the endpoint and models sit under "Advanced".
- **Test:** `claudeCompatiblePlans.test.ts`; `UsageLimitRecoveryWorker.test.ts` ("treats a
  coding plan endpoint as another provider").

### Harden T3 Connect (from Anthony Ronning's audit, 2026-11-24)

- **Problem:** the audit of T3 Connect (gist `AnthonyRonning/t3audit.md`) found that by default
  T3's relay signing key, or a taken-over T3 account, could add a device with full control; any
  Connect session could turn device approval off or approve devices; a tunnel route T3
  configures remotely was checked only on its first rule and re-registered, not closed; and a
  forged 404 could push clients onto an unbound, any-route WebSocket ticket.
- **Change:**
  - `CloudLink.mintCredential` always requires approval for a new device key
    (`requireConnectDeviceApproval` now defaults to true and its switch is locked on).
  - `effectiveSessionScopes` in `EnvironmentAuth.ts` drops `access:write` from every session
    with the `cloud-connect` subject, at issue and when verified, so approving and revoking
    devices and changing access happen only from this machine, the LAN, Tailscale or
    `t3 auth approve`.
  - `watchManagedTunnelOrigin` reads every ingress rule (`ConnectorFacts.services`); any rule
    that routes anywhere but this server (other than `http_status:` pages) stops the tunnel
    connector before re-registering.
  - Connect sessions asking for the bare WebSocket ticket get the RPC ticket bound to their
    proof key, and the web client no longer falls back to the bare path on a 404.
- **Not fixable here:** no end-to-end encryption (Cloudflare and T3 can still read traffic and
  could act inside an approved device's connection); the eight-character approval code is
  computed by T3's mobile app too; agent-activity publishing and the preview tunnel stay
  user-controlled toggles in Settings → Connections.
- **Test:** `auth/connectSessionScopes.test.ts`; `cloud/managedTunnelStartup.test.ts` (stops on
  a stray ingress rule, keeps a clean one).

### Agents can use your terminal, with a popup each time (2026-11-25)

- **Want:** let the agent in a thread read or type in a terminal the user opened in that
  thread's terminal panel, but only after the user approves it in a popup.
- **Change:**
  - New MCP tools for in-app agents (`mcp/toolkits/terminal`): `t3_terminal_list` (the thread's
    terminals, no approval needed), `t3_terminal_read` (recent output as plain text) and
    `t3_terminal_write` (types text, optionally pressing Enter).
  - `terminal/AgentTerminalAccess.ts` holds pending requests. Each read or write waits for an
    answer from a connected window, for up to 3 minutes. It is refused when nobody answers,
    when no window is open, or when the user denies it.
  - The popup (`TerminalAccessDialogHost`) shows the thread, the terminal, the agent's reason
    and, for typing, the exact keys. Its buttons are Deny, Allow once, and Allow until this
    shell exits. That last grant is keyed to the shell's process id, and typing covers
    reading. Closing the popup denies.
  - Answering needs the `terminal:operate` scope (RPCs `subscribeTerminalAccessRequests` and
    `terminalAccess.answer`).
  - Setting `enableAgentTerminalAccess` (Settings → Browser → Agent access) is on by default.
    Turning it off refuses every request.
- **Test:** `terminal/AgentTerminalAccess.test.ts` and `components/terminalAccess.logic.test.ts`.
  `agentContextBudget.json` was raised for the three tools.

### Hide Git (2026-11-25)

- **Want:** none of the git machinery in the way: branches, worktrees, commit and push, pull
  requests.
- **Change:** a client setting, `hideGit` (Settings → General, "Hide Git"), **on by default** in
  this fork. When it is on, the app hides:
  - the composer's branch and worktree controls;
  - the thread details "Version Control" section (branch, linked PRs, git actions, changes);
  - pull request badges and lists on chats, and the worktree indicator;
  - the sidebar "Pull requests" entry and the command palette's "Open pull requests";
  - the "Pull request" and "Linked pull requests" options in the add-panel menus.

  It only hides; it changes no behavior. Agents can still run git, and the Diff view of the
  agent's changes stays available.

- **Test:** `apps/web/src/lib/hideGit.test.ts`.

### Open chat highlight that survives any theme (2026-11-25)

- **Problem:** the open chat's highlight came from theme colors, so some themes made it faint
  again.
- **Change:** in `SidebarThreadRow.tsx`, the open chat now gets:
  - a 2px primary-colored outline;
  - a primary tint over its background;
  - medium-weight text;
  - a 4px accent bar.

  Multi-selected chats get a lighter primary outline. All of these use the theme's primary color,
  so they show whatever the background colors are.

- **Test:** visual only; the class strings are covered by the existing sidebar browser tests.

### Visible Queue and Steer buttons (2026-11-25)

- **Problem:** while an agent ran, the send button did only the default follow-up action
  (Settings → Chat, steer unless changed). The other action needed Ctrl/⌘-click or a shortcut, so
  queueing looked missing. Gemini (Antigravity, ACP) has no native steering, so its steers looked
  like queueing.
- **Change:** while a turn runs and the composer holds a message, a second pill button next to
  Send offers the other action ("Queue" or "Steer"), with a tooltip
  (`ComposerPrimaryActions.tsx`, wired through `ComposerFooterControls` and `ChatComposer`'s
  `handleSubmitAlternateStable`). On ACP providers such as Gemini, Steer stops the turn and
  restarts it with the new message (the server's existing `interrupt_restart` path).
- **Test:** the existing composer primary-action browser tests; the new button only appears when
  running.

## Separate Gemini (Antigravity) accounts per instance

- **Why:** the Antigravity CLI ignores `AGY_ACP_FORCE_FILE_STORAGE` and keeps the Google sign-in in
  one fixed keyring entry, so every Gemini instance (even a fresh profile) signed in as the same
  account, and the usage probe never found `acp_token.json`, so limits never showed.
- **Change:** on Linux each instance's CLI gets an unreachable `DBUS_SESSION_BUS_ADDRESS`, so the
  keyring fails and the CLI falls back to file storage inside that instance's own gemini-dir
  (`antigravityAuthSupport.ts`). The usage probe now also finds a token file under another name and
  accepts a plain OAuth token (`antigravityUsageLimits.ts`). Each instance must sign in once again.

## Native remote desktop (Desktop page)

- **Why:** view and control the host machine's desktop from the web UI, including from a phone,
  without VNC/RDP or a separate server.
- **Server:** `apps/server/src/desktop/DesktopStream.ts` serves `GET /api/desktop-stream/ws`,
  authenticated with the same media ticket as the preview stream. Viewing needs `terminal:read`,
  control needs `terminal:operate`, and the new `remoteDesktopEnabled` setting (off by default)
  must be on. Frames are binary JPEG; only one is in flight and only the newest waits (client
  acks), so a slow link never builds a queue. Input is sanitized JSON.
- **Linux host:** `gnomeDesktopHelper.ts` is a Python helper (`python3 -I -c`) that opens a Mutter
  RemoteDesktop + ScreenCast session over the session bus (no consent dialog), encodes the
  PipeWire stream with GStreamer `jpegenc` and injects input through the same session. When the
  socket closes the helper exits, which ends the session and releases held keys and buttons.
- **Web:** `/desktop` route (`components/desktop/DesktopPage.tsx`), sidebar button next to Usage.
  Canvas rendering, mouse/keyboard/wheel, touch (tap, drag, long-press right click, two-finger
  scroll, pinch zoom), trackpad mode, on-screen keyboard with sticky modifiers, fullscreen, and
  frame rate / resolution / quality controls.

## Renamed to AI Coder

Visible product name (titles, sidebar, splash, manifest, assistant author) is "AI Coder".

## Usage-limit fallback order

- **Why:** choose exactly where a chat goes when its provider or model runs out of usage.
- **Change:** server setting `usageLimitFallbackOrder` (Settings → Threads → Usage limits), a list
  of provider instances with an optional model. A non-empty list turns switching on and replaces
  the automatic choice in `UsageLimitRecoveryWorker`: the thread moves to the next usable entry
  after its current provider and model (the whole list when the current one is not listed), skips
  disabled, signed-out or limited accounts, allows another model on the same account, and never
  wraps, so all-limited lists end instead of cycling.
- **Test:** `UsageLimitRecoveryWorker.test.ts`, "accountSwitchCommand with a user fallback order".

## `/goal` checks that work on every provider

- **Why:** the providers' own `/goal` let agents stop early. The user wants the app to ask
  "Are you sure the previously stated /goal is done?" every time the agent thinks it is done.
- **What:** `GoalCheckWorker` remembers each thread's last `/goal <objective>`. When a run on that
  thread completes normally it queues the question with the objective. A reply to a check that has
  the line `GOAL DONE` ends the goal; `/goal clear` ends it, `/goal pause`/`resume` stop and restart
  checks, failed or stopped runs are not checked, and it gives up after 10 checks. Goals live in
  memory, so after a server restart send `/goal` again.
- **Test:** `GoalCheckWorker.test.ts`.
