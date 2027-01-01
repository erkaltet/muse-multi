# Changelog

Semua perubahan MuseMulti, terbaru dulu. Unduhan dari rilis repo publik:
[github.com/erkaltet/muse-multi/releases](https://github.com/erkaltet/muse-multi/releases).

<!-- Generated from content/site.ts (RELEASES) by `bun scripts/changelog.ts`. Edit the release notes there, not here. -->

## 3.2.3 — 2027-01-02

- Fixed adding a second account for real: the Add account dialog now always shows the shared-VPN choice, says clearly why Continue is waiting while the VPN is not green, and Continue lights up by itself once the VPN turns green — no need to close and reopen the dialog. VPN health changes now reach the interface immediately instead of leaving it with a stale status while the first account already showed green.
- Automatic update, on by default: MuseMulti checks the public GitHub repo when the app opens and every 12 hours, downloads and SHA-256-verifies a newer release in the background, then installs and restarts only while no job or generation is running — while work runs it waits, never interrupts. You get a notice before the restart and the changelog after it; the Settings toggle turns it fully manual again. No token is needed any more. Sessions, employees, tasks, tunnel, keys and VPN config carry over; this 3.2.3 itself is installed manually one last time (Settings download button or extract), automatic update serves later versions. The upstream Muse4AI updater stays off.

## 3.2.2 — 2026-12-31

- Manual update now installs: when the private-repo check in Settings finds a newer version, a Download and install button appears. Your click downloads the release zip with the saved GitHub token, verifies its SHA-256 against the release checksum file, and only then installs and restarts the app. Nothing checks or downloads on its own.
- Install is refused while warga tasks are running, and a failed download or checksum leaves the current version untouched. Sessions, employees, tasks, tunnel, keys and VPN config carry over; this 3.2.2 itself is still extracted manually once, the button serves later versions.

## 3.2.1 — 2026-12-31

- Fixed adding a second account: the Add account dialog now shows the shared VPN (already used by the first account) as an explicit sharing choice, and Continue to sign in lights up once you pick it. In 3.2.0 that choice was missing, so the button stayed grey forever.
- Nothing else changes: the new account goes through the same fail-closed JP/SG exit-country gate (never ID, never direct), and sessions, employees, tasks, tunnel and keys carry over by extracting the zip over the old folder.

## 3.2.0 — 2026-12-30

- VPN exit-country gate: warga accounts only connect when the verified exit country is JP or SG — never ID. A wrong or unverified exit holds every account (no login, no generation) with a clear warning, and the exit is re-verified every minute while connected. Import a Proton WireGuard config once in Settings › VPN (JP default, or SG): MuseMulti connects the VPN itself at startup, the Proton app never needs to open.
- New separate Full black theme (Gelap Succubus stays), and the Windows title bar now follows the theme instead of staying white when maximised or fullscreen.
- Changelog everywhere: CHANGELOG.md is complete again (including 3.1.1), GitHub releases carry these notes, and the in-app update check shows what's new. Sessions, employees, tasks, tunnel and keys carry over by extracting the zip over the old folder.

## 3.1.1 — 2026-12-30

- Reference images on warga tasks: attach up to 10 images to a staff task or task reply (POST /v1/references, then attachments on the task), so reference pictures reach the employee directly.
- Stay-in-tray is now a setting (default on): closing or minimising the window keeps MuseMulti, the tunnel and the VPN running in the tray; quit from the tray menu.

## 3.1.0 — 2026-12-30

- Bahasa Indonesia is now the main UI language and the dark Succubus theme is the default (Light and Follow Windows are available). The app is rebranded MuseMulti throughout.
- Automatic new-task retries when Muse reports model_overloaded, Windows auto-start to the tray, one-click encrypted backup and restore, a ruler activity log, image/video thumbnails, and a manual update check against the private repository.
- Fixed the onboarding Continue button and the account-card VPN indicator. Data, sign-in sessions, employees, tasks and the tunnel stay intact across the update.

## 3.0.0 — 2026-12-24

- MuseMulti: one shared mandatory WARP VPN with a fail-closed leak guard, warga-only auto-approve, broadcast tasks, and a ruler API with a named tunnel.

## 2.1.1-beta.4 — 2026-12-19

- Thanks to samniu: an experimental macOS build for Apple silicon (PR #33) — an unsigned zip with an install script — and an opt-in direct connection for an account that should not use a proxy (PR #34). No account goes out without a proxy unless you add that entry in Settings › Proxy and choose it for that account.
- Thanks to cmaguire001 (PR #35): the muse4ai wait and muse4ai task commands show the options Muse offers, and muse4ai reply CODE --pick N answers with one of them.
- Thanks to eltociear for the Japanese README (PR #15), Edson-Edwin for the guide's glossary fix (PR #21) and lunar-me for wording fixes (PR #7, #8, #9). Nine library updates, including Electron 45.7.0 (PR #32).
- Unsigned Windows EXE/ZIP; the Linux x64 archive and the macOS zip are experimental. Every release's macOS zip is built, installed, started and quit on a macOS 15 machine; signing in to the real Muse on a Mac has not been tested by us.

Installer `muse4ai-setup-win-x64.exe` · 176.2 MB · SHA-256 `72CB1B61F23A186EAA2AEC7A29B09D66BDB5CD696D24231C431A829A263F6428`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 139.4 MB · SHA-256 `bfc25c5fa923320bf9a137f900bbe01711bc3acde50d917bc889ac0e438ed340`

macOS Apple-silicon zip (experimental, unsigned) `muse4ai-mac-arm64.zip` · 135.6 MB · SHA-256 `4144e1c1fdc1dd2b0607d16c9f0b91e3536da65badcd0caa53eb37b267f789db`

## 2.1.1-beta.3 — 2026-12-18

- Thanks to samniu for PR #30: Settings → API & agent refreshes when an agent requests connection, showing the confirmation code without reopening the page.
- Unanswered connection requests disappear when their ten-minute lifetime expires; the connected-app list also refreshes when a connection is closed for token reuse. Includes all beta.2 Muse follow-up and remembered-login fixes.
- Unsigned Windows EXE/ZIP and experimental Linux x64 archive. No macOS package or CLI expansion in this release; separate community contributions remain under review when submitted.

Installer `muse4ai-setup-win-x64.exe` · 176.3 MB · SHA-256 `6536C9A36A402CA13D631B0F22BB0862FCFEF9AFCE518FACED963357951BBD06`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 139.6 MB · SHA-256 `3b7dfb75066963c10f3886cc49157e1b58e873f0025c3dfdf842ab7f96156e31`

## 2.1.1-beta.2 — 2026-12-17

- Muse option widgets are returned as verified labels to the app and API/MCP agents. Choose a label or send your own answer in the same conversation. Media replies keep their text and choices even when no file was returned; this does not guarantee a video when Muse reports provider or region limits.
- Per-task automatic follow-up is off by default. Opt in to let Muse choose within the original request, at most six additional turns in the same conversation. The counter survives restarting. Real Muse verification completed a two-turn lighting choice; six-turn limits, cancellation and restart were tested separately. Plain-text questions without structured options still need a person or external agent to reply.
- Includes the large-reference and remembered-login fixes from beta.1. Real Windows login recovery used one click and verified the session; passwords and verification remain user-controlled. Updated desktop dependencies passed the vulnerability audit. Unsigned Windows EXE/ZIP and experimental Linux x64 archive; no macOS package is announced.

Installer `muse4ai-setup-win-x64.exe` · 176.3 MB · SHA-256 `160539A1541E085710B98D81B7B192974BEAB0971422771DA8CDE04CDF08A117`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 139.6 MB · SHA-256 `8545bb3c5a8f065fb09a075dc20e1c893f5898ee74fa76243e2aa364bc729e3d`

## 2.1.1-beta.1 — 2026-12-17

- Large PNG/JPEG references are resized to fit Muse's direct channel without changing the original file. Live Windows checks produced videos from 5 MB and 7.49 MB inputs. A video showing only its cover is no longer immediately rejected as an image; the page is reopened once before a bounded review handoff.
- After a session expires, the app attempts Log in once only when Muse offers one remembered account. Passwords, verification and account switching remain user-controlled. Two signed-out accounts correctly handed back to the user when no remembered-login offer was available; successful automatic recovery still needs live verification.
- Unsigned Windows EXE and ZIP, plus experimental Linux x64 archive. Native Muse option buttons and per-task autonomous follow-up are not included in this release.

Installer `muse4ai-setup-win-x64.exe` · 176.3 MB · SHA-256 `FBBED1C8CD6F0F356A170763C73641E680B3FA07C7DDFEB69FA24BB38D244338`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 139.6 MB · SHA-256 `4fdfecf01f0ac2fc67e140f8a1b6863e31d3185bc60af119d732e266ee82a438`

## 2.1.0-beta.4 — 2026-12-15

- Simplified Chinese and Japanese join English and Vietnamese across the app, website and built-in guide. Choose your language in setup or change it in Settings; updating keeps your saved language and local data.
- The built-in Muse account browser sends the interface language to websites. External pages may still follow the language saved in your Muse account. Screenshots and sample films on the Chinese and Japanese pages currently use English.
- Thanks to BlindTechLab for the Simplified Chinese contribution in PR #25. Japanese translations received automated checks and a wording review, but have not been reviewed by a native speaker. Community corrections are welcome.

Installer `muse4ai-setup-win-x64.exe` · 176.2 MB · SHA-256 `35DBEDEA0348BD9932027436D29D54DA0096B059BCD06FDCFD938A64D9B19C28`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 139.5 MB · SHA-256 `2164ab0c7e3464a4c44f21c49ce06787cbcc87f290397975b1ca16ca66eaaf23`

## 2.1.0-beta.3 — 2026-12-08

- Adding or opening an account behind a proxy that does not answer no longer looks like nothing happened or shows a blank window. The Muse window opens straight away and, if the page cannot load, explains that the proxy failed, what to check and offers Try again. The app never switches to a direct connection on its own.
- The account and its proxy are now marked as having a proxy error, with a notice in English or Vietnamese, instead of the sign-in ending silently.
- Settings › Proxies: tick several proxies, then Check selected or Delete selected. Deleting stops before removing anything if one of them is serving a busy account.
- Updating from 2.1.0-beta.2 keeps your accounts, employees, queue and library, and you can still go back from Settings › About.

Installer `muse4ai-setup-win-x64.exe` · 175.1 MB · SHA-256 `C44E8275B99687E57A81238B4FB2DFA8CE1BA3115135CE62E0DC649D609A11C8`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 138.4 MB · SHA-256 `22db47e9a8b5f94deba96d55c0b392dec4a9e2aa0779045d0aa0b0c746ff8634`

## 2.1.0-beta.2 — 2026-12-07

- For AI agents: an agent can now tidy up after itself. With DELETE /v1/assets/{id} or the MCP tool muse_delete_output, a key or a connected app moves a result it created to your computer's Recycle Bin. Nothing is erased for good: you can put the file back from the Recycle Bin, and the task stays in the queue.
- An agent can only remove its own results. Files made by another key, by you in the app or by an employee's task are out of its reach, and so is a video that a running extension chain still needs. No new permission is added: this is part of “create”, and a read-only key cannot do it.
- Settings › API & agent › API call log now shows the name of a connected app on each of its calls instead of “—”, so you can see who created or removed what.
- Updating from 2.1.0-beta.1 keeps your accounts, employees, queue and library. This version does not change the app's data, so you can still go back to 2.1.0-beta.1 from Settings › About.

Installer `muse4ai-setup-win-x64.exe` · 175.1 MB · SHA-256 `97D0AF758F3D8B8A08CD248A65983C425D002FC1EDBD084EAD28C209CAFD9A9B`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 138.4 MB · SHA-256 `54d4ab011b7725c0b12617200860dbe248b4bf82864a92c2a8b0882d5d6ea93d`

## 2.1.0-beta.1 — 2026-12-07

- New: Muse employees. Give the identity, memory and skills that live in a Muse account a name, and MuseMulti keeps a copy of them on your computer: backups you can restore, files you can read and edit, and a ZIP you can export or import.
- Assign tasks to an employee and follow each one by its task code (such as V-0001): status, result, follow-up messages in the same conversation, cancel and run again. One employee can work on several tasks at once, up to the account's “Maximum concurrent jobs” setting (1–20, default 10).
- Move an employee to another of your Muse accounts in seven checked steps: the target account is backed up first, you choose Load on top or Clean, then load, every file is read back and compared, and you can undo. Old conversations stay in the old account. This is for moving your own work between your own accounts, not for getting around Muse's limits or terms.
- For AI agents: new REST routes and MCP tools for employees and tasks, behind a separate “staff” permission that you grant per key or per connected app, plus a muse4ai command line for Windows and Linux.
- An experimental Linux build (x64, tar.gz) is now on the download page. It is the same app; signing in to Muse on Linux needs a screen and has not been tested by us with the real Muse yet.
- Accounts whose Muse machine was asleep no longer pause themselves after a few failed connections: the app wakes the machine, waits for it, and replaces a hidden Muse page that failed to load when the app started.
- Connecting an agent without a key (OAuth) no longer stops with 403 on the approval page. MCP clients now get caching hints for the tool list, and the app's built-in browser engine is updated to Electron 45.5.0.
- Updating keeps your accounts, queue and library. The first start upgrades the app's data once and makes a backup first; after that, “go back to the previous version” is not offered for 2.0.0-beta.35, because that version cannot read the upgraded data.

Installer `muse4ai-setup-win-x64.exe` · 174.9 MB · SHA-256 `939939A16E0E8AD03322727FF572160E31C17C6A0B6AF6B8B7A05BE22080C109`

Linux x64 archive (experimental) `muse4ai-linux-x64.tar.gz` · 138.0 MB · SHA-256 `c17e7a694efb2299443391b2f1b706979075985fc1efc907e8d4ab569641f863`

## 2.0.0-beta.35 — 2026-11-10

- When one Muse account cannot connect, new jobs now go to your healthy accounts first. A job that has not been sent yet waits at most about a minute and a half, then moves to another account by itself — no more jobs stuck on “Preparing”.
- For AI agents: the REST API now also accepts request_id in the body (same as MCP), so one recipe works on both.

Installer `muse4ai-setup-win-x64.exe` · 171.8 MB · SHA-256 `D485A6A635257183DC7821E4636B7472242017E06A54FA71C0DDB59F6A519151`

## 2.0.0-beta.34 — 2026-11-06

- MuseMulti now checks for new versions by itself. When one is out, open Settings › About and choose Download and install: it downloads, checks the file, installs and opens again in about a minute — your accounts, queue and library stay as they are.
- If a new version gives you trouble, go back to the previous one from the same screen. The app only offers this when that version can still read your data.
- MuseMulti now appears in Windows Settings › Apps. Uninstalling opens a small window in your language: your image and video library is always kept, and you choose whether to keep accounts and settings for later.
- Pages opened from the Muse window now show each site's own icon on their tabs.

Installer `muse4ai-setup-win-x64.exe` · 171.8 MB · SHA-256 `B59214CAEDCF71C45F68DDC9ADFE0CCD405F8B9F941E07286A561D844B4655C5`

## 2.0.0-beta.33 — 2026-11-06

- If MuseMulti is open when you install, setup now closes it for you (the normal way, like choosing Quit) and carries on — no need to quit first.
- When setup cannot finish, it now tells you the real reason. It also works on computers where it is started from the newer PowerShell 7.
- A friendlier first screen in the installer, and the app's built-in browser engine (Electron 45.2.1) and other parts are updated to their latest patch releases.

Installer `muse4ai-setup-win-x64.exe` · 171.7 MB · SHA-256 `C650505DD6BFFC6EDCE6E8ED3FB5843C62412CEDD43E3BCFFAFEF2E6E69C2C48`

## 2.0.0-beta.32 — 2026-11-04

- When adding an account, each proxy now says which accounts already use it. Sharing a proxy is allowed — you just see it clearly.
- In the Muse sign-in window, small pop-ups (like a tool's Connect or OAuth step) and links that open a new page now show up — the window itself stays as clean as before.

## 2.0.0-beta.31 — 2026-11-03

- Settings › API & agent now shows a no-key OAuth setup, and OAuth also works through your own domain, not only the temporary tunnel.

## 2.0.0-beta.30 — 2026-11-03

- Agents can now connect with OAuth: you approve each app by typing the 6-digit code shown in the MuseMulti window, and can disconnect it any time.

## 2.0.0-beta.29 — 2026-11-03

- The installer now shows the app's own mascot art and friendly bilingual steps — no command window.
- A video made through HTTP/API can now be extended, and every step follows the video's own path.

## 2.0.0-beta.28 — 2026-11-03

- Extend always follows the source video's path: agents calling REST or MCP never have to change an account setting.

## 2.0.0-beta.27 — 2026-11-03

- The Extend button and the API say why a video cannot be extended before you click.
- A video conversation now reports its extend steps and its newest video.

## 2.0.0-beta.24 — 2026-11-02

- New name: MuseMulti (your data and settings stay where they were).
- Installer and app in English and Vietnamese.

## 2.0.0-beta.23 — 2026-11-02

- Queue shows a picture and the prompt for every job, with a quick preview on hover.
- The whole app is available in English and Vietnamese; English is the default.
- Faster Queue filtering and smooth scrolling with thousands of jobs.

## 2.0.0-beta.19 — 2026-11-02

- Answers in Ask are shown as tidy articles (headings, lists, tables).
- MuseMulti now works with Muse only; support for another site was removed.
