import { cpSync } from "node:fs";
import { defineConfig } from "vite";
export default defineConfig({
  plugins: [
    {
      name: "calendar-runtime",
      writeBundle() {
        cpSync(
          new URL("../organizer/public/runtime", import.meta.url),
          new URL("./dist/runtime", import.meta.url),
          { recursive: true },
        );
      },
    },
  ],
});
