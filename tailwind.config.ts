import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#09090b",
        panel: "#111114",
        line: "#26262d",
        muted: "#92929f",
        accent: "#b8f36b"
      }
    }
  },
  plugins: [],
};
export default config;
