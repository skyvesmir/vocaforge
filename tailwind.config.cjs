module.exports = {
  // The browser renders the view templates from these classic scripts.
  content: ['./src/**/*.{ts,tsx}', './public/static/**/*.js'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: { brand: { DEFAULT: '#c43a1f', dark: '#9e260f' } },
      fontFamily: {
        sans: ['Zen Kaku Gothic New', 'Noto Sans JP', 'sans-serif'],
        display: ['Space Grotesk', 'Zen Kaku Gothic New', 'sans-serif'],
      },
    },
  },
};
