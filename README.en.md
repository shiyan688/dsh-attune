# dsh-attune

[简体中文](README.md) · English

**Help DeepSeek Harness learn how you like to be answered, one quick quiz at a time.**

Open Attune from the DeepSeek Harness sidebar or from its Windows desktop pet's right-click menu. The model you have configured in DSH makes up a question for the moment. You choose an answer, edit what Attune thinks it learned, and decide whether to save it. Saved preferences can guide future replies, and you can correct or remove them in **Our preference notebook**.

## 0.7.0 · Import quizzes from GitHub

Open **Attune → Quiz library** to try an original two-question quiz in Chinese. After a long day, would you like someone to listen or to help you make a plan? Review your answers and use **Explore this result** to draft a follow-up. The example works offline.

Web and Desktop score answers in the current page. Bookmarks save only the title and URL. You can edit the summary before requesting a follow-up. Attune keeps individual answers out of that request and asks before saving a preference.

For quizzes you own or have permission to use, paste a public GitHub repository with `attune.quiz.json` at its root, a project Pages URL, or a link to a [quiz JSON file](docs/attune.quiz.json). Text clients can start with `/attune quiz demo`.

The Windows pet follows the default model’s DeepSeek billing route and can now display precise wallet amounts, including balances below one cent.

## 0.7.1 · DSH 0.4 support

Select several paragraphs in one reply or a few lines in the read-only code preview, then choose **Make a quiz from this selection**. Review the excerpt and its chat context before generating a question. Switching chats invalidates the old selection. If the sidebar is collapsed, click 🫧 to open Attune.

When you switch from brainstorming to review, Attune also filters out a repeated greeting from the previous persona on models that stream only text deltas.

**Missing Attune after upgrading DSH?** DSH 0.4 skips Attune 0.7.0. Update Attune to 0.7.1 or later in DSH’s plugin manager, or install the newer package in the same profile and restart DSH. Your preferences stay in place. You can skip the uninstall step.

## One-click updates

Install `dsh-attune` from npm in DSH’s plugin manager. From version 0.6.0 onwards, open **Attune → Our preference notebook → Update now** or right-click the Windows pet or tray icon and select **一键更新 Attune**. Use **Check for updates** to see the version first.

DSH selects a newer compatible stable release from its configured registry. Restart DSH if prompted. If the host cannot update a local archive, folder, or Git installation, install by npm package name in the plugin manager.

Quiz generation, persona selection and persona review retry once with the model’s default reasoning settings when a provider rejects the requested effort.

## Selection quizzes and persona automation

- Highlight text in a chat or document preview to make a quiz. Review and edit the selection and nearby messages before generating.
- Save a confirmed preference to the suggested personas. Creation, retirement, and assignment each have a switch, and retired personas can be restored.
- Export selected confirmed preferences to `AGENTS.md` or `SKILL.md`.

## Windows desktop pet

The pet floats on the Windows desktop and can be dragged out of the way. Double-click it to return to DeepSeek Harness. Right-click to check your DeepSeek balance, take a quiz, check for plugin updates, or toggle occasional speech bubbles. The price badge compares DeepSeek Flash output rates in CNY and highlights the active Beijing-time period. [Desktop pet guide](docs/desktop-companion.md)

![Windows desktop pet showing the current off-peak DeepSeek Flash rate](docs/images/desktop-pet-040.jpg)

## What would you rather hear?

Say you tell DSH, “I just had an idea for a game.” Attune might ask which reply you would prefer.

- **A.** “Tell me more. What part of the idea are you most excited about?”
- **B.** “Let's work out what it would take to build a first version.”

If you choose A, you might save “When I share a new idea, help me explore it before we talk about feasibility.” Save it for the brainstorming persona if that is where it fits. When you ask for a review of a finished design, the review persona can still get straight to its feedback.

Some quizzes simply ask whether you want the conclusion up front or the reasoning first, or whether you prefer gentle feedback or a direct critique. **Teach me how to ask** is a separate quiz for Attune's own phrasing, forms of address, and invitations. Preferences saved there apply to future Attune quizzes.

## Install

