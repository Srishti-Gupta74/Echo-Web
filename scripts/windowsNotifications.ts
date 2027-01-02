import { execFile } from "node:child_process";
import { join } from "node:path";
import { z } from "zod";
import type { Delivery } from "../apps/organizer/src/background.ts";
import { sites } from "../apps/publication.ts";

const script = String.raw`
$ErrorActionPreference='Stop'
$id=(Get-StartApps | Where-Object { $_.AppId -like '*\WindowsPowerShell\v1.0\powershell.exe' } | Select-Object -First 1).AppId
if (!$id) { throw 'Missing Windows PowerShell shortcut' }
$manager=[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
$null=[Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime]
$null=[Windows.UI.Notifications.ToastNotificationHistory, Windows.UI.Notifications, ContentType=WindowsRuntime]
$null=[Windows.UI.Notifications.NotificationSetting, Windows.UI.Notifications, ContentType=WindowsRuntime]
$notifier=$manager::CreateToastNotifier($id)
$null=[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime]
$xml=New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml([Console]::ReadLine())
$root=$xml.DocumentElement
if ($root.GetAttribute('launch').StartsWith('google-chrome:') -and !(Test-Path 'Registry::HKEY_CLASSES_ROOT\google-chrome\shell\open\command')) {
  $root.SetAttribute('launch',$root.GetAttribute('launch').Substring('google-chrome:'.Length))
}
$toast=[Windows.UI.Notifications.ToastNotification]::new($xml)
$toast.Tag=[guid]::NewGuid().ToString('N').Substring(0,16)
$toast.Group='EchoSchedules'
$notifier.Show($toast)
Start-Sleep -Milliseconds 750
if ($manager::History.GetHistory($id) | Where-Object { $_.Group -eq $toast.Group -and $_.Tag -eq $toast.Tag }) {
  'sent'
} elseif ($notifier.get_Setting() -ne 'Enabled') {
  'blocked'
} else {
  'unconfirmed'
}
`;

export function toastXml(count: number | "test", alert?: string, chrome = false) {
  if (count !== "test" && (!Number.isSafeInteger(count) || count < 1)) throw Error();
  const title =
    count === "test"
      ? "Notification test"
      : count === 1
        ? "1 new schedule difference"
        : `${count} new schedule differences`;
  const path =
    alert === undefined ? "#investigate" : "#investigate/alert/" + z.uuidv4().parse(alert);
  const url = (chrome ? "google-chrome:" : "") + sites.organizer + "/" + path;
  const message =
    count === "test"
      ? "Local Windows notifications are working."
      : "Click to review the differences in Echo. No edits were made.";
  return `<toast activationType="protocol" launch="${url}"><visual><binding template="ToastGeneric"><text>Echo - ${title}</text><text>${message}</text></binding></visual></toast>`;
}

export async function windowsNotification(
  count: number | "test",
  signal: AbortSignal,
  alert?: string,
  chrome = true,
): Promise<Delivery> {
  const system = process.env.SystemRoot;
  if (process.platform !== "win32" || !system || signal.aborted) return "failed";
  const xml = toastXml(count, alert, chrome);
  const executable = join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve) => {
    const child = execFile(
      executable,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 10000, maxBuffer: 16384, encoding: "utf8", signal },
      (error, stdout) => {
        const status = stdout.trim();
        resolve(
          !error && (status === "sent" || status === "blocked" || status === "unconfirmed")
            ? status
            : "failed",
        );
      },
    );
    child.stdin?.on("error", () => resolve("failed"));
    child.stdin?.end(xml + "\n");
  });
}
