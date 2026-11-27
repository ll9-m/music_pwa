import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.localmusic.player',
  appName: '本地音乐',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
