/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "monospace",
        ],
      },
      colors: {
        board: "#bbada0",
        cell: "#cdc1b4",
      },
      boxShadow: {
        soft: "0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.04)",
        lift: "0 4px 6px rgba(15, 23, 42, 0.04), 0 12px 28px rgba(15, 23, 42, 0.08)",
      },
      keyframes: {
        pop: {
          "0%": { transform: "scale(0.6)", opacity: "0.5" },
          "70%": { transform: "scale(1.05)", opacity: "1" },
          "100%": { transform: "scale(1)", opacity: "1" },
        },
        merge: {
          "0%": { transform: "scale(1)" },
          "50%": {
            transform: "scale(1.18)",
            boxShadow: "0 0 18px rgba(255, 220, 100, 0.9)",
          },
          "100%": {
            transform: "scale(1)",
            boxShadow: "0 0 0 rgba(255, 220, 100, 0)",
          },
        },
        floatUp: {
          "0%": { transform: "translateY(0)", opacity: "1" },
          "100%": { transform: "translateY(-32px)", opacity: "0" },
        },
        scorePulse: {
          "0%": { transform: "scale(1)" },
          "50%": { transform: "scale(1.12)" },
          "100%": { transform: "scale(1)" },
        },
        bouncedot: {
          "0%, 80%, 100%": { transform: "scale(0.6)", opacity: "0.4" },
          "40%": { transform: "scale(1)", opacity: "1" },
        },
        completePulse: {
          "0%": { boxShadow: "0 0 0 0 rgba(16, 185, 129, 0.7)" },
          "70%": { boxShadow: "0 0 0 8px rgba(16, 185, 129, 0)" },
          "100%": { boxShadow: "0 0 0 0 rgba(16, 185, 129, 0)" },
        },
        fadeIn: {
          "0%": { opacity: "0", transform: "translateY(-4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        pop: "pop 180ms ease-out",
        merge: "merge 220ms ease-out",
        floatUp: "floatUp 700ms ease-out forwards",
        scorePulse: "scorePulse 250ms ease-out",
        bouncedot: "bouncedot 1.2s ease-in-out infinite",
        completePulse: "completePulse 1s ease-out 1",
        fadeIn: "fadeIn 120ms ease-out",
      },
    },
  },
  plugins: [],
};
