import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#F4F3EE",
        surface: "#FFFFFF",
        obsidian: "#0C0E0D",
        "obsidian-elevated": "#151816",
        ink: "#111311",
        muted: "#64675F",
        hairline: "#E5E3DC",
        sage: {
          50: "#EEF8F4",
          100: "#D5EFE4",
          500: "#10B981",
          600: "#0B875B",
          700: "#086A48",
        },
      },
      fontFamily: {
        sans: ["var(--font-jakarta)", "system-ui", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(17, 19, 17, 0.04), 0 8px 24px -12px rgba(17, 19, 17, 0.08)",
        float: "0 2px 6px rgba(17, 19, 17, 0.05), 0 18px 40px -16px rgba(17, 19, 17, 0.14)",
        obsidian: "0 24px 64px -20px rgba(12, 14, 13, 0.55), inset 0 1px 0 rgba(255,255,255,0.08)",
      },
    },
  },
  plugins: [],
};

export default config;
