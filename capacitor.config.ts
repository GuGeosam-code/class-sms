import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'kr.classsms.app',
  appName: '학급 문자',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
