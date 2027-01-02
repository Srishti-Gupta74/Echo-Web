# How Echo checks what attendees receive

A venue can update its website and leave an old location in its downloadable calendar. Echo compares each publication with the organizer’s approval. A separate editor controls the calendar release. A fresh read establishes what a visitor can download after the decision.

```mermaid
flowchart TD
    Goal[Visitor goal] --> Planner[Model in a bounded tool loop]
    Planner --> Local[Schedule and browser history]
    Planner --> Consent{Permission for this read?}
    Consent -->|No| Denied[Remove publisher from this run]
    Consent -->|Yes| Network[Validate publisher manifest and network]
    Network --> HTML[Read public HTML]
    Network --> Reader[Browser calendar agent]
    Reader --> File[Download iCalendar]
    HTML --> Rules[Compare with latest approval]
    File --> Rules
    Rules -->|Restricted observations| Planner
    Rules --> View[Results and receipt]
    View -->|Eligible suggestion| Editor[Venue editor decision]
    Editor -->|Approved and current| Release[Versioned calendar release]
    Release --> Recheck[Independent direct check]
    Recheck --> Rules
```

## Run a model locally

Follow the [setup instructions](../README.md) to run Echo on its three local origins. A model is optional. For on-device planning, start a trusted llama.cpp server separately with compatible weights that you have permission to use. For example, with a local Qwen3 GGUF file named `qwen.gguf`, run the following command in its directory.

```sh
llama-server -m qwen.gguf --alias echo-qwen --host 127.0.0.1 --port 8191 -c 4096 -np 1 --jinja --reasoning off --no-webui --log-disable
```

In **Model settings**, choose **Use on-device AI**. Type a goal in the bottom field. The local adapter requests a JSON schema from the loopback server. It sends no key. Only select it if you control that server. To compare another set of weights, run a second server with the same alias on port 8192 and choose **Use second local model**. Each selection stays in this tab until reload.

In **Investigate → Model settings**, **Use two local models** sends an investigation goal to a planner on port 8193 and checks fresh proposals with a verifier on port 8192. Run two trusted llama.cpp servers with distinct weights in separate terminals. The example assumes both GGUF files are in the working directory. Model files stay outside the repository.

```sh
llama-server -m Qwen3-4B-Q4_K_M.gguf --alias echo-planner --host 127.0.0.1 --port 8193 -c 4096 -np 1 --jinja --reasoning off --no-webui --log-disable
```

```sh
llama-server -m Qwen3-1.7B-Q4_K_M.gguf --alias echo-qwen --host 127.0.0.1 --port 8192 -c 4096 -np 1 --jinja --reasoning off --no-webui --log-disable
```

Before the initial decision, Echo checks that each server's `/v1/models` response lists a single model with the expected alias and a different positive `meta.n_params` value. These checks detect common setup errors. They rely on server self-reports and cannot authenticate weights. Missing servers, invalid responses or timeouts stop planning. Select a single model explicitly if resources are limited. The selection is shared with Workspace, where only the planner on port 8193 runs.

For hosted planning, enter a compatible HTTPS chat completions base URL, model and personal key. Choose the supported response format, enable **Plan questions with AI**, then select **Apply**. The provider must accept browser requests. It receives the question and compact tool results, which can include recent check summaries. Charges may apply. Keep credentials out of prompts. The key stays in tab memory until switching to local mode or reloading.

Try asking which room the organizer approved, then ask to compare both publishers’ calendars. Check each consent dialog for the requested publisher and channels. Expand **Activity** to see actual tool names, results and elapsed times. To test a review, enable **Allow correction suggestions** and ask for a correction to Northbridge’s calendar. Only a current, eligible mismatch can open the review flow. Verify the file again from **Publishers** after the venue editor decides.

## Execution modes

| Mode            | How to use it                                                    | Who selects the reads                                        |
| --------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ |
| Scripted        | Start without a model                                            | A local interpreter follows network instructions             |
| Guided provider | Apply a provider with planning disabled                          | The network constrains provider calls to the guided sequence |
| AI planner      | Type a goal with planning enabled                                | A model chooses a permitted action after each observation    |
| Direct          | Open session details or evidence and select **Run direct check** | A deterministic client reads both publications               |

The check buttons have fixed scopes. On-device mode uses the scripted network for those buttons. An unavailable planner stops with an error. The visitor can start a separate check.

## Tool and permission boundaries

