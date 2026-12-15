/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#F6F4EF',
        ink: '#121212',
        ink2: '#4A4A4A',
        accent: '#0B2A4A',
        accentHover: '#143B63',
        border: '#E3DED6',
        gold: '#C7A35A',
        good: '#1E6A3F',
        warn: '#7A5A1A',
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
