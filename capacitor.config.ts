import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.example.equipmentrental',
  appName: 'Inventar opreme',
  webDir: 'dist',
  server: { androidScheme: 'https' },
  android: { backgroundColor: '#232822' },
};
export default config;
