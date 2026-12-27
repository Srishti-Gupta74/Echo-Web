# Echo

Echo checks whether an event's public page and downloadable calendar agree with the organizer's approved room. If the calendar is out of date, a venue editor can review a correction. Echo then reads both publications again to verify what an attendee can see.

## Run locally

Use Node.js 24.14 or later in the 24.x line and npm. The browser tests and comparison script also need Google Chrome. The first build downloads and verifies a pinned copy of the browser agent runtime.

From the repository root, run these commands in PowerShell.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run dev
```

On macOS or Linux, use `npm` in place of `npm.cmd`. Leave the terminal open while you use the app. Press Ctrl+C to stop the servers.

| Site | Local address | Purpose |
| --- | --- | --- |
| Echo | [Workspace](http://127.0.0.1:5173/) | Check publications and review evidence |
| Northbridge | [Venue page](http://127.0.0.1:5174/) | View the event and download the calendar |
| Riverside | [Workshop directory](http://127.0.0.1:5175/) | Try a read-only publisher with different room names |

Use the addresses exactly as shown. Each service checks the origin. The two publisher links above show sample data. To see changes from your own demo, follow the links in [Publishers](http://127.0.0.1:5173/#publishers).

## Try the workshop demo

1. In **Publishers**, open the venue page and download the calendar. In a fresh demo, the page shows **B-204**. Open the `.ics` file in a text editor and look for `LOCATION:A-101`.
2. In **Workspace**, select **Check publications**. Choose **Allow once** to read the venue. Choosing **Decline** stops the check before Echo contacts the venue.
3. Open **Inspect evidence** to compare the workshop ID, UTC times, room and publication versions.
4. Select **Review correction**, continue to the venue editor and check the proposed change. Decline to leave the file untouched, or approve and publish to release a new edition.
5. Download the file again from the same demo link. You can also open [Developers](http://127.0.0.1:5173/#developers) to inspect the file locally without uploading it.

If the editor's reply is lost, choose **Check status and publications** to look up the original request without repeating the write. [History](http://127.0.0.1:5173/#history) can replay a saved check offline using its recorded observations.

To start over, open **Publishers → Open venue editor → Reset demo**. Reset restores the starting rooms and advances the versions. To try the alternative publisher, select **Check Riverside** in Publishers.

## How checks work

The browser coordinator asks the schedule agent for the approved revision. After consent, Echo loads the selected venue's network and reads the public outputs. Deterministic rules check identity, timing, room aliases and freshness. The venue controls publication.

The default interpreter is scripted and needs no key. **Model settings** supports a compatible HTTPS provider that permits browser requests. Your question and read results can reach that provider, and charges may apply. For a comparison without model calls, open the session details or evidence and select **Run direct check**.

## Development and tests

Stop the development servers before running the full suite. It starts its own services on ports 5173–5175.

```powershell
npm.cmd run check
```

| Command | What it does |
| --- | --- |
| `npm.cmd run lint` | Check formatting and lint rules |
| `npm.cmd run typecheck` | Run strict TypeScript checks |
| `npm.cmd test` | Run unit tests |
| `npm.cmd run build` | Build the organizer and publisher interfaces |
| `npm.cmd run test:storage` | Test persistence, concurrent edits and restart recovery |
| `npm.cmd run test:browser` | Run desktop and mobile browser tests |
| `npm.cmd run load` | Measure local reads with all three servers running |
| `npm.cmd run compare` | Compare direct and delegated checks with all three servers running |

If a port is busy, close the earlier development session before starting another. If the venue window does not open, allow pop-ups for the workspace. After editing frontend files, rebuild and refresh the browser.
