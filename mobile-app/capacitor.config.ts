import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ailife.agent',
  appName: 'AI随手记',
  webDir: 'dist',
  server: {
    url: 'https://ai-life-agent-web.ai-life-agent-backend.workers.dev',
    androidScheme: 'https',
    cleartext: true,
    allowNavigation: [
      'ai-life-agent-web.ai-life-agent-backend.workers.dev',
      'ai-life-agent-backend.ai-life-agent-backend.workers.dev',
    ],
  },
  android: {
    allowMixedContent: true,
    adjustMarginsForEdgeToEdge: 'auto',
  },
  plugins: {
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#f8fafc',
    },
    LocalNotifications: {
      smallIcon: 'ic_launcher',
      iconColor: '#FFD84D',
    },
  },
};

export default config;
