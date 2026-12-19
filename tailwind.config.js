/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: { extend: {
    colors: { ink:'#172554', grape:'#7c3aed', rose2:'#ec4899', sky2:'#38bdf8' },
    fontFamily: { sans:['Inter','system-ui','sans-serif'] },
    boxShadow: { soft:'0 18px 50px rgba(124,58,237,.14)' }
  }},
  plugins: []
};
