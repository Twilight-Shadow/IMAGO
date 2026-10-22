import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#F9F9F9",
          900: "#FFFFFF",
          800: "#ECECEC",
          700: "#E3E3E3",
          600: "#D9D9D9",
          line: "#E5E5E5",
        },
        paper: {
          DEFAULT: "#FFFFFF",
          card: "#FFFFFF",
          line: "#E5E5E5",
        },
        signal: {
          DEFAULT: "#E8A33D",
          deep: "#B97F2E",
        },
        mist: "#6E6E6E",
        ok: "#5BB8A6",
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
