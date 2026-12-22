import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { waitForDaemon } from "./waitForDaemon.ts";

const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };
import tailwindcss from "@tailwindcss/vite";

const DAEMON_PORT = 4317;

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    waitForDaemon(DAEMON_PORT),
  ],
  server: {
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${DAEMON_PORT}`,
        changeOrigin: true,
        headers: {
          "x-lemmata-token": process.env.LEMMATA_TOKEN ?? "dev-token",
        },
      },
    },
  },
});
