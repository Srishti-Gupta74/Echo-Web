import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
export default defineConfig({
  build: {
    rolldownOptions: {
      input: {
        directory: fileURLToPath(new URL("./directory.html", import.meta.url)),
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        review: fileURLToPath(new URL("./review.html", import.meta.url)),
      },
    },
  },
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
