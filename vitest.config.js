import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['tests/js/**/*.test.js'],
    // The browser is far from home: days must be counted in Home Assistant's time zone, not in this one
    env: { TZ: 'America/New_York' },
  },
});
