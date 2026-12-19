import type { Config } from 'tailwindcss';
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 900: '#0f1220', 800: '#161a2e', 700: '#1f2440', 600: '#2a3054', 500: '#3a4170' },
        brand: { 400: '#7aa2ff', 500: '#5b85f5', 600: '#4069e0' },
      },
      fontFamily: { sans: ['ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'] },
    },
  },
  plugins: [],
} satisfies Config;
