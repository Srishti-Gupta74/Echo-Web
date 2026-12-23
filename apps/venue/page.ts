import type {
  HTMLRewriter as Rewriter,
  Response as WorkerResponse,
} from "@cloudflare/workers-types";
import { z } from "zod";
import { edition, scoped, sites } from "../publication";

declare const HTMLRewriter: typeof Rewriter;

const page = edition.extend({
  uid: z.string(),
  name: z.string(),
  venue: z.string(),
  title: z.string(),
  description: z.string(),
  startUtc: z.iso.datetime(),
  endUtc: z.iso.datetime(),
});
export async function renderPage(
  shell: Response,
  publication: Response,
  id?: string,
  origin: string = sites.venue,
) {
  const html = new HTMLRewriter();
  const remove = (selector: string) =>
    html.on(selector, {
      element(node) {
        node.remove();
      },
    });
  const fill = (selector: string, value: string) =>
    html.on(selector, {
      element(node) {
        node.setInnerContent(value);
      },
    });
  if (publication.status === 400) {
    remove("nav, article, #visit, #calendar, script");
    fill("#loading", "This event link is invalid.");
  } else {
    html.on("a[download]", {
      element(node) {
        node.setAttribute("href", scoped(origin + sites.calendar, id));
      },
    });
    if (!publication.ok) {
      remove('article, #visit, a[href="#visit"]');
      fill(
        "#loading",
        "The event page is temporarily unavailable. The calendar is published independently.",
      );
    } else {
      const info = page.parse(await publication.json());
      remove("#loading");
      html.on("article", {
        element(node) {
          node.removeAttribute("hidden");
          node.setAttribute("data-session-uid", info.uid);
          node.setAttribute("data-edition", String(info.version));
          node.setAttribute("data-published", info.published);
        },
      });
      html.on("#visit", {
        element(node) {
          node.removeAttribute("hidden");
        },
      });
      fill("#forum", info.name);
      fill("#title", info.title);
      fill("#abstract", info.description);
      fill("#venue", info.venue);
      fill("#room", info.room);
      fill(
        "#date",
        new Date(info.startUtc).toLocaleDateString("en-GB", {
          timeZone: "UTC",
          dateStyle: "full",
        }),
      );
      for (const [selector, instant] of [
        ["#start", info.startUtc],
        ["#end", info.endUtc],
      ] as const) {
        html.on(selector, {
          element(node) {
            node.setAttribute("datetime", instant);
            node.setInnerContent(instant.slice(11, 16));
          },
        });
      }
      fill("#updated", `Page updated ${new Date(info.published).toUTCString()}`);
    }
  }
  return html.transform(shell as unknown as WorkerResponse) as unknown as Response;
}