The browser rebuilds the permitted targets after each observation. Both native calls and structured responses must match one offered action and its exact argument schema. The model selects coverage, then decides the order of individual reads. Successful sources leave the list. An incomplete read can be retried once with new consent. A refusal removes the entire publisher for that run.

| Tool family           | Evidence or effect                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `approved_room`       | Ask the schedule agent for the approved room and revision. Selecting this first keeps the run local to the organizer. |
| `discover_publishers` | List registered publisher names locally.                                                                              |
| `inspect_publisher`   | After consent, validate one peer’s manifest, network, catalog and review policy without reading publications.         |
| `plan_reads`          | Specify the publisher set and channels to investigate. This step performs no reads.                                   |
| `read_publication`    | Request permission for one source in the plan and report the observation.                                             |
| `recent_checks`       | Read up to three replay-validated local receipts and the latest recorded review status.                               |
| `explain_rooms`       | Explain room mappings from current or previous observations. A follow-up checks the latest organizer revision.        |
| `suggest_correction`  | Offer the existing human review flow when enabled. No model tool can publish.                                         |
| `finish`, `clarify`   | End the run or ask the visitor to narrow the goal.                                                                    |

For an initial on-device Workspace publication plan, the model proposes a tool, publisher scope and publication format. A second local call extracts only the format from the goal. This separates how many venues to check from whether the request covers pages, calendars or both. The proposal uses the first call’s publisher scope and the second call’s format. If the formats disagree, the dialog shows the original choice as an alternative. Disagreements and plans covering both formats require explicit scope confirmation or replanning before contact. Declining at that step cancels the plan. Check the selected publishers even if the formats agree. **Edit planned sources** lets the organizer change the proposed set. **Replan** cancels the pending request, constrains subsequent tool choices to the selection and asks for fresh permission. Hosted planners skip the second call.

The planner allows ten turns and two attempts per source. Its 60-second active budget pauses during a consent prompt for up to five minutes. Individual transport requests have a ten-second timeout. A planner can misunderstand a goal. Check the requested scope before allowing contact.

The browser runs the pinned Cognizant runtime for delegated checks. The organizer coordinator calls the schedule specialist. A permitted venue network supplies the calendar reader. Those specialists use the scripted interpreter in planned checks. Page-only observations use the direct reader. Registered origins and the named networks limit discovery.

The parser checks event identity, interval, room mappings, publication timing and the organizer revision. Live observations expire after 30 seconds. The planner receives compact results instead of website markup, file contents, arbitrary room text or editor credentials. Model prose cannot set the verdict. The editor validates the proposed edition, approval and operation identity separately. When a reply is lost, use **Check status and publications** to reconcile the original operation.

## Event creation

In **Publishers**, select **Create an event** to set a public demo title, UTC interval and initial room. The organizer derives separate edit credentials for each event from its cookie and a random selection ID. Each venue imports the organizer’s initial public revision once. Later organizer changes leave venue editions intact. Northbridge supports calendar reviews. Riverside has no editor.

This browser remembers event titles and selection IDs in local storage. The organizer cookie expires after seven days. A selection link alone cannot restore editor access. Switching events reloads the workspace and clears in-memory planner context. Publisher histories and approval revisions remain scoped to their demo IDs.

## Investigate connected schedules

Run `npm run dev` and open **Investigate** in the organizer. The organizer uses a local connector on port 5176 that accepts requests from the organizer origin. Keep the connector on loopback. Enter one trusted reference plus one to five publications. Choose a planning model or select **Check without a model**. Manual checks start with no publications or fields selected. After consent they check the selected publications once without inference or automatic retries.

To try an offline comparison with a local model, select **CSV schedule** for both inputs. Paste the first block as the reference and the second as the publication.

```csv
uid,title,location,start
42,Design clinic,Studio,2028-03-07T10:00:00+05:30
```

```csv
uid,title,location,start
42,Design clinic,Library,2028-03-07T04:30:00Z
```

Ask “Check the time and room and draft corrections.” Review the proposed scope. Select just **start** and **location** and allow the plan. The start times represent the same instant. The room differs. Inspect the evidence and **Activity** to see which actions the model chose. Drafts use the verified field values and stay unsent.

The model receives the goal, numbered source types, permitted actions and summary counts. It chooses coverage, orders reads and can retry a failed read once, request a draft or filter previous evidence. Ask for a draft after a check to reuse existing evidence. Ask to retry unavailable sources or recheck conflicts to propose a narrower plan. Echo derives available actions from the last report, offers the affected sources and the union of affected fields, and asks again before making fresh reads. A new report contains only the selected results. Only approved targets can be read.

