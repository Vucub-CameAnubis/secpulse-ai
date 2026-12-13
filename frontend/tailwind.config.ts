import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        cyber: {
          950: '#050814',
          900: '#0b1120',
          800: '#131d33',
          700: '#1e2c4a',
        },
      },
    },
  },
  plugins: [],
};

export default config;
