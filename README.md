# AI Limits — Codex, Claude & Antigravity usage in the GNOME top bar

A GNOME Shell extension that shows how much of your **Codex**, **Claude** and
**Antigravity** (Gemini) usage limits is left, right in the top bar. Click it for the 5-hour and weekly
windows, their reset times, model-specific limits and credits.

> **This is a fork** of [ilysenko/ai-limits-gnome](https://github.com/ilysenko/ai-limits-gnome),
> the version published on extensions.gnome.org. It installs under its own UUID,
> `ai-limits@abdullahnil.github.io`, and adds:
>
> - a capsule look for the top bar, one pill per service framed in its colour,
>   with the 5-hour and weekly numbers side by side; the indicator on the left,
>   in the center or on the right; a light top bar style;
> - a popup with one card per service;
> - safer token refresh (the login file is re-read around the exchange, a
>   refused token is refreshed once) and a separate backoff per service;
> - no duplicate Claude model rows, stricter Antigravity sign-in detection;
> - translations (Turkish included) and the desktop's 12/24-hour clock;
> - tests, lint and CI.
>
> The bug fixes are offered to the original in
> [pull request #10](https://github.com/ilysenko/ai-limits-gnome/pull/10).
> Moving over from the original? See [below](#moving-from-the-original).

The top bar shows one pill per service, framed in the service's colour:
Codex silver, Claude orange, Antigravity blue. Each pill holds the percentage
left (or used, your pick) of the window you choose, or both windows side by
side: `5h 59 7d 82` is 59 % of the 5-hour and 82 % of the weekly Claude limit.
Prefer the old look? The *plain* style reads `65 / 59·82 / 31`. The indicator
can sit on the left, in the middle or on the right of the top bar, and follows
the light and dark styles.

![Top bar: capsule look above, plain look below](docs/panel.png)

| Popup | Settings |
|:---:|:---:|
| ![Popup: a card per service with 5-hour and weekly windows, reset times and model limits](docs/popup.png) | ![Settings: position, look, the windows each service shows](docs/settings.png) |

No extra sign-in and no accounts: the extension reads the login files that the
**Codex CLI** and **Claude Code** already keep on disk and asks the same usage
endpoints those tools use for their own `/status` and `/usage` commands.
**Antigravity** keeps its token in the system keyring instead of a file, so its
quota is read by running the `agy` CLI you already signed in to.
Nothing is sent anywhere else.

## Requirements

| | |
|---|---|
| GNOME Shell | 46 to 51 (this fork is tested on GNOME 50.6, Fedora 44, Wayland; the original on GNOME 50.1, Ubuntu 26.04, and reported working on 51.1) |
| Codex | [Codex CLI](https://github.com/openai/codex) signed in with a ChatGPT account (`codex login`). Codex Desktop uses the same login file. |
| Claude | [Claude Code](https://docs.claude.com/en/docs/claude-code) signed in with a Claude subscription (`claude auth login`). |
| Antigravity | Optional, off by default. [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli) (`agy`) signed in with a Google account. |

You need at least one of them. A service that needs you (not signed in, login
file missing) shows `?` in the panel and an explanation in the popup; one that
will sort itself out (rate limited, offline) shows `…` or keeps its last
numbers, dimmed. You can also hide a service in the settings.

Only ChatGPT / Claude **subscriptions** have usage windows. API-key logins have
no limits to show and are not supported.

## Install

### From a release zip

Download `ai-limits@abdullahnil.github.io.shell-extension.zip` from the
[releases page](https://github.com/abdullahnil/ai-limits-gnome/releases), then:

```bash
gnome-extensions install --force ai-limits@abdullahnil.github.io.shell-extension.zip
```

Log out and back in (GNOME on Wayland cannot load a new extension into a
running session), then enable it:

```bash
gnome-extensions enable ai-limits@abdullahnil.github.io
```

The numbers appear in the top bar within a few seconds.

### From source

```bash
git clone https://github.com/abdullahnil/ai-limits-gnome.git
cd ai-limits-gnome
make install      # symlinks extension/ into ~/.local/share/gnome-shell/extensions and compiles the schema
```

Log out and back in, then `make enable`.

This fork is not on extensions.gnome.org; the
[original](https://extensions.gnome.org/extension/10870/ai-limits/) is.

### Moving from the original

Both read the same settings, so remove the original first; your settings are
kept:

```bash
gnome-extensions disable ai-limits@igor.lysenko
gnome-extensions uninstall ai-limits@igor.lysenko
```

If you installed the original from source with `make install`, its folder is
a symlink to your checkout: remove the link instead (`make uninstall` in that
checkout, or `rm ~/.local/share/gnome-shell/extensions/ai-limits@igor.lysenko`).
`gnome-extensions uninstall` and the *Remove* button in the Extensions app
delete the files the link points to.

Then install this one as above. Running both at once would show two
indicators driven by the same settings.

## Sign in once per service

**Codex.** Run `codex login` and sign in with your ChatGPT account. The token
lands in `~/.codex/auth.json` (or `$CODEX_HOME/auth.json`). Codex Desktop
shares this file, so if you use the desktop app you are already set.

**Antigravity.** Optional. Install the CLI with
`curl -fsSL https://antigravity.google/cli/install.sh | bash`, run `agy` once to
sign in, then turn on *Show Antigravity* in the settings. Google moved AI Pro
and free users here from Gemini CLI, so this is where Gemini quota now lives.

**Claude.** Run `claude auth login` and sign in with the Claude account whose
limits you want to see. The token lands in `~/.claude/.credentials.json`
(or `$CLAUDE_CONFIG_DIR/.credentials.json`). Claude Desktop keeps its own
session in encrypted app storage that cannot be read, so the CLI login is
required even if you mostly use the desktop app; it is the same account and the
same limits.

Check which account a tool is signed in with:

```bash
codex login status
claude auth status
```

## Login files in other locations

Open the settings (`gnome-extensions prefs ai-limits@abdullahnil.github.io`, or
*Settings…* in the popup) and fill in **Login files**:

- **Codex auth.json** — any file in the Codex CLI `auth.json` format.
- **Claude .credentials.json** — any file in the Claude Code `.credentials.json` format.

`~` and environment variables are expanded. Leave a field empty to use the
default location. The row underneath shows the resolved path, the plan found in
the file and the token expiry, so you can see at once whether the file is usable.

This is also how you track a second account: sign in to a separate Claude Code
profile and point the extension at it.

```bash
CLAUDE_CONFIG_DIR=$HOME/.claude-work claude auth login
# then set ~/.claude-work/.credentials.json in the settings
```

## Settings

| Setting | Meaning |
|---|---|
| Position | Left, center or right part of the top bar (default right). |
| Look | *Capsule* (default): a framed pill per service, with `5h` / `7d` tags when both windows are shown. *Plain*: just the numbers. |
| Panel value | Percent left (default) or percent used. The popup always shows percent used, like the official usage pages. |
| Color the numbers | Green above 50 % left, yellow from 20 %, red below. |
| Show Codex / Show Claude / Show Antigravity | Hide a service you do not use. Antigravity is off by default, because reading its quota runs the CLI. |
| Codex numbers / Claude numbers / Antigravity numbers | What the panel shows for the service: both windows side by side (Claude's default), the 5-hour window, the weekly window, or whichever has less left. |
| Refresh interval | Seconds between automatic updates (default 60). Opening the popup always fetches fresh data. |
| Claude refresh interval | Claude's usage endpoint rate-limits frequent polling, so Claude is asked at most this often (default 180). *Refresh now* always asks immediately. |
| Antigravity refresh interval | Reading Antigravity quota starts its command-line tool, which takes a few seconds, so it is asked at most this often (default 300). |
| Antigravity CLI | Shows where `agy` was found: `~/.local/bin/agy`, then `agy` on PATH. |
| Refresh expired tokens | See below. |
| Login files | Custom paths, see above. |

## Token refresh

Access tokens expire (Claude after about 8 hours, Codex after about 10 days).
The CLIs refresh them only while they are running, so the extension does the
same thing they do: when a token has expired it exchanges the stored refresh
token for a new one and writes the result back to the login file, atomically and
with owner-only permissions. Refresh tokens are single use, so writing them back
is what keeps the CLI working afterwards.

The CLI may refresh the same file at the same moment, so the extension reads
the file again right before and right after the exchange. If the CLI has
already stored a newer token, that one is used and nothing is written;
otherwise the new tokens are written onto the file as it is *now*, so anything
the CLI changed in the meantime is kept. A token the server refuses (HTTP 401)
is exchanged once and the request retried once.

If you would rather the CLIs own their files, turn off **Refresh expired
tokens**. The panel then shows `?` for that service until you run the CLI once.

## Where the numbers come from

| Service | Login file | Usage endpoint |
|---|---|---|
| Codex | `~/.codex/auth.json` | `GET https://chatgpt.com/backend-api/wham/usage` |
| Claude | `~/.claude/.credentials.json` | `GET https://api.anthropic.com/api/oauth/usage` |
| Antigravity | none (the CLI keeps its token in the system keyring) | `agy -p /usage --output-format json` |

The first two are the endpoints behind Codex's `/status` and Claude Code's
`/usage`. Antigravity has no login file to read, so its quota is read by running
the CLI in print mode: no conversation is started and no quota is spent, but it
takes a few seconds per call, which is why it polls less often and is off until
you turn it on.
They are not publicly documented. A format change on the server side shows up as
an error line in the popup, not a crash.

Claude's endpoints only answer normally to Claude Code's own user agent: with
any other one the usage endpoint puts the client in a much stricter rate-limit
bucket and the token endpoint refuses outright. So the Claude requests carry
`User-Agent: claude-cli/…` (see `extension/lib/claude.js`). That is the one
place the extension presents itself as another program, and the string that
needs updating if Anthropic ever starts checking the version.

Some ChatGPT plans have no 5-hour window on the main Codex limit and report only
a weekly one. In that case the panel falls back to the weekly window and the
popup says so. Model-specific limits (Codex Spark, Claude Opus / Sonnet weekly
caps and similar) are listed under the main windows.

## Privacy

- Usage requests go only to `chatgpt.com` and `api.anthropic.com`, using your own tokens.
- Token refresh, when on, goes to `auth.openai.com` (Codex) and `platform.claude.com`,
  falling back to `console.anthropic.com` (Claude) — the same token endpoints the CLIs use.
- Antigravity, when enabled, runs the `agy` binary you installed; nothing else is executed.
- The extension keeps no copy of the tokens outside the login files.
- Nothing is logged except error messages.

## Troubleshooting

**`?` in the panel.** Open the popup; the error line under the service says
what is wrong (file not found, not signed in, token expired and refresh off).
`claude auth status` / `codex login status` show the CLI side.

**`…` in the panel.** The service is loading, rate limited or unreachable; it
recovers on its own. The popup footer says when it is asked again.

**Numbers do not match what I see on the website.** The extension reports the
account the CLI is signed in with. If the CLI is signed in to a different
account, sign in again or use a separate profile (see *Login files in other
locations*).

**Rate limited (HTTP 429) or server errors (HTTP 5xx).** The extension backs
off for that service only, doubling its interval up to 30 minutes, and recovers
on its own. The other services keep updating as usual.

**A browser opens a Google sign-in page.** That is the Antigravity CLI asking to
sign in: when it finds no token in the keyring (signed out, or the keyring is
locked) it starts its sign-in flow even in print mode. Run `agy` once and sign
in, or turn *Show Antigravity* off.

**Logs.** `journalctl -f -o cat /usr/bin/gnome-shell`

## Development

```bash
make test       # unit tests (gjs)
make lint       # ESLint 9 (fetched by npx)
make check      # tests, lint, schema and translations — what CI runs
make pot        # refresh po/ai-limits.pot and merge it into the translations
make install    # symlink into the user extensions directory, compile schema and translations
make uninstall  # remove that symlink (not `gnome-extensions uninstall`: it empties the checkout's extension/)
make enable     # enable in the running session (after a re-login)
make reload     # hot-swap the running extension; needs Looking Glass "Unsafe Mode"
make pack       # build dist/ai-limits@abdullahnil.github.io.shell-extension.zip
```

`make reload` copies the source into a fresh directory and asks GNOME Shell to
unload the old copy and load the new one through `org.gnome.Shell.Eval`, which
only works while *Unsafe Mode* is on (`Alt+F2`, `lg`, *Flags* tab). Turn it off
when you are done.

Layout:

```
extension/            what gets packaged
  extension.js        panel button, popup, refresh scheduling
  prefs.js            settings window (libadwaita)
  lib/codex.js        Codex login file → usage
  lib/claude.js       Claude login file → usage
  lib/antigravity.js  Antigravity CLI → usage
  lib/subprocess.js   async helper commands with a deadline
  lib/provider.js     shared error handling and token refresh
  lib/schedule.js     per-service refresh timing and backoff (pure functions)
  lib/model.js        response parsing and formatting (pure functions)
  lib/i18n.js         gettext hand-over shared by the shell, the settings and the tests
  lib/http.js         fetch on top of libsoup 3
  lib/files.js        JSON read / atomic private write
  lib/auth.js         login file locations and token parsing
  stylesheet.css      dark top bar (default); stylesheet-light.css for the light style
po/                   translations (gettext); add a language with msginit
tests/                gjs unit tests, run with `make test`
fixtures/             sample API responses used by the tests
```

## Translations

The interface is translatable with gettext; Turkish is included. To add a
language: `make pot`, then `msginit -l <lang> -i po/ai-limits.pot -o po/<lang>.po`,
translate, and `make install` (or `make pack`) compiles it. Times follow the
desktop's 12/24-hour setting.

## License

MIT — see [LICENSE](LICENSE).
