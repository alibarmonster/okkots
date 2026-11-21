// Tailwind v4 ships as a PostCSS plugin; no tailwind.config needed.
// Object-map form: vite (vitest) and postcss-load-config (next) both load it.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