A fresh investigation can compare any nonempty combination of title, start, end, location and status. The model proposes an action and scope. Review the original request, reference, publications and fields before allowing reads. An editable proposal can still be wrong.

On device, an English glossary matches phrases in the request. A separate check groups field and publication mentions by clause, distinguishes exclusions and detects incompatible selections. For an initial request without specific attributes, the model first checks whether the user wants an audit. A previous report keeps review, recheck and draft actions available without this extra step.

For new comparisons the same local model interprets the fields in a separate call without the proposed plan or earlier results. When the request specifies only exclusions, that call identifies the omitted fields and Echo takes the complement. If a field answer mixes full and partial coverage, Echo can ask once for individual fields. Echo compares both field proposals with the scope inferred from the request and prefers a supported proposal. When the publication differs or neither field proposal resolves a conflict, a separate model call compares two interpretations without identifying which proposed them. A revised scope needs corroboration. The calls share a model and can share mistakes, especially on idioms and complex negation.

With two local models, the planner gets the original goal with field and publication hints for a new session. Model output must choose either a single full-audit marker or a list of individual attributes. A fresh proposal triggers a separate interpretation by the verifier using the goal, publication labels and local glossary hints. The verifier sees neither the first proposal nor previous evidence. Both models can still make the same mistake. When the models agree on a supported publication, Echo can ask the planner to judge each attribute separately from the original request. This happens when the proposals add fields beyond a partial glossary match or when they differ and the glossary cannot support the first proposal. Missing glossary entries alone cannot resolve a disagreement in favor of full coverage. This call receives neither proposal nor previous evidence. Its complete answer must match one candidate exactly. An uncertain attribute or a third interpretation triggers clarification. This step reuses the planner and can share its biases. Recognized exclusions disable this tie-break. For unresolved explicit constraints the verifier can also recheck fields separately. If the models agree and only a partial glossary hint conflicts, the field check must confirm their selection. A split decision asks for clarification. Recognized exclusions and explicit full coverage remain protected. Echo requires a supported proposal to resolve disagreement and asks the user if a resolution would widen conflicting publication choices to all sources. The permission dialog flags differing selections. The verifier has no read or write actions. Reviews, drafts, targeted retries and actions after approval use the primary model alone.

An unresolved scope opens a question with no preselected publications or fields. Pick both before allowing access or decline and rephrase. A request classified as unrelated or unclear stops without offering reads. Malformed replies stop the investigation. Hosted planners, evidence reviews, drafts and targeted rechecks skip the local scope checks.

Echo checks the reference again before returning a fresh report. If the planner fails after a publication attempt, Echo stops further publication reads and marks untouched sources as unread. The report warns about the interruption and retains observations only if the reference still agrees. Cancellation, an expired execution budget or a failed reference check prevents recovery. **Monitor these sources** repeats the approved plan without model calls while the view remains open. Sleeping tabs can delay checks. Pasted data and local files remain snapshots.

### Source formats

- CSV and Sheets need a unique header row with `title`. Optional columns are `uid`, `location`, `start`, `end` and `status` (confirmed, cancelled or tentative). Use ISO dates or timestamps with explicit UTC offsets.
- Use direct public HTTPS links without secrets or redirects. The connector resolves public IPv4 addresses and limits each download to 1 MiB. The parser looks for JSON-LD events or dated HTML listings with headings. It does not execute page scripts. Calendar subscriptions accept HTTPS or webcal links. Echo always downloads them over HTTPS. Single events can use UTC, all-day dates or named time zones recognized by the runtime. Zone rules come from the runtime's time zone database. Custom rules, ambiguous or nonexistent wall times, floating timestamps and recurring series are unsupported.
- To compare a conference program with its calendar, use **Conference schedule (JSON)** as the reference and **Public calendar (.ics)** as the publication. Supply the direct pretalx schedule JSON and calendar exports. Select start, end and location to check logistics separately from differences in how speaker names are displayed. You can also import a local JSON export or connect a direct public CSV feed.
- Provide 1–100 complete reference rows. Publications can have up to 1,500 supported entries. Echo checks each reference event against each selected publication. Extra publication events are outside the comparison. Shared unique identifiers take priority. If a shared identifier is unavailable, a unique HTTPS event link can associate differently titled sessions. Echo never fetches links found inside an event. A unique title can link events when stronger identifiers are missing. Conflicting identifiers, ambiguous matches and unavailable fields yield unknown results.

