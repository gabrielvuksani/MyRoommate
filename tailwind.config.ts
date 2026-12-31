import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./client/index.html", "./client/src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      // Little height, such as a phone held sideways. The rest of it is at the end of index.css.
      screens: { low: { raw: "(max-height: 500px)" } },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      colors: {
        background: "var(--background)",
        primary: "var(--primary)",
        border: "var(--border)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
