/**
 * Capacitor configuration for wrapping FlightPassport into native iOS & Android apps.
 *
 * Quick start:
 *   npm i -D @capacitor/cli && npm i @capacitor/core @capacitor/ios @capacitor/android
 *   VITE_API_BASE_URL=https://your-flightpassport-server.example.com npm run build
 *   npx cap add ios && npx cap add android
 *   npx cap sync && npx cap open ios
 */
const config = {
  appId: 'dev.flightpassport.app',
  appName: 'FlightPassport',
  webDir: 'client/dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#06090F',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#06090F',
    },
  },
};

export default config;