For optional account reads, enable the corresponding Google API and create a desktop OAuth client. Keep the downloaded JSON outside the repository. Set `ECHO_GOOGLE_CLIENT` to its absolute path before starting Echo. Select **Google Calendar** or **Google Sheets**, enter a calendar ID or a spreadsheet ID or sharing link and an A1 range, then choose **Connect Google**, **Open Google sign-in** and **Check connection**. Each service requests its own read-only scope. Calendar reads cover the next 90 days with a limit of six pages, 1,500 events, 12 seconds and 1 MiB across the entire read. An incomplete page sequence fails the read. For Sheets, the A1 range determines which tab and rows to read. A sharing link supplies only the document ID. Include the tab name in the range to read a specific tab. The connector keeps access tokens in memory for up to one hour. Reloading loses the tab session. **Disconnect** clears local access for that service.

### Monitor Google schedules in the background

On Windows, open **Investigate** in a regular browser profile and expand **Background monitoring**. Enter a Sheets link or ID, a range including headers and an explicit calendar ID. Choose the columns present in the sheet and an interval. Use **Connect for background checks** and grant both read-only permissions. Google grants access across the account's spreadsheets and calendar events. Echo saves one selected pair per browser profile when you choose **Allow recurring Google reads**. The sign-in expires after ten minutes if unused.

Keep the PC awake and the connector running. Closing the tab is fine. `npm run dev` includes the connector. To run just the connector after stopping the app, use `npm run connectors`. Run only one copy. After a restart the connector runs one overdue check per active monitor. Echo does not install a Windows startup task.

Each check refreshes access and reads the specified range, the next 90 days of Calendar events and the range again. A changed reference or a failed read leaves the last verified report marked stale. Temporary failures delay retries up to six hours. An expired grant requires reconnection. Missing or ambiguous events remain unknown. The monitor makes no model calls or edits. **Use sources for review** loads the pair into a separate investigation that requires fresh tab access and evidence.

The connector stores the renewal credential, settings, latest differences and 20 check summaries under `Echo\monitors` in Windows local application data. Windows protects the files for the signed-in user. The browser keeps a random control key in site storage. Anyone with that profile can manage the monitor. **Pause monitoring** keeps the saved record. **Remove monitor** deletes it and stops checks. Remove the monitor before clearing browser data. If you lose the key, stop the connector and remove the `.watch` files in that folder to clear all monitors for this Windows user. You can also revoke Echo's access in Google Account settings.

### Windows notifications

While the connector runs, each verified check can send one local Windows notification summarizing new or changed field conflicts. Alerts are on by default. Open **Investigate** and expand **Background monitoring** to turn off **Windows notifications** or **Send test notification**. A test uses no Google access. Chrome can be closed. The Windows PowerShell host posts a count and a local review link. The link contains a random alert ID. Event details and credentials stay out of the notification. Monitors started in Chrome use the installed Chrome link handler when available. Other browsers use the Windows default. If a link opens in the wrong profile, open **Investigate** in the profile that started monitoring and select **Open discrepancy review** under **Background monitoring**.

Opening a review requires the monitor key stored in that profile. Echo reads the Sheet before and after reading Calendar, then shows only conflicts whose event, field and values still match that alert. Resolved differences disappear. A later recurrence gets a new link after a verified resolution. Eligible changes use the existing Calendar review flow. The monitor supplies read access for those two sources only. Google edit permission and explicit approval in Echo are still required before a write.

Echo remembers which conflicting values it has already announced across restarts. A resolved conflict can trigger another alert if it returns. Unknown fields and failed reads do not trigger discrepancy alerts. Blocked or failed deliveries are retried at the next successful check if the difference persists. If Windows accepts the request but Echo cannot confirm it in Notification Center, Echo reports the uncertainty and suppresses repeats. Windows notification settings and Do Not Disturb can hide banners. The connector does not change these settings.

### Correct a Google Calendar event

Use Google Sheets as the reference and an explicit Calendar ID instead of the `primary` alias. Try a dedicated test calendar first. Echo requires a complete read, owner access and a confirmed, unlocked, standalone event you organize without guests. Monitoring and model tools have no edit action.

