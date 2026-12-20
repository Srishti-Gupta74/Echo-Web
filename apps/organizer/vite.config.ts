import { once } from "node:events";
import type { Server } from "node:http";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { venueServer } from "../venue/server";

async function startVenue({
  httpServer,
}: {
  httpServer: Server | null | import("node:http2").Http2SecureServer;
}) {
  const venue = venueServer();
  venue.listen(5174, "127.0.0.1");
  await once(venue, "listening");
  httpServer?.once("close", () => venue.close());
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: "demo-venue",
      configureServer: startVenue,
      configurePreviewServer: startVenue,
    },
  ],
});
