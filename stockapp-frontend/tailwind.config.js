/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx}', './public/index.html'],
  theme: {
    extend: {
      colors: {
        // Blue like a lorry tarpaulin
        brand: { 50: '#eef5fb', 100: '#d6e6f5', 300: '#86b4dd', 500: '#1f6fb8', 600: '#0b5cad', 700: '#08467f', 900: '#0b2a4a', 950: '#0a1f38' },
        // Yellow like the floor line of a loading bay. Only marks where you are and where stock stands.
        signal: { 400: '#ffc629', 500: '#f2b200' },
        // Cardboard boxes
        carton: { 300: '#d9b48a', 500: '#b07b45', 700: '#86592c' },
        floor: '#eceff3',
      },
      fontFamily: {
        sans: ['Barlow', 'system-ui', 'sans-serif'],
        head: ['"Barlow Semi Condensed"', 'Barlow', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