Install [dsh-attune from npm](https://www.npmjs.com/package/dsh-attune) on the host that runs your DSH session, then restart that host. The package targets DSH 0.2.1-rc.1 through 0.4.x. For the Web profile, run the following command.

```sh
dsh plugin --profile web add dsh-attune
```

- **Official Desktop** has its own plugin manager and `desktop` profile. Use the in-app manager or the `dsh` command supplied by Desktop.
- **DSHA and a local DSH Go engine** use the Web profile selected by the app.
- **Whaleness** uses the copy installed on the host that runs its Mobile Gateway.

Install on each profile where you want Attune available. The standalone DSH CLI delegates plugin management to pnpm, so have pnpm on your `PATH`. For the host and Node requirements, see the [official DSH CLI reference](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md) and [Desktop documentation](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md).

Generating a quiz uses your configured model's quota. You can choose a separate provider and model in the plugin configuration with `generatorProvider` and `generatorModel`.

## Use Attune

### Make a quiz from something DSH said

1. Highlight the relevant lines in a DSH chat or document preview, then click **Make a quiz from this selection** beside the highlighted text. On mobile Web, long-press to select the text and tap the button at the bottom. You can also open Attune and choose **Make a quiz from pasted text**.
2. Review and edit the excerpt and up to three messages from the current conversation. Selecting an older reply brings in that reply and nearby earlier messages. You can also explain what felt off, such as “I was still exploring the idea when it started giving me a schedule.”
3. Choose **Generate a question**, pick the answer that fits, and edit the proposed preference if needed. Choose which personas should use it, then select **Remember this**.
4. To explore a different aspect of the same exchange, choose **Another question from this excerpt**. A set has up to three questions, each covering a different preference.

Whenever you want to start from scratch, open **Attune → Try a test** and describe what you are doing. You can also leave the field blank and let Attune draw on your saved preferences, unexplored topics, and recent quizzes. The six areas are answer order, length, explanations, help when you are stuck, feedback, and creative collaboration.

### Use different preferences in different situations

The built-in personas cover brainstorming (`ideas`), carrying out a plan (`execution`), reviewing work (`review`), and talking through how you feel. DSH uses the current message and a short stretch of recent chat to choose a persona for the turn. General preferences also apply when the situation is unclear, the routing request times out, or the model is unavailable. Your explicit instructions for the current turn take priority.

A quiz suggests where a preference belongs. By default, **Remember this** saves it to the suggested personas. You can pick one or more personas yourself, or choose **General preferences** to use the rule across situations. When both apply, a persona-specific preference takes priority over a general one of the same kind. The confirmation screen shows which rules an update affects.

Under **Personas → Persona automation**, you can toggle automatic creation, retirement, and assignment independently. All three are on by default. After you confirm preferences from at least three separate excerpts, Attune can create a persona for a recurring situation. Automatic adjustments respect scopes you picked yourself. A redundant persona can retire once another covers its preferences. **Resume** restores it along with its existing rules and evidence. More involved changes stay available as suggestions for review.

### Export collaboration rules

Open **Our preference notebook → Export collaboration rules**, choose a format, and select the confirmed preferences you want to share. Review the Markdown preview before copying or downloading the file.

- **AGENTS.md** keeps general preferences and situation-specific guidance under separate headings. Merge what you want to share into the project's existing instructions when it already has an `AGENTS.md`.
- **SKILL.md** packages rules for one situation. Choose the situation, name the skill directory, and describe when to use it. Save the download at the suggested path, such as `.agents/skills/code-review/SKILL.md`.

The export contains the selected rule text and the situations where it applies. [AGENTS.md](https://agents.md/) · [Agent Skills specification](https://agentskills.io/specification)

Open **Personas** to create, edit, pause, or resume a persona. The delete screen distinguishes preferences used only by that persona from preferences shared with others. You can move exclusive preferences to General or delete them with the persona. After you confirm preferences from at least three separate excerpts, Attune can suggest creating, splitting, or merging personas. The suggestion lists its reasons and the affected rules for you to review.

### Customize your companion

In **Our preference notebook → Customize appearance**, upload an idle image and preview it before choosing **Save appearance**. PNG, JPG, and WebP are supported, with optional images for the thinking and happy states. The companion can move to either side of the DSH window, be hidden, and use gentle animations. See [Custom companion appearance](docs/custom-appearance.en.md) for limits and client support.

![The companion's idle, thinking, and happy images in the appearance editor](docs/images/custom-appearance.jpg)

### Use slash commands

On a client that exposes host commands, use `/attune` in chat.

| Command | What it does |
| --- | --- |
| `/attune test [situation]` | Generate a quiz for the current situation. |
| `/attune excerpt <text>` | Generate a quiz from a conversation or work excerpt. |
| `/attune tone [feedback]` | Try a quiz about how Attune asks questions. |
| `/attune test list` | List recent questions. |
| `/attune answer <testId> <optionId>` | Submit an answer and review the proposed preference. |
| `/attune remember <proposalId> [personaIds]` | Save a preference. Use comma-separated IDs such as `ideas,review`, or `general`. |
| `/attune reject <proposalId>` | Dismiss a proposed preference. |
| `/attune list` | List saved and pending preferences. |
| `/attune personas` | List persona IDs and their situations. |
| `/attune personas resume <personaId>` | Restore a paused or retired persona. |
| `/attune persona-auto [create\|retire\|route on\|off]` | View or change the three persona automation settings. |
| `/attune scope <ruleId> <personaIds>` | Change where a saved preference applies. |
| `/attune export agents <ruleIds>` | Preview `AGENTS.md` for the selected comma-separated rule IDs. |
| `/attune export skill <personaId> <directory> <ruleIds>` | Preview a task-specific `SKILL.md`. |
| `/attune persona-review` | Review suggestions about creating, splitting, or merging personas. |
| `/attune correct <ruleId> <new text>` | Edit a saved preference. |
| `/attune delete <ruleId> [forget]` | Delete a preference. Add `forget` to remove its supporting answer too. |

Use `/attune on` to allow occasional quiz recommendations when you open Attune, and `/attune off` to turn them off. Recommendations are at least 72 hours apart and appear at most twice in any seven-day period.

## Where it works

| Client | Attune entry points | Verification |
| --- | --- | --- |
| DSH Web | Responsive panel, selection quizzes, preferences, and slash commands | Installation, quizzes and removal tested on Windows with 0.3.0-rc.5, 0.4.0-alpha.1 through alpha.3, 0.4.0-rc.1 and rc.2, and 0.4.1-alpha.1. Earlier Linux runs verified quizzes and preferences with the official DeepSeek API. |
| Official DSH Desktop | Attune sidebar, slash commands and a Windows desktop pet | The Windows pet was verified to load in Desktop 0.2.2-rc.5. |
| DSH Go, local engine | Native panel when the bridge is available, plus Web and slash-command options | Panel schema and a simulated bridge tested. Physical-device testing is pending. |
| DSH Go, SSH or relay | Slash commands. The Web panel depends on the connection mode. | Protocol reviewed. Physical-device testing is pending. |
| DSHA | Standard Web UI and commands in its bundled DSH engine | Physical-device testing is pending. |
| Whaleness for Android and iOS | Host-provided slash commands through Mobile Gateway | Gateway and App testing is pending. |

See [DSH Go and other mobile clients](docs/dsh-go.en.md) for the client-specific entry points.

### Test with the official DeepSeek API

The 0.5.0 test ran DSH Web 0.2.2-rc.5 on an H100 server with the official DeepSeek `deepseek-flash` API. After a generic reply about a weekend prototype was selected, the model drew on the conversation about finding study seats and tracking opening hours. It generated a two-choice quiz in about three seconds. **Remember this** assigned the preference to the brainstorming persona. A follow-up brainstorming turn used it, and switching to review in the same conversation used the review persona.

The earlier 0.1.0 test used DSH Web 0.2.2-rc.1 on an H100 server with the official API. Three test situations generated two-choice quizzes in 1.9, 2.2, and 2.7 seconds.

The requests showed the preference entering the next conversation only after it was confirmed. A correction changed the assistant's opening and prompted it to give a concrete example. Deleting the rule with **Also forget the answer that supported this rule** removed the rule and its source answer from the archive. The test also checked duplicate answers, rejected proposals, and the recommendation cooldown.

## Data and removal

- Quizzes, answers, proposed preferences, and confirmed rules are stored on the DSH host. The default file is `$DSH_HOME/storages/dsh-attune/state.json` or `~/.dsh/storages/dsh-attune/state.json` when `DSH_HOME` is unset. If you set `dataDir`, look for `state.json` in that directory.
- Attune sends the reviewed excerpt, conversation context, and optional feedback to the configured model when you generate the quiz. The archive stores the generated quiz and its learning evidence. For ordinary chats, Attune adds up to eight applicable confirmed rules within a 900-character context budget.
- Clients connected to one host share that host's profile data. A local phone engine and a separate computer host each have their own archive. Attune is designed for one user per host.

To uninstall from Web, run the following command on the host and restart DSH.

```sh
dsh plugin --profile web remove dsh-attune
```

For another profile, use its name. For official Desktop, use the in-app plugin manager, or launch Desktop once to initialize its profile, quit it fully, and run `dsh plugin --profile desktop remove dsh-attune` with the CLI that Desktop installed. Reopen Desktop afterward.

To erase stored preferences as well, stop the hosts using the same archive and confirm the actual data directory before removing the plugin's files. Profiles on the same host may share the archive.

## Development and credits

```sh
npm test
npm pack --dry-run
```

The code and original sample quiz are released under the [MIT License](LICENSE). The bundled whale-maid artwork comes from [SlimeNull and the Chubby Whale contributors](https://github.com/SlimeNull/ChubbyWhale) and is distributed along with screenshots featuring the character under CC BY-NC-SA 4.0 for noncommercial use. See the [artwork notice](ASSETS-NOTICE.md) for full attribution. [dsh-novel-craft](https://github.com/shiyan688/dsh-novel-craft) inspired the workflow of turning a small choice into an editable rule for future context.
