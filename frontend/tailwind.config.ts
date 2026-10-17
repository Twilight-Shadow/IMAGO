import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#0B0E17",
          900: "#10141F",
          800: "#151B2A",
          700: "#1D2436",
          600: "#283149",
          line: "#232B3F",
        },
        paper: {
          DEFAULT: "#F4F3EE",
          card: "#FFFFFF",
          line: "#E4E1D6",
        },
        signal: {
          DEFAULT: "#E8A33D",
          deep: "#B97F2E",
        },
        mist: "#9AA5BC",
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
