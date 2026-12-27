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

In **Model settings**, choose **Use on-device AI**. Type a goal in the bottom field. The local adapter requests a JSON schema from the loopback server. It sends no key. Only select it if you control that server.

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

Native calls use one offered function with an empty argument object. Publisher and channel are encoded in its name. Structured mode accepts only a single `tool` field from the offered names. The browser rebuilds this list on every turn.

| Tool family                | Evidence or effect                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `approved_room`            | Ask the schedule agent for the approved room and revision. Selecting this first keeps the run local to the organizer. |
| `discover_publishers`      | Read the local registry and its access levels. Peer manifests are fetched only after consent.                         |
| `check_*`, `compare_all_*` | Request permission separately for each chosen publisher. Read a page, calendar or both.                               |
| `retry_*`                  | Ask again for a bounded follow-up on an unresolved read. Denied publishers are removed.                               |
| `recent_checks`            | Read up to three replay-validated local receipts and the latest recorded review status.                               |
| `explain_rooms`            | Relate observations to the verified catalog mappings.                                                                 |
| `suggest_correction`       | Offer the existing human review flow when enabled. No model tool can publish.                                         |
| `finish`, `clarify`        | End the run or ask the visitor to narrow the goal.                                                                    |

The planner allows eight turns and two attempts per publisher. Its 60-second active budget pauses during a consent prompt for up to five minutes. Individual transport requests have a ten-second timeout. A planner can misunderstand a goal. Check the requested scope before allowing contact.

The browser runs the pinned Cognizant runtime for delegated checks. The organizer coordinator calls the schedule specialist. A permitted venue network supplies the calendar reader. Those specialists use the scripted interpreter in planned checks. Page-only observations use the direct reader. Registered origins and the named networks limit discovery.

The parser checks event identity, interval, room mappings, publication timing and the organizer revision. Live observations expire after 30 seconds. The planner receives compact results instead of website markup, file contents, arbitrary room text or editor credentials. Model prose cannot set the verdict. The editor validates the proposed edition, approval and operation identity separately. When a reply is lost, use **Check status and publications** to reconcile the original operation.

## Evaluate and release

With the three sites and the model running, use `npm run evaluate` for real local model turns in isolated Chrome sessions. It checks observed requests and results, injects one temporary download failure, and declines reads outside each scenario. It never approves a publication. Use `npm run compare` to time the scripted and direct paths. Stop the sites before `npm run check`. The automated provider tests use fixtures and require no inference service.

The repository targets local origins. A public deployment needs three independent HTTPS origins. Update the origin registry, all manifests, the organizer network and Riverside worker together. Configure the Worker routes and persistent bindings for each service. Build the frontend assets and verify each Worker bundle with Wrangler’s deploy dry run before publishing. Check cross-origin permissions, public downloads, editor decisions, independent restart recovery and conformance on the actual hosts. Never embed a provider key in a public build.

The demo covers one workshop and two registered publishers. Northbridge supports calendar reviews. Riverside is read only. A hosted download cannot establish what an attendee previously imported into a private calendar. Future extensions could support event selection and onboarding additional publishers with verified catalogs.
