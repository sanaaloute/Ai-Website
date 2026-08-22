import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./styles/**/*.css"
  ],
  theme: {
    extend: {
      colors: {
        background: {
          DEFAULT: "#0A0B10",
          soft: "#0E1018",
          subtle: "#12141D"
        },
        primary: {
          DEFAULT: "#3B82F6",
          soft: "#2563EB",
          accent: "#22D3EE"
        },
        glow: {
          purple: "#60A5FA",
          cyan: "#22D3EE",
          indigo: "#3B82F6"
        }
      },
      boxShadow: {
        "soft-glow":
          "0 0 40px rgba(59, 130, 246, 0.2), 0 0 80px rgba(37, 99, 235, 0.12)",
        "border-glow": "0 0 0 1px rgba(96, 165, 250, 0.35)"
      },
      backgroundImage: {
        "noise": "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'%3E%3Cfilter id='n' x='0' y='0'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='4' stitchTiles='noStitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.18'/%3E%3C/svg%3E\")",
        "radial-glow":
          "radial-gradient(circle at top, rgba(59, 130, 246, 0.16), transparent 60%), radial-gradient(circle at bottom, rgba(34, 211, 238, 0.08), transparent 55%)"
      },
      borderRadius: {
        xl: "1.25rem",
        "2xl": "1.75rem",
        "3xl": "2.25rem"
      }
    }
  },
  plugins: []
};

export default config;
