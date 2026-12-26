import { fontFamily } from "tailwindcss/defaultTheme";
import tailwindcssAnimate from "tailwindcss-animate";
import type { Config } from "tailwindcss";

const config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      gridTemplateColumns: {
        header: "150px 1fr 150px",
      },
      colors: {
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: "hsl(var(--card))",
        "card-foreground": "hsl(var(--card-foreground))",
        popover: "hsl(var(--popover))",
        "popover-foreground": "hsl(var(--popover-foreground))",
        primary: "hsl(var(--primary))",
        "primary-foreground": "hsl(var(--primary-foreground))",
        secondary: "hsl(var(--secondary))",
        "secondary-foreground": "hsl(var(--secondary-foreground))",
        muted: "hsl(var(--muted))",
        "muted-foreground": "hsl(var(--muted-foreground))",
        accent: "hsl(var(--accent))",
        "accent-foreground": "hsl(var(--accent-foreground))",
        destructive: "hsl(var(--destructive))",
        "destructive-foreground": "hsl(var(--destructive-foreground))",
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        "surface-subtle": "hsl(var(--surface-subtle))",
        success: {
          bg: "hsl(var(--success-bg))",
          fg: "hsl(var(--success-fg))",
          solid: "hsl(var(--success-solid))",
        },
        warning: {
          bg: "hsl(var(--warning-bg))",
          fg: "hsl(var(--warning-fg))",
          solid: "hsl(var(--warning-solid))",
        },
        danger: {
          bg: "hsl(var(--danger-bg))",
          fg: "hsl(var(--danger-fg))",
          solid: "hsl(var(--danger-solid))",
        },
        info: {
          bg: "hsl(var(--info-bg))",
          fg: "hsl(var(--info-fg))",
          solid: "hsl(var(--info-solid))",
        },
      },
      borderRadius: {
        custom: "var(--radius)",
      },
      boxShadow: {
        "button-select": "0px 0px 4px rgba(0, 0, 0, 0.25)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "route-progress": {
          from: { transform: "scaleX(0)" },
          "20%": { transform: "scaleX(0.5)" },
          to: { transform: "scaleX(0.95)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        // The 100ms delay keeps the bar from flashing on a page that opens at once.
        "route-progress": "route-progress 5s ease-out 100ms both",
      },
      fontFamily: {
        sans: ["var(--font-sans)", ...fontFamily.sans],
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;

export default config;
