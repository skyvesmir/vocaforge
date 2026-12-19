module.exports = {
  // 分岐やテンプレートの変数で切り替えるクラスも、各候補を完全な文字列で記述する。
  content: ['./src/**/*.{ts,tsx,html}', './public/static/*.js'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: { brand: { DEFAULT: '#c43a1f', dark: '#9e260f' } },
      fontFamily: {
        sans: ['Zen Kaku Gothic New', 'Noto Sans JP', 'sans-serif'],
        display: ['Space Grotesk', 'Zen Kaku Gothic New', 'sans-serif']
      }
    }
  }
};