Use the columns `title`, `location`, `uid`, `start` and `end`. Expand the A1 range to cover them. Choose the fields to compare in the read plan. Echo offers corrections for eligible conflicts among those fields. For multiple events on the same calendar, tick the rows to include or choose **Select all eligible events**. Review up to ten events at a time. The preview lists the exact edits for each Sheet row. Review other calendars separately.

- **Title** requires a unique shared iCalendar UID. Include title in a check and expand **Find event UIDs for Google Sheets**. Identify the correct event by name and date and copy its UID into the corresponding Sheet row. Keep that UID when changing the title. Run a fresh check. A similar title or time alone cannot authorize a rename.
- **Date and time** require both start and end in the Sheet and the comparison. Format those columns as plain text. For timed events use ISO timestamps with offsets, such as `2030-05-15T09:00:00+05:30` and `2030-05-15T10:00:00+05:30`. The review shows browser-local times and UTC. All-day events use dates with an exclusive end. A one-day event on May 15 starts on `2030-05-15` and ends on `2030-05-16`. Echo preserves the event type and checks both endpoints together.
- **Location** requires a value on both sides. A unique title can identify an event for location and schedule corrections. When only the title identifies the event, conflicting times must be resolved together with a location change.

Enable `https://www.googleapis.com/auth/calendar.events.owned` in Google Auth Platform Data Access. **Review Calendar correction** or **Review selected events** opens a single review with one operation ID. Authorize Google access as the calendar owner and choose **Check edit permission**. This scope permits event management across owned calendars. The connector binds the token to one three-minute review and discards local access on use, cancellation or expiry. Revoking the app's Google account permission is a separate step.

One approval covers only the listed events and changes. The connector rejects duplicate rows and event IDs, checks all selected event versions before any write and rereads the Sheet before each write. A changed source or an expired review stops further edits. Each event gets a separate PATCH conditioned on its own ETag with the reviewed fields and a private `echoCalendarOperation` marker. The connector allows 45 seconds to start these writes and stops early on a lost reply, authorization failure, rate limit or server error.

Updates cannot commit atomically. A concurrent edit can invalidate one event while other updates succeed. Successful edits stay in place. Echo reads each potentially updated event by ID and checks its approved fields and operation marker against a fresh reading of its Sheet row. The receipt counts only individually verified events and distinguishes rejected edits, skipped writes and uncertain outcomes. Matching values alone leave attribution unresolved. Use a fresh comparison before approving outstanding corrections.

Google evidence stays in connector memory for ten minutes, or longer while bound to an active review. **Verify again without editing** can reconcile an uncertain response until ten minutes after the review expires. Reloading the tab, reconnecting or restarting the connector loses that recovery context. In that case reconnect and compare again before considering another edit. The private ID stays on the event until replaced or removed.

### Measure planning

With the model running, use `npm run benchmark` to evaluate 160 initial plans across four publication scopes, eight field sets and five phrasings. Set `ECHO_SECOND_MODEL=1` for port 8192 or use `npm run benchmark -- --paired` for both ports. The paired benchmark allows 40 seconds per plan, including the model checks. Its individual HTTP requests have the same ten-second limit as the app. The summary separates exact field selection, publication selection, overall matches and latency. Use `npm run benchmark -- --combinations` to check every nonempty subset of the five fields by name against one calendar among three publications. This mode fails on any incorrect plan. Full workflow checks run separately.

## Evaluate and release

With the three sites and the model running, use `npm run evaluate` for real local model turns in isolated Chrome sessions. It checks observed requests and results, injects one temporary download failure, and declines reads outside each scenario. It never approves a publication. Set `ECHO_SECOND_MODEL=1` to evaluate port 8192 and `ECHO_EXTRA_GOALS=1` to include additional paraphrases. Use `npm run compare` to time the scripted and direct paths. Stop the sites before `npm run check`. The automated provider tests use fixtures and require no inference service.

The repository targets local origins. A public deployment needs three independent HTTPS origins. Update the origin registry, all manifests, the organizer network and Riverside worker together. Configure the Worker routes and persistent bindings for each service. Build the frontend assets and verify each Worker bundle with Wrangler’s deploy dry run before publishing. Check cross-origin permissions, public downloads, editor decisions, independent restart recovery and conformance on the actual hosts. Never embed a provider key in a public build.

The demo uses two registered origins and a fixed room catalog. Discovery validates these peers only. A hosted download cannot establish what an attendee previously imported into a private calendar.
