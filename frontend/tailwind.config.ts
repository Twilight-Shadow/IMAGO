import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#F3EFE8",
          900: "#FFFEFB",
          800: "#EBE5DB",
          700: "#E3DACD",
          600: "#DBD0C1",
          line: "#E7E0D6",
        },
        paper: {
          DEFAULT: "#FAF8F4",
          card: "#FFFEFB",
          line: "#E7E0D6",
        },
        signal: {
          DEFAULT: "#B89A73",
          deep: "#94704D",
        },
        mist: "#8B7B69",
        ok: "#8BA27B",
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
